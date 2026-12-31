import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import {
  getTodayDateKeyIST,
  isTaskAssignedToStudent,
} from '../src/data/tasks.js';
import {
  migrateTaskAssigneesPostgres,
  migrateTaskAssigneesSqlite,
} from '../server/config/database.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const REAL_DB_DIR = path.join(REPO_ROOT, 'server', 'database');

function makeDisposableWalCopy() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-multi-'));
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
  const { createApp } = await import('../server/server.js');
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    db,
    baseUrl,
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

test('task_assignees SQLite migration backfills safely, preserves Owner tasks, and is idempotent', () => {
  const copy = makeDisposableWalCopy();
  const raw = new DatabaseSync(copy.dbPath);
  try {
    // Drop task_assignees on the DISPOSABLE COPY ONLY so we exercise a fresh backfill migration
    raw.exec('DROP TABLE IF EXISTS task_assignees;');
    const wrapped = wrapSync(raw);
    const beforeTasks = raw.prepare('SELECT COUNT(*) AS c FROM tasks').get().c;
    const run1 = migrateTaskAssigneesSqlite(wrapped);
    assert.ok(run1.migratedTasks > 0);
    assert.equal(run1.fkViolations.length, 0);
    assert.equal(run1.ambiguous.length, 0);
    assert.equal(raw.prepare('SELECT COUNT(*) AS c FROM tasks').get().c, beforeTasks);

    // GATE remains preserved as Owner with 0 student rows in task_assignees
    const gateTask = raw.prepare("SELECT assigned_owner, original_owner FROM tasks WHERE id = 'GATE'").get();
    assert.equal(gateTask.assigned_owner, 'Owner');
    assert.equal(
      raw.prepare("SELECT COUNT(*) AS c FROM task_assignees WHERE task_id = 'GATE'").get().c,
      0
    );

    const rowsAfter1 = raw.prepare('SELECT COUNT(*) AS c FROM task_assignees').get().c;
    // Second run MUST insert 0 rows
    const run2 = migrateTaskAssigneesSqlite(wrapped);
    assert.equal(run2.insertedRows, 0);
    assert.equal(raw.prepare('SELECT COUNT(*) AS c FROM task_assignees').get().c, rowsAfter1);
  } finally {
    raw.close();
    copy.cleanup();
  }
});

