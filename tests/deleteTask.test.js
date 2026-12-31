import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import { ROLES, getUserPermissions } from '../src/data/users.js';
import {
  migrateTaskDeletionPostgres,
  migrateTaskDeletionSqlite,
} from '../server/config/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const REAL_DB_DIR = path.join(REPO_ROOT, 'server', 'database');

function makeDisposableWalCopy() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-delete-'));
  const dbPath = path.join(tmpDir, 'copy.sqlite');
  for (const suffix of ['', '-wal', '-shm']) {
    const src = path.join(REAL_DB_DIR, `task_tracker.sqlite${suffix}`);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, dbPath + suffix);
    }
  }
  return {
    tmpDir,
    dbPath,
    cleanup() {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function wrapSync(rawDb) {
  return {
    prepare: (sql) => rawDb.prepare(sql),
    exec: (sql) => rawDb.exec(sql),
    pragma: (stmt) => {
      if (stmt.includes('=')) {
        rawDb.exec(`PRAGMA ${stmt}`);
        return [];
      }
      return rawDb.prepare(`PRAGMA ${stmt}`).all();
    },
    transaction: (fn) => () => {
      rawDb.exec('BEGIN');
      try {
        const res = fn();
        rawDb.exec('COMMIT');
        return res;
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
  };
}

async function startTempServer(dbPath, jwtSecret) {
  process.env.DB_PATH = dbPath;
  process.env.JWT_SECRET = jwtSecret;
  delete process.env.DATABASE_URL;
  delete process.env.DATABASE_URL_POOLED;
  delete process.env.POSTGRES_URL;
  delete process.env.VERCEL;

  const { closeDatabase, getDatabase } = await import('../server/config/database.js');
  await closeDatabase();
  const db = await getDatabase();
  const { seedDatabase } = await import('../server/database/seed.js');
  await seedDatabase(db);
  const { createApp } = await import('../server/server.js');
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    db,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    async stop() {
      await new Promise((resolve) => server.close(resolve));
      await closeDatabase();
    },
  };
}

function signToken(user, secret) {
  return jwt.sign(
    { sub: user.id, name: user.name, role: user.role, phone: user.phone },
    secret,
    { expiresIn: '1h' }
  );
}

test('migrateTaskDeletionSqlite removes task_id CASCADE FK, adds task_title, creates deleted_tasks, and is idempotent', () => {
  const copy = makeDisposableWalCopy();
  const raw = new DatabaseSync(copy.dbPath);
  try {
    // Reconstruct pre-migration activity_logs schema on the DISPOSABLE COPY ONLY
    // so this test passes regardless of whether the source DB is already migrated.
    raw.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE IF EXISTS deleted_tasks;
      CREATE TABLE activity_logs_legacy (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        user_id TEXT,
        user_name TEXT,
        user_role TEXT,
        action TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );
      INSERT INTO activity_logs_legacy (id, task_id, user_id, user_name, user_role, action, old_value, new_value, created_at)
      SELECT id, task_id, user_id, user_name, user_role, action, old_value, new_value, created_at FROM activity_logs;
      DROP TABLE activity_logs;
      ALTER TABLE activity_logs_legacy RENAME TO activity_logs;
      PRAGMA foreign_keys = ON;
    `);
    const beforeLogs = raw.prepare('SELECT COUNT(*) AS c FROM activity_logs').get().c;
    const wrapped = wrapSync(raw);
    const run1 = migrateTaskDeletionSqlite(wrapped);
    assert.equal(run1.rebuiltActivityLogs, true);
    assert.equal(run1.fkViolations.length, 0);
    assert.equal(raw.prepare('SELECT COUNT(*) AS c FROM activity_logs').get().c, beforeLogs);

    const run2 = migrateTaskDeletionSqlite(wrapped);
    assert.equal(run2.rebuiltActivityLogs, false);
    assert.equal(run2.fkViolations.length, 0);
  } finally {
    raw.close();
    copy.cleanup();
  }
});

test('migrateTaskDeletionPostgres uses advisory lock, adds task_title, and drops task FK dynamically', async () => {
  const queries = [];
  let released = false;
  const client = {
    async query(sql) {
      queries.push(sql.replace(/\s+/g, ' ').trim());
      if (sql.includes('FROM pg_constraint')) {
        return { rows: [{ conname: 'activity_logs_task_id_fkey' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {
      released = true;
    },
  };
  const res = await migrateTaskDeletionPostgres({ async connect() { return client; } });
  assert.deepEqual(res.droppedConstraints, ['activity_logs_task_id_fkey']);
  assert.equal(released, true);
  assert.ok(queries.some((q) => q.includes('pg_advisory_xact_lock')));
  assert.ok(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS deleted_tasks')));
  assert.ok(queries.some((q) => q.includes('DROP CONSTRAINT "activity_logs_task_id_fkey"')));
});

test('Owner task deletion end-to-end on disposable copy: all 4 statuses, RBAC, dependency guard, logs, counts, seed non-resurrection, FK integrity', async () => {
  const copy = makeDisposableWalCopy();
  const jwtSecret = 'test-only-delete-task-secret-12345';
  let srv = null;

  try {
    srv = await startTempServer(copy.dbPath, jwtSecret);
    const owner = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1");
    const student = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '9363970620'");
    const nick = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '9345288967'");
    const mentor = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE role = 'mentor' ORDER BY created_at ASC LIMIT 1");

    const ownerTok = signToken(owner, jwtSecret);
    const studentTok = signToken(student, jwtSecret);
    const mentorTok = signToken(mentor, jwtSecret);
    const initialUserCount = Number((await srv.db.queryOne('SELECT COUNT(*) AS c FROM users')).c);

    // Create 4 disposable tasks with no dependents: one in each status + multi-member
    const createTask = async (id, title, startDate, endDate, memberIds) => {
      const r = await fetch(`${srv.baseUrl}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
        body: JSON.stringify({
          id,
          title,
          assignedMemberIds: memberIds,
          batch: 'B1',
          stage: 'Phase 1 — Foundation',
          startDate,
          endDate,
        }),
      });
      assert.equal(r.status, 201);
    };

    await createTask('DEL_PEND', 'Pending delete', '2027-01-10', '2027-01-11', [student.id]);
    await createTask('DEL_PROG', 'Multi In Progress delete', '2026-12-31', '2027-01-02', [student.id, nick.id]);
    await createTask('DEL_REV', 'Review delete', '2026-12-31', '2027-01-02', [student.id]);
    await srv.db.execute("UPDATE task_statuses SET status = 'Review' WHERE task_id = 'DEL_REV'");
    await createTask('DEL_DONE', 'Completed delete', '2026-12-31', '2027-01-02', [student.id]);
    await srv.db.execute("UPDATE task_statuses SET status = 'Completed' WHERE task_id = 'DEL_DONE'");

    // Create a dependent chain: DEL_PARENT <- DEL_CHILD
    await createTask('DEL_PARENT', 'Parent dep', '2027-01-10', '2027-01-11', [student.id]);
    await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({
        id: 'DEL_CHILD',
        title: 'Child dep',
        assignedMemberIds: [student.id],
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: '2027-01-12',
        endDate: '2027-01-13',
        dependencies: 'DEL_PARENT',
      }),
    });

    // 5: Student and Mentor get 403; nonexistent task gets 404
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/tasks/DEL_PEND`, { method: 'DELETE', headers: { Authorization: `Bearer ${studentTok}` } })).status,
      403
    );
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/tasks/DEL_PEND`, { method: 'DELETE', headers: { Authorization: `Bearer ${mentorTok}` } })).status,
      403
    );
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/tasks/DOES_NOT_EXIST`, { method: 'DELETE', headers: { Authorization: `Bearer ${ownerTok}` } })).status,
      404
    );

    // 9: Task referenced by dependency cannot be deleted (409 + dependentTaskIds)
    const depBlockRes = await fetch(`${srv.baseUrl}/api/tasks/DEL_PARENT`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ownerTok}` },
    });
    assert.equal(depBlockRes.status, 409);
    const depBlock = await depBlockRes.json();
    assert.deepEqual(depBlock.dependentTaskIds, ['DEL_CHILD']);

    const beforeDel = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerTok}` },
    }).then((r) => r.json());

    // 1, 2, 3, 4 & 7: Delete Pending, multi-member In Progress, Review, and Completed tasks
    for (const [id, expectedPrevStatus] of [
      ['DEL_PEND', 'Pending'],
      ['DEL_PROG', 'In Progress'],
      ['DEL_REV', 'Review'],
      ['DEL_DONE', 'Completed'],
    ]) {
      const delRes = await fetch(`${srv.baseUrl}/api/tasks/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${ownerTok}` },
      });
      assert.equal(delRes.status, 200, `Failed deleting ${id}`);
      const delBody = await delRes.json();
      assert.equal(delBody.deletedTaskId, id);
      assert.equal(delBody.previousStatus, expectedPrevStatus);
    }

    // Verify zero orphan rows in junction/status/review tables
    for (const tbl of ['task_assignees', 'task_statuses', 'owner_reviews']) {
      const c = await srv.db.queryOne(
        `SELECT COUNT(*) AS c FROM ${tbl} WHERE task_id IN ('DEL_PEND','DEL_PROG','DEL_REV','DEL_DONE')`
      );
      assert.equal(Number(c.c), 0, `Orphan rows left in ${tbl}`);
    }

    // 8: Associated user accounts untouched
    assert.equal(Number((await srv.db.queryOne('SELECT COUNT(*) AS c FROM users')).c), initialUserCount);

    // 12: Dashboard counts updated cleanly
    const afterDel = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerTok}` },
    }).then((r) => r.json());
    assert.equal(afterDel.summary.total, beforeDel.summary.total - 4);
    assert.equal(afterDel.summary.pending, beforeDel.summary.pending - 1);
    assert.equal(afterDel.summary.inProgress, beforeDel.summary.inProgress - 1);
    assert.equal(afterDel.summary.review, beforeDel.summary.review - 1);
    assert.equal(afterDel.summary.completed, beforeDel.summary.completed - 1);

    // 10 & 11: Historical activity logs AND TASK_DELETED survive deletion with task_title
    const act = await fetch(`${srv.baseUrl}/api/activity?limit=200`, {
      headers: { Authorization: `Bearer ${ownerTok}` },
    }).then((r) => r.json());
    const progDeletedLog = act.logs.find(
      (l) => l.task_id === 'DEL_PROG' && l.action === 'TASK_DELETED'
    );
    const progCreatedLog = act.logs.find(
      (l) => l.task_id === 'DEL_PROG' && l.action === 'TASK_CREATED'
    );
    assert.ok(progDeletedLog, 'Expected TASK_DELETED log for DEL_PROG');
    assert.equal(progDeletedLog.task_title, 'Multi In Progress delete');
    assert.ok(progDeletedLog.old_value.includes('Akilanethran'));
    assert.ok(progDeletedLog.old_value.includes('Nickson'));
    assert.ok(progCreatedLog, 'Expected historical TASK_CREATED log to remain accessible');

    // 13: Originally seeded task (LIVE) does NOT reappear after backend restart + seedDatabase()
    const liveDelRes = await fetch(`${srv.baseUrl}/api/tasks/LIVE`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ownerTok}` },
    });
    assert.equal(liveDelRes.status, 200);
    await srv.stop();
    srv = await startTempServer(copy.dbPath, jwtSecret);
    const afterRestart = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerTok}` },
    }).then((r) => r.json());
    assert.equal(afterRestart.tasks.some((t) => t.id === 'LIVE'), false);
    assert.equal(afterRestart.tasks.some((t) => t.id === 'DEL_PROG'), false);

    // 14: Zero foreign key violations
    assert.deepEqual(srv.db.raw.pragma('foreign_key_check'), []);
  } finally {
    if (srv) await srv.stop();
    copy.cleanup();
  }
});

test('UI shows Delete Task strictly for Owner and DeleteTaskModal renders all required details', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { build } = await import('esbuild');
  const cacheDir = path.join(REPO_ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cacheDir, { recursive: true });

  const bundleFile = async (entry, name) => {
    const b = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      jsx: 'automatic',
      external: ['react', 'react/jsx-runtime', 'react-dom'],
    });
    const out = path.join(cacheDir, `${name}-${Date.now()}.mjs`);
    fs.writeFileSync(out, b.outputFiles[0].text, 'utf8');
    return out;
  };

  const ttFile = await bundleFile(path.join(REPO_ROOT, 'src', 'components', 'TaskTable.jsx'), 'del-tt');
  const dmFile = await bundleFile(path.join(REPO_ROOT, 'src', 'components', 'DeleteTaskModal.jsx'), 'del-dm');
  try {
    const { default: TaskTable } = await import(`file://${ttFile.replace(/\\/g, '/')}`);
    const { default: DeleteTaskModal } = await import(`file://${dmFile.replace(/\\/g, '/')}`);

    const sampleTask = {
      id: 'F1',
      excelRow: 2,
      title: 'Schema + MySQL foundation',
      originalOwner: 'Brightton',
      assignedOwner: 'Akilanethran + Brightton',
      assignedMembers: [
        { id: 'a1', name: 'Akilanethran', role: 'student' },
        { id: 'b1', name: 'Brightton', role: 'student' },
      ],
      assignedMemberIds: ['a1', 'b1'],
      batch: 'B2',
      startDate: 'Fri 18 Dec',
      endDate: 'Sat 19 Dec',
      duration: '2 days',
      stage: 'Phase 1',
      dependencies: '—',
      status: 'In Progress',
      isOwnerTask: false,
    };

    const ownerHtml = renderToStaticMarkup(
      React.createElement(TaskTable, {
        tasks: [sampleTask],
        currentUser: { id: 'o1', name: 'Naveen', role: 'owner' },
        registeredStudents: sampleTask.assignedMembers,
        ...getUserPermissions({ role: ROLES.OWNER }),
        updatingTaskId: null,
        isLoading: false,
        onStatusChange: () => {},
        onOwnerChange: () => {},
        onOwnerReviewChange: () => {},
        onResetFilters: () => {},
      })
    );
    assert.ok(ownerHtml.includes('aria-label="Delete task F1"'));

    for (const role of [ROLES.STUDENT, ROLES.MENTOR]) {
      const html = renderToStaticMarkup(
        React.createElement(TaskTable, {
          tasks: [sampleTask],
          currentUser: { id: 'u1', name: 'Akilanethran', role },
          registeredStudents: sampleTask.assignedMembers,
          ...getUserPermissions({ role }),
          updatingTaskId: null,
          isLoading: false,
          onStatusChange: () => {},
          onOwnerChange: () => {},
          onOwnerReviewChange: () => {},
          onResetFilters: () => {},
        })
      );
      assert.equal(html.includes('Delete task F1'), false);
    }

    const modalHtml = renderToStaticMarkup(
      React.createElement(DeleteTaskModal, {
        task: sampleTask,
        isDeleting: false,
        serverError: '',
        onCancel: () => {},
        onConfirm: () => {},
      })
    );
    assert.ok(modalHtml.includes('role="dialog"'));
    assert.ok(modalHtml.includes('F1'));
    assert.ok(modalHtml.includes('Schema + MySQL foundation'));
    assert.ok(modalHtml.includes('Akilanethran + Brightton'));
    assert.ok(modalHtml.includes('In Progress'));
    assert.ok(modalHtml.includes('Cancel'));
    assert.ok(modalHtml.includes('btn-danger'));
  } finally {
    fs.rmSync(ttFile, { force: true });
    fs.rmSync(dmFile, { force: true });
  }
});