test('multi-member task assignment end-to-end: create, add, remove, permissions, concurrency, counts, restart persistence', async () => {
  const copy = makeDisposableWalCopy();
  const jwtSecret = 'test-only-multi-assignee-secret-12345';
  let srv = null;

  try {
    srv = await startTempServer(copy.dbPath, jwtSecret);
    const owner = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1");
    const mentor = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE role = 'mentor' ORDER BY created_at ASC LIMIT 1");
    const akil = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '9363970620'");
    const bright = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '9361123899'");
    const vig = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '8825610821'");
    const nick = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '9345288967'");
    assert.ok(owner && mentor && akil && bright && vig && nick);

    const ownerTok = signToken(owner, jwtSecret);
    const mentorTok = signToken(mentor, jwtSecret);
    const akilTok = signToken(akil, jwtSecret);
    const brightTok = signToken(bright, jwtSecret);
    const nickTok = signToken(nick, jwtSecret);

    const init = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerTok}` },
    }).then((r) => r.json());
    const initTotal = init.tasks.length;
    assert.equal(init.summary.total, initTotal);

    // 2 & 3: Owner adds Akilanethran to existing task B3 (assigned to Nickson)
    const b3Before = init.tasks.find((t) => t.id === 'B3');
    assert.ok(b3Before);
    const origOwner = b3Before.originalOwner;
    const addAkilRes = await fetch(`${srv.baseUrl}/api/tasks/B3/owner`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({
        assignedMemberIds: [nick.id, akil.id],
        expectedAssigneeIds: b3Before.assignedMemberIds,
      }),
    });
    assert.equal(addAkilRes.status, 200);
    const addAkil = await addAkilRes.json();
    assert.equal(addAkil.task.assignedOwner, 'Akilanethran + Nickson');
    assert.deepEqual(
      new Set(addAkil.task.assignedMemberIds),
      new Set([nick.id, akil.id])
    );
    assert.equal(addAkil.task.originalOwner, origOwner);
    // Dashboard MUST NOT double-count B3!
    assert.equal(addAkil.summary.total, initTotal);
    // Raw tasks.assigned_owner must NOT contain comma or plus separator
    const rawB3 = await srv.db.queryOne("SELECT assigned_owner FROM tasks WHERE id = 'B3'");
    assert.equal(rawB3.assigned_owner.includes('+'), false);
    assert.equal(rawB3.assigned_owner.includes(','), false);
    // Normalized junction table has exactly 2 rows
    const junctionCount = await srv.db.queryOne(
      "SELECT COUNT(*) AS c FROM task_assignees WHERE task_id = 'B3'"
    );
    assert.equal(Number(junctionCount.c), 2);

    // Concurrent stale expectedAssigneeIds MUST fail with 409!
    const staleRes = await fetch(`${srv.baseUrl}/api/tasks/B3/owner`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({
        assignedMemberIds: [bright.id],
        expectedAssigneeIds: b3Before.assignedMemberIds,
      }),
    });
    assert.equal(staleRes.status, 409);

    // 4: Remove one member without clearing the whole assignment
    const removeOneRes = await fetch(`${srv.baseUrl}/api/tasks/B3/owner`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({ assignedMemberIds: [akil.id] }),
    });
    assert.equal(removeOneRes.status, 200);
    const removedOne = await removeOneRes.json();
    assert.equal(removedOne.task.assignedOwner, 'Akilanethran');
    assert.deepEqual(removedOne.task.assignedMemberIds, [akil.id]);

    // 5 & 6: Create new task with 2 members, and another with ALL 4 members!
    const todayIST = getTodayDateKeyIST();
    const multiCreateRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({
        id: 'MULTI1',
        title: 'Shared task for Nickson and Akilanethran',
        assignedMemberIds: [nick.id, akil.id],
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: todayIST,
        endDate: todayIST,
      }),
    });
    assert.equal(multiCreateRes.status, 201);
    const multi1 = await multiCreateRes.json();
    assert.equal(multi1.task.assignedOwner, 'Akilanethran + Nickson');
    assert.equal(multi1.task.status, 'In Progress');
    assert.equal(multi1.summary.total, initTotal + 1);

    const allFourRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({
        id: 'ALL4',
        title: 'All team sprint review',
        assignedMemberIds: [akil.id, bright.id, vig.id, nick.id],
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: todayIST,
        endDate: todayIST,
      }),
    });
    assert.equal(allFourRes.status, 201);
    const all4 = await allFourRes.json();
    assert.equal(all4.task.assignedMembers.length, 4);
    assert.equal(all4.summary.total, initTotal + 2);

    // 7 & 8: Duplicate, empty, >4, legacy tm-*, check1, Mentor, unknown rejected (400)
    for (const badIds of [
      [],
      [akil.id, akil.id],
      [akil.id, bright.id, vig.id, nick.id, 'extra-id'],
      ['tm-akilanethran'],
      ['student-4f8955e0-ad4b-43c2-9de3-64035f6d125c'], // check1
      [mentor.id],
      ['unknown-id'],
    ]) {
      const r = await fetch(`${srv.baseUrl}/api/tasks/B3/owner`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
        body: JSON.stringify({ assignedMemberIds: badIds }),
      });
      assert.equal(r.status, 400, `Expected 400 for ${JSON.stringify(badIds)}`);
    }

    // 9, 10, 11, 12, 13: Shared student permissions on MULTI1 (Nickson + Akilanethran)
    assert.equal(isTaskAssignedToStudent(multi1.task, {}, nick), true);
    assert.equal(isTaskAssignedToStudent(multi1.task, {}, akil), true);
    assert.equal(isTaskAssignedToStudent(multi1.task, {}, bright), false);

    // Unassigned student (Brightton) rejected (403)
    const brightDeny = await fetch(`${srv.baseUrl}/api/tasks/MULTI1/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${brightTok}` },
      body: JSON.stringify({ status: 'Review' }),
    });
    assert.equal(brightDeny.status, 403);

    // Mentor rejected (403)
    const mentorDeny = await fetch(`${srv.baseUrl}/api/tasks/MULTI1/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${mentorTok}` },
      body: JSON.stringify({ status: 'Review' }),
    });
    assert.equal(mentorDeny.status, 403);

    // Either assigned student (Nickson) submits shared task In Progress -> Review!
    const nickReview = await fetch(`${srv.baseUrl}/api/tasks/MULTI1/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${nickTok}` },
      body: JSON.stringify({ status: 'Review' }),
    });
    assert.equal(nickReview.status, 200);
    assert.equal((await nickReview.json()).task.status, 'Review');

    // Second assigned student (Akilanethran) cannot revert Review or mark Completed
    const akilDoneDeny = await fetch(`${srv.baseUrl}/api/tasks/MULTI1/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${akilTok}` },
      body: JSON.stringify({ status: 'Completed' }),
    });
    assert.equal(akilDoneDeny.status, 403);

    // Owner marks Review -> Completed
    const ownerDone = await fetch(`${srv.baseUrl}/api/tasks/MULTI1/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({ status: 'Completed' }),
    });
    assert.equal(ownerDone.status, 200);

    // Activity logs show multi-member assignment transitions clearly
    const act = await fetch(`${srv.baseUrl}/api/activity?taskId=B3`, {
      headers: { Authorization: `Bearer ${ownerTok}` },
    }).then((r) => r.json());
    assert.ok(
      act.logs.some(
        (l) => l.action === 'OWNER_REASSIGNED' && l.new_value === 'Nickson + Akilanethran'
      )
    );

    // 16: Persist across real backend restart (no duplicate rows, no overwrite)
    await srv.stop();
    srv = await startTempServer(copy.dbPath, jwtSecret);
    const afterRestart = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerTok}` },
    }).then((r) => r.json());
    assert.equal(afterRestart.tasks.find((t) => t.id === 'MULTI1').assignedOwner, 'Akilanethran + Nickson');
    assert.equal(afterRestart.tasks.find((t) => t.id === 'ALL4').assignedMembers.length, 4);
    assert.equal(afterRestart.summary.total, initTotal + 2);
  } finally {
    if (srv) await srv.stop();
    copy.cleanup();
  }
});

test('migrateTaskAssigneesPostgres uses advisory lock, transaction, and idempotent ON CONFLICT', async () => {
  const queries = [];
  let released = false;
  const client = {
    async query(sql) {
      queries.push(sql.replace(/\s+/g, ' ').trim());
      if (sql.includes("FROM users WHERE role = 'student'")) {
        return {
          rows: [{ id: 'canon-n', name: 'Nickson', phone: '9345288967', role: 'student' }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM tasks t')) {
        return { rows: [{ id: 'P0', assigned_owner: 'Nickson' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {
      released = true;
    },
  };
  const pool = { async connect() { return client; } };
  const res = await migrateTaskAssigneesPostgres(pool);
  assert.equal(res.insertedRows, 1);
  assert.equal(released, true);
  assert.ok(queries.some((q) => q.includes('pg_advisory_xact_lock')));
  assert.ok(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS task_assignees')));
  assert.ok(queries.some((q) => q.includes('ON CONFLICT(task_id, user_id) DO NOTHING')));
});

test('MemberMultiSelect renders removable chips and search combobox cleanly via SSR', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { build } = await import('esbuild');

  const bundle = await build({
    entryPoints: [path.join(REPO_ROOT, 'src', 'components', 'MemberMultiSelect.jsx')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'],
  });
  const cacheDir = path.join(REPO_ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpFile = path.join(cacheDir, `multi-select-ssr-${Date.now()}.mjs`);
  fs.writeFileSync(tmpFile, bundle.outputFiles[0].text, 'utf8');
  try {
    const { default: MemberMultiSelect } = await import(`file://${tmpFile.replace(/\\/g, '/')}`);
    const html = renderToStaticMarkup(
      React.createElement(MemberMultiSelect, {
        options: [
          { id: 'id-a', name: 'Akilanethran', role: 'student' },
          { id: 'id-n', name: 'Nickson', role: 'student' },
        ],
        selectedIds: ['id-n', 'id-a'],
        onChange: () => {},
      })
    );
    assert.ok(html.includes('role="combobox"'));
    assert.ok(html.includes('aria-label="Remove Nickson"'));
    assert.ok(html.includes('aria-label="Remove Akilanethran"'));
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('validators accept assignedMemberIds without legacy fields and reproduce d3 / demo 3 & Brightton+Akilanethran flows', async () => {
  const { validateCreateTaskBody, validateOwnerBody } = await import(
    '../server/utils/validators.js'
  );

  // Valid multi-member creation with NO legacy assignedOwner/assignedOwnerId fields
  const createValid = validateCreateTaskBody({
    id: 'd3',
    title: 'demo 3',
    assignedMemberIds: ['canon-akil', 'canon-vig'],
    batch: 'B2',
    stage: 'Phase 1 — Foundation',
    startDate: '2027-01-01',
    endDate: '2027-01-01',
  });
  assert.equal(createValid.valid, true);
  assert.deepEqual(createValid.data.assignedMemberIds, ['canon-akil', 'canon-vig']);

  // Backward-compatible single-member payload still passes
  const createLegacy = validateCreateTaskBody({
    id: 'd4',
    title: 'legacy single',
    assignedOwner: 'Akilanethran',
    batch: 'B2',
    stage: 'Phase 1 — Foundation',
    startDate: '2027-01-01',
    endDate: '2027-01-01',
  });
  assert.equal(createLegacy.valid, true);

  // Reassignment payload with expectedAssigneeIds passes without legacy fields
  const ownerValid = validateOwnerBody({
    assignedMemberIds: ['canon-bright', 'canon-akil'],
    expectedAssigneeIds: ['canon-bright'],
  });
  assert.equal(ownerValid.valid, true);
  assert.deepEqual(ownerValid.assignedMemberIds, ['canon-bright', 'canon-akil']);
  assert.deepEqual(ownerValid.expectedAssigneeIds, ['canon-bright']);

  // Empty and duplicate rejected
  assert.equal(validateOwnerBody({ assignedMemberIds: [] }).valid, false);
  assert.equal(validateOwnerBody({ assignedMemberIds: ['a', 'a'] }).valid, false);

  // Live disposable DB reproduction of exact reported d3 / demo 3 & Brightton + Akilanethran
  const copy = makeDisposableWalCopy();
  const jwtSecret = 'test-only-d3-repro-secret-12345';
  let srv = null;
  try {
    srv = await startTempServer(copy.dbPath, jwtSecret);
    const owner = await srv.db.queryOne(
      "SELECT id, name, phone, role FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1"
    );
    const akil = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '9363970620'");
    const bright = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '9361123899'");
    const vig = await srv.db.queryOne("SELECT id, name, phone, role FROM users WHERE phone = '8825610821'");
    const ownerTok = signToken(owner, jwtSecret);

    // 1. Exact d3 / demo 3 payload shape (use fresh ID on disposable copy in case user already created 'd3')
    const d3Res = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({
        id: 'd3_reg',
        title: 'demo 3',
        assignedMemberIds: [akil.id, vig.id],
        batch: 'B2',
        stage: 'Phase 1 — Foundation',
        startDate: '2027-01-01',
        endDate: '2027-01-01',
      }),
    });
    assert.equal(d3Res.status, 201);
    const d3 = await d3Res.json();
    assert.equal(d3.task.id, 'd3_reg');
    assert.equal(d3.task.title, 'demo 3');
    assert.equal(d3.task.status, 'Pending');
    assert.equal(d3.task.assignedOwner, 'Akilanethran + Vigneshwara');
    assert.deepEqual(new Set(d3.task.assignedMemberIds), new Set([akil.id, vig.id]));

    // 2. Existing task F1 updated to Brightton + Akilanethran
    const tasksBefore = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerTok}` },
    }).then((r) => r.json());
    const f1 = tasksBefore.tasks.find((t) => t.id === 'F1');
    const saveRes = await fetch(`${srv.baseUrl}/api/tasks/F1/owner`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerTok}` },
      body: JSON.stringify({
        assignedMemberIds: [bright.id, akil.id],
        expectedAssigneeIds: f1.assignedMemberIds,
      }),
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.equal(saved.task.assignedOwner, 'Akilanethran + Brightton');
    assert.deepEqual(new Set(saved.task.assignedMemberIds), new Set([bright.id, akil.id]));
  } finally {
    if (srv) await srv.stop();
    copy.cleanup();
  }
});

test('AddTaskModal, TaskTable, Dashboard, and api.js preserve assignedMemberIds flow without re-adding removed chips', () => {
  const addSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'AddTaskModal.jsx'), 'utf8');
  const tableSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'TaskTable.jsx'), 'utf8');
  const dashSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'Dashboard.jsx'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'utils', 'api.js'), 'utf8');

  assert.ok(addSrc.includes('hasPrefilledRef.current = assignableMembers.length > 0;'));
  assert.ok(addSrc.includes('assignedMemberIds: selectedMembers.map((member) => member.id)'));
  assert.ok(addSrc.includes('if (nextIds.length > 0 && localError)'));
  assert.ok(tableSrc.includes('onOwnerChange(taskId, draftAssigneeIds, initialAssigneeIds)'));
  assert.ok(tableSrc.includes('if (ok !== false)'));
  assert.ok(dashSrc.includes('assignedMemberIds: nextOwner'));
  assert.ok(dashSrc.includes('expectedAssigneeIds'));
  assert.ok(apiSrc.includes('return request(`/api/tasks/${encodeURIComponent(taskId)}/owner`'));
});
