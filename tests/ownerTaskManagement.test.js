import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import {
  calculateInclusiveDuration,
  formatTaskDateLabel,
  getTodayDateKeyIST,
  hasCircularDependency,
  isTaskOverdue,
  isValidDateKey,
  parseTaskDateKey,
} from '../src/data/tasks.js';
import { ROLES, getUserPermissions } from '../src/data/users.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const REAL_DB_PATH = path.join(REPO_ROOT, 'server', 'database', 'task_tracker.sqlite');

function makeDisposableCopy() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-owner-mgmt-'));
  const dbPath = path.join(tmpDir, 'copy.sqlite');
  fs.copyFileSync(REAL_DB_PATH, dbPath);
  return {
    tmpDir,
    dbPath,
    cleanup() {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function startTempServer(dbPath, jwtSecret) {
  const prevDbPath = process.env.DB_PATH;
  const prevJwt = process.env.JWT_SECRET;
  const prevPg = process.env.DATABASE_URL;
  const prevPgPooled = process.env.DATABASE_URL_POOLED;
  const prevPgUrl = process.env.POSTGRES_URL;
  const prevVercel = process.env.VERCEL;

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
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    db,
    baseUrl,
    seedDatabase,
    async stop() {
      await new Promise((resolve) => server.close(resolve));
      await closeDatabase();
      if (prevDbPath === undefined) delete process.env.DB_PATH;
      else process.env.DB_PATH = prevDbPath;
      if (prevJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwt;
      if (prevPg !== undefined) process.env.DATABASE_URL = prevPg;
      if (prevPgPooled !== undefined) process.env.DATABASE_URL_POOLED = prevPgPooled;
      if (prevPgUrl !== undefined) process.env.POSTGRES_URL = prevPgUrl;
      if (prevVercel !== undefined) process.env.VERCEL = prevVercel;
    },
  };
}

function signTestToken(user, secret) {
  return jwt.sign(
    {
      sub: user.id,
      name: user.name,
      role: user.role,
      phone: user.phone,
    },
    secret,
    { expiresIn: '1h' }
  );
}

test('date helpers handle legacy labels, 2027 ISO dates, invalid calendar dates, duration, and circular dependencies', () => {
  assert.equal(isValidDateKey('2026-12-31'), true);
  assert.equal(isValidDateKey('2027-01-15'), true);
  assert.equal(isValidDateKey('2026-02-31'), false);
  assert.equal(isValidDateKey('invalid'), false);

  assert.equal(parseTaskDateKey('Fri 18 Dec'), '2026-12-18');
  assert.equal(parseTaskDateKey('Fri 01 Jan 2027'), '2027-01-01');
  assert.equal(parseTaskDateKey('2027-02-14'), '2027-02-14');
  assert.equal(formatTaskDateLabel('2027-01-01'), 'Fri 01 Jan 2027');

  assert.deepEqual(calculateInclusiveDuration('2026-12-18', '2026-12-18'), {
    days: 1,
    label: '1 day',
  });
  assert.deepEqual(calculateInclusiveDuration('2026-12-30', '2027-01-02'), {
    days: 4,
    label: '4 days',
  });
  assert.equal(calculateInclusiveDuration('2027-01-05', '2027-01-01'), null);

  const graph = [
    { id: 'T1', dependencies: 'T2' },
    { id: 'T2', dependencies: 'T3' },
    { id: 'T3', dependencies: '—' },
  ];
  assert.equal(hasCircularDependency('T3', ['T1'], graph), true);
  assert.equal(hasCircularDependency('T4', ['T4'], graph), true);
  assert.equal(hasCircularDependency('T4', ['T1'], graph), false);
});

test('Owner task creation and date management end-to-end on disposable DB copy', async () => {
  assert.ok(fs.existsSync(REAL_DB_PATH), 'Real SQLite DB must exist to clone disposable copy');
  const copy = makeDisposableCopy();
  const jwtSecret = 'test-only-ephemeral-secret-owner-mgmt-12345';
  let srv = null;

  try {
    srv = await startTempServer(copy.dbPath, jwtSecret);

    // Fetch real users from disposable copy without modifying them or exposing hashes
    const ownerUser = await srv.db.queryOne(
      "SELECT id, name, phone, role FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1"
    );
    const studentUsers = await srv.db.queryAll(
      "SELECT id, name, phone, role FROM users WHERE role = 'student' ORDER BY name ASC"
    );
    const mentorUser = await srv.db.queryOne(
      "SELECT id, name, phone, role FROM users WHERE role = 'mentor' ORDER BY created_at ASC LIMIT 1"
    );
    assert.ok(ownerUser && studentUsers.length >= 2 && mentorUser);

    const ownerToken = signTestToken(ownerUser, jwtSecret);
    const studentToken = signTestToken(studentUsers[0], jwtSecret);
    const mentorToken = signTestToken(mentorUser, jwtSecret);

    const initialTasksRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(initialTasksRes.status, 200);
    const initialData = await initialTasksRes.json();
    const initialTaskCount = initialData.tasks.length;
    assert.ok(initialTaskCount >= 26);
    assert.deepEqual(
      initialData.assignableMembers.map((m) => m.name),
      ['Akilanethran', 'Brightton', 'Vigneshwara', 'Nickson']
    );
    assert.deepEqual(
      initialData.students.map((m) => m.name),
      ['Akilanethran', 'Brightton', 'Vigneshwara', 'Nickson']
    );
    assert.equal(initialData.ambiguousMembers.length, 0);
    // Verify canonical IDs (NOT legacy tm-* placeholder IDs)
    for (const member of initialData.assignableMembers) {
      assert.equal(member.id.startsWith('tm-'), false, `Unexpected legacy ID: ${member.id}`);
    }
    const akilCanonical = initialData.assignableMembers.find((m) => m.name === 'Akilanethran');
    const vigCanonical = initialData.assignableMembers.find((m) => m.name === 'Vigneshwara');
    assert.ok(akilCanonical && vigCanonical);

    const todayIST = getTodayDateKeyIST();
    const [ty, tm, td] = todayIST.split('-').map(Number);
    const futureStart = new Date(Date.UTC(ty, tm - 1, td + 5)).toISOString().slice(0, 10);
    const futureEnd = new Date(Date.UTC(ty, tm - 1, td + 7)).toISOString().slice(0, 10);
    const pastStart = new Date(Date.UTC(ty, tm - 1, td - 3)).toISOString().slice(0, 10);
    const pastEnd = new Date(Date.UTC(ty, tm - 1, td - 1)).toISOString().slice(0, 10);

    // 3 & 4: Student and Mentor MUST get 403 on POST /api/tasks and PATCH /api/tasks/:id/dates
    const studentCreateRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({
        id: 'ST_DENY',
        title: 'Unauthorized student task',
        assignedOwner: studentUsers[0].name,
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: futureStart,
        endDate: futureEnd,
      }),
    });
    assert.equal(studentCreateRes.status, 403);

    const mentorCreateRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mentorToken}`,
      },
      body: JSON.stringify({
        id: 'MT_DENY',
        title: 'Unauthorized mentor task',
        assignedOwner: studentUsers[0].name,
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: futureStart,
        endDate: futureEnd,
      }),
    });
    assert.equal(mentorCreateRes.status, 403);

    const studentEditDatesRes = await fetch(`${srv.baseUrl}/api/tasks/F1/dates`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({ startDate: futureStart, endDate: futureEnd }),
    });
    assert.equal(studentEditDatesRes.status, 403);

    const mentorEditDatesRes = await fetch(`${srv.baseUrl}/api/tasks/F1/dates`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${mentorToken}`,
      },
      body: JSON.stringify({ startDate: futureStart, endDate: futureEnd }),
    });
    assert.equal(mentorEditDatesRes.status, 403);

    // 5: Duplicate Task ID rejected (409)
    const dupRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        id: 'f1',
        title: 'Duplicate task id',
        assignedOwner: studentUsers[0].name,
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: futureStart,
        endDate: futureEnd,
      }),
    });
    assert.equal(dupRes.status, 409);

    // 6: Invalid date ranges rejected (400)
    const badRangeRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        id: 'BAD_DATE',
        title: 'Inverted date range',
        assignedOwner: studentUsers[0].name,
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: futureEnd,
        endDate: futureStart,
      }),
    });
    assert.equal(badRangeRes.status, 400);

    // Direct Review or Completed status creation rejected (400)
    const badStatusRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        id: 'BAD_STAT',
        title: 'Cannot start completed',
        assignedOwner: studentUsers[0].name,
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: futureStart,
        endDate: futureEnd,
        status: 'Completed',
      }),
    });
    assert.equal(badStatusRes.status, 400);

    // 7: Invalid assignees (Mentor, check1, Owner, legacy duplicate tm-*, ID/name mismatch), missing dep, self-dep rejected (400)
    for (const invalidPayload of [
      { assignedOwner: mentorUser.name },
      { assignedOwner: 'Owner' },
      { assignedOwner: 'Naveen' },
      { assignedOwner: 'check1' },
      { assignedOwnerId: 'tm-akilanethran', assignedOwner: 'Akilanethran' },
      { assignedOwnerId: akilCanonical.id, assignedOwner: 'Brightton' },
    ]) {
      const badAssigneeRes = await fetch(`${srv.baseUrl}/api/tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          id: 'BAD_OWN',
          title: 'Invalid assignee test',
          batch: 'B1',
          stage: 'Phase 1 — Foundation',
          startDate: futureStart,
          endDate: futureEnd,
          ...invalidPayload,
        }),
      });
      assert.equal(
        badAssigneeRes.status,
        400,
        `Expected 400 for invalid assignee ${JSON.stringify(invalidPayload)}`
      );
    }

    // Reassignment endpoint enforces the exact same 4 canonical members
    for (const invalidOwnerPayload of [
      { assignedOwner: 'check1' },
      { assignedOwner: 'Owner' },
      { assignedOwner: mentorUser.name },
      { studentId: 'tm-akilanethran', assignedOwner: 'Akilanethran' },
      { studentId: akilCanonical.id, assignedOwner: 'Nickson' },
    ]) {
      const badReassignRes = await fetch(`${srv.baseUrl}/api/tasks/F1/owner`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify(invalidOwnerPayload),
      });
      assert.equal(
        badReassignRes.status,
        400,
        `Expected 400 for invalid reassignment ${JSON.stringify(invalidOwnerPayload)}`
      );
    }

    const badDepRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        id: 'BAD_DEP',
        title: 'Missing dependency task',
        assignedOwner: studentUsers[0].name,
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: futureStart,
        endDate: futureEnd,
        dependencies: 'NONEXISTENT_999',
      }),
    });
    assert.equal(badDepRes.status, 400);

    const selfDepRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        id: 'SELF1',
        title: 'Self dependency',
        assignedOwner: studentUsers[0].name,
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: futureStart,
        endDate: futureEnd,
        dependencies: 'SELF1',
      }),
    });
    assert.equal(selfDepRes.status, 400);

    // 1 & 9: Owner creates a FUTURE task -> starts as Pending
    const createFutureRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        id: 'NEW_FUT',
        title: 'Post-launch monitoring',
        assignedOwner: studentUsers[0].name,
        batch: 'B3',
        stage: 'Post-Launch',
        startDate: futureStart,
        endDate: futureEnd,
        dependencies: 'F1',
      }),
    });
    assert.equal(createFutureRes.status, 201);
    const createdFuture = await createFutureRes.json();
    assert.equal(createdFuture.task.id, 'NEW_FUT');
    assert.equal(createdFuture.task.status, 'Pending');
    assert.equal(createdFuture.task.duration, '3 days');
    assert.equal(createdFuture.summary.total, initialTaskCount + 1);

    // 1 & 9: Owner creates an ALREADY-STARTED task -> reconciled automatically to In Progress
    const createTodayRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        id: 'NEW_NOW',
        title: 'Immediate audit task',
        assignedOwnerId: vigCanonical.id,
        assignedOwner: vigCanonical.name,
        batch: 'B1',
        stage: 'Phase 1 — Foundation',
        startDate: todayIST,
        endDate: futureEnd,
        dependencies: 'NEW_FUT',
      }),
    });
    assert.equal(createTodayRes.status, 201);
    const createdNow = await createTodayRes.json();
    assert.equal(createdNow.task.status, 'In Progress');
    assert.equal(createdNow.task.assignedOwner, 'Vigneshwara');
    assert.equal(createdNow.autoUpdatedCount, 1);

    // 2 & 8: Owner edits existing overdue task's dates to future -> overdue clears, assignment preserved!
    const targetTask = initialData.tasks.find((t) => t.status !== 'Completed');
    assert.ok(targetTask);
    const beforeAssignedOwner = targetTask.assignedOwner;
    const beforeStatus = targetTask.status;

    const editPastRes = await fetch(
      `${srv.baseUrl}/api/tasks/${encodeURIComponent(targetTask.id)}/dates`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({
          startDate: pastStart,
          endDate: pastEnd,
          assignedOwner: 'ShouldBeIgnored',
          status: 'Completed',
        }),
      }
    );
    assert.equal(editPastRes.status, 200);
    const editedPast = await editPastRes.json();
    assert.equal(editedPast.task.assignedOwner, beforeAssignedOwner);
    assert.equal(editedPast.task.status, beforeStatus);
    assert.equal(editedPast.task.duration, '3 days');
    assert.equal(isTaskOverdue(editedPast.task, editedPast.task.status), true);

    const overdueBeforeExtend = editedPast.summary.overdue;
    const extendRes = await fetch(
      `${srv.baseUrl}/api/tasks/${encodeURIComponent(targetTask.id)}/dates`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ownerToken}`,
        },
        body: JSON.stringify({ startDate: pastStart, endDate: futureEnd }),
      }
    );
    assert.equal(extendRes.status, 200);
    const extended = await extendRes.json();
    assert.equal(isTaskOverdue(extended.task, extended.task.status), false);
    assert.equal(extended.summary.overdue, overdueBeforeExtend - 1);

    // 10: Editing dates on a Completed task never reopens it
    const completedTask = initialData.tasks.find((t) => t.status === 'Completed');
    if (completedTask) {
      const editDoneRes = await fetch(
        `${srv.baseUrl}/api/tasks/${encodeURIComponent(completedTask.id)}/dates`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ownerToken}`,
          },
          body: JSON.stringify({ startDate: futureStart, endDate: futureEnd }),
        }
      );
      assert.equal(editDoneRes.status, 200);
      const editedDone = await editDoneRes.json();
      assert.equal(editedDone.task.status, 'Completed');
    }

    // 11 & 12: Simulate full server restart + startup seeding -> new tasks & modified dates survive!
    await srv.stop();
    srv = await startTempServer(copy.dbPath, jwtSecret);

    const afterRestartRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(afterRestartRes.status, 200);
    const afterRestart = await afterRestartRes.json();
    assert.equal(afterRestart.tasks.length, initialTaskCount + 2);
    const persistedFuture = afterRestart.tasks.find((t) => t.id === 'NEW_FUT');
    const persistedEdited = afterRestart.tasks.find((t) => t.id === targetTask.id);
    assert.ok(persistedFuture);
    assert.equal(persistedFuture.status, 'Pending');
    assert.equal(persistedEdited.endDate, formatTaskDateLabel(futureEnd));

    // 13: Verify activity logs recorded TASK_CREATED and DATES_UPDATED
    const actRes = await fetch(`${srv.baseUrl}/api/activity?limit=50`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(actRes.status, 200);
    const actData = await actRes.json();
    const createdLog = actData.logs.find(
      (l) => l.task_id === 'NEW_FUT' && l.action === 'TASK_CREATED'
    );
    const datesLog = actData.logs.find(
      (l) => l.task_id === targetTask.id && l.action === 'DATES_UPDATED'
    );
    assert.ok(createdLog, 'Expected TASK_CREATED activity log');
    assert.equal(createdLog.user_name, ownerUser.name);
    assert.ok(datesLog, 'Expected DATES_UPDATED activity log');
    assert.equal(datesLog.user_name, ownerUser.name);

    // Move NEW_FUT start date to today -> automatic reconciliation updates Pending -> In Progress
    const pullForwardRes = await fetch(`${srv.baseUrl}/api/tasks/NEW_FUT/dates`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ startDate: todayIST, endDate: futureEnd }),
    });
    assert.equal(pullForwardRes.status, 200);
    const pulled = await pullForwardRes.json();
    assert.equal(pulled.task.status, 'In Progress');

    // Assigned canonical Student can now submit NEW_FUT for Review, then Owner marks it Completed!
    const canonicalStudent = await srv.db.queryOne(
      "SELECT id, name, phone, role FROM users WHERE role = 'student' AND phone = '9363970620'"
    );
    const canonicalStudentToken = signTestToken(canonicalStudent, jwtSecret);
    const submitReviewRes = await fetch(`${srv.baseUrl}/api/tasks/NEW_FUT/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${canonicalStudentToken}`,
      },
      body: JSON.stringify({ status: 'Review' }),
    });
    assert.equal(submitReviewRes.status, 200);

    const completeRes = await fetch(`${srv.baseUrl}/api/tasks/NEW_FUT/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({ status: 'Completed' }),
    });
    assert.equal(completeRes.status, 200);
  } finally {
    if (srv) await srv.stop();
    copy.cleanup();
  }
});

test('UI renders Add Task and Edit Dates strictly for Owner, hidden for Student and Mentor', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { build } = await import('esbuild');

  const bundle = await build({
    entryPoints: [path.join(REPO_ROOT, 'src', 'components', 'TaskTable.jsx')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'],
  });
  const cacheDir = path.join(REPO_ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpFile = path.join(cacheDir, `owner-mgmt-ssr-${Date.now()}.mjs`);
  fs.writeFileSync(tmpFile, bundle.outputFiles[0].text, 'utf8');

  try {
    const { default: TaskTable } = await import(`file://${tmpFile.replace(/\\/g, '/')}`);
    const sampleTasks = [
      {
        id: 'F1',
        excelRow: 2,
        title: 'Schema',
        originalOwner: 'Brightton',
        assignedOwner: 'Brightton',
        batch: 'B2',
        startDate: 'Fri 18 Dec',
        endDate: 'Sat 19 Dec',
        duration: '2 days',
        stage: 'Phase 1',
        dependencies: '—',
        status: 'In Progress',
        isOwnerTask: false,
      },
    ];
    const students = [{ id: 's1', name: 'Brightton', role: 'student' }];

    const ownerPerms = getUserPermissions({ role: ROLES.OWNER });
    const ownerHtml = renderToStaticMarkup(
      React.createElement(TaskTable, {
        tasks: sampleTasks,
        currentUser: { id: 'o1', name: 'Naveen', role: 'owner' },
        registeredStudents: students,
        canUpdateStatus: ownerPerms.canUpdateTaskStatus,
        canCompleteOwnerTask: ownerPerms.canCompleteOwnerTask,
        canUpdateOwner: ownerPerms.canUpdateTaskOwner,
        canUpdateOwnerReview: ownerPerms.canUpdateOwnerReview,
        canCreateTask: ownerPerms.canCreateTask,
        canEditTaskDates: ownerPerms.canEditTaskDates,
        updatingTaskId: null,
        isLoading: false,
        onStatusChange: () => {},
        onOwnerChange: () => {},
        onOwnerReviewChange: () => {},
        onOpenAddTask: () => {},
        onOpenEditDates: () => {},
        onResetFilters: () => {},
      })
    );
    assert.ok(ownerHtml.includes('+ Add Task'));
    assert.ok(ownerHtml.includes('aria-label="Edit dates for F1"'));

    for (const role of [ROLES.STUDENT, ROLES.MENTOR]) {
      const perms = getUserPermissions({ role });
      const html = renderToStaticMarkup(
        React.createElement(TaskTable, {
          tasks: sampleTasks,
          currentUser: { id: 'u1', name: 'Brightton', role },
          registeredStudents: students,
          canUpdateStatus: perms.canUpdateTaskStatus,
          canCompleteOwnerTask: perms.canCompleteOwnerTask,
          canUpdateOwner: perms.canUpdateTaskOwner,
          canUpdateOwnerReview: perms.canUpdateOwnerReview,
          canCreateTask: perms.canCreateTask,
          canEditTaskDates: perms.canEditTaskDates,
          updatingTaskId: null,
          isLoading: false,
          onStatusChange: () => {},
          onOwnerChange: () => {},
          onOwnerReviewChange: () => {},
          onResetFilters: () => {},
        })
      );
      assert.equal(html.includes('+ Add Task'), false);
      assert.equal(html.includes('Edit Dates'), false);
      assert.equal(html.includes('Mark Completed'), false);
    }
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('resolveCanonicalAssignableMembers reports ambiguity when duplicates lack canonical phone', async () => {
  const { resolveCanonicalAssignableMembers } = await import('../server/utils/permissions.js');
  const { members, ambiguous } = resolveCanonicalAssignableMembers([
    { id: 'dup-1', name: 'Akilanethran', phone: '1111111111', role: 'student' },
    { id: 'dup-2', name: 'Akilanethran', phone: '2222222222', role: 'student' },
    { id: 'canon-b', name: 'Brightton', phone: '9361123899', role: 'student' },
    { id: 'legacy-b', name: 'Brightton', phone: '9000000002', role: 'student' },
    { id: 'extra', name: 'check1', phone: '1234567890', role: 'student' },
  ]);
  assert.deepEqual(
    members.map((m) => ({ id: m.id, name: m.name })),
    [{ id: 'canon-b', name: 'Brightton' }]
  );
  assert.deepEqual(ambiguous, [
    { name: 'Akilanethran', candidateIds: ['dup-1', 'dup-2'] },
  ]);
});

test('modal effects are immune to polling reference churn and Dashboard pauses polling when modal is open', () => {
  const addSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'AddTaskModal.jsx'),
    'utf8'
  );
  const editSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'EditDatesModal.jsx'),
    'utf8'
  );
  const dashSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'Dashboard.jsx'),
    'utf8'
  );

  assert.ok(addSrc.includes('wasOpenRef'), 'AddTaskModal must guard init with wasOpenRef');
  assert.equal(
    addSrc.includes('[isOpen, assignableMembers, batchOptions, stageOptions]'),
    false,
    'AddTaskModal must not reset on polling array reference changes'
  );
  assert.ok(
    editSrc.includes('initializedTaskIdRef'),
    'EditDatesModal must guard init with initializedTaskIdRef'
  );
  for (const flag of [
    'isAddTaskOpen',
    'Boolean(editingDateTask)',
    'Boolean(editingAssigneeTaskId)',
    'Boolean(deletingTask)',
  ]) {
    assert.ok(
      dashSrc.includes(flag),
      `Dashboard must include ${flag} in isModalOpen polling pause`
    );
  }
  assert.ok(
    dashSrc.includes('if (isModalOpen) {'),
    'Dashboard must suspend background polling while a modal is open'
  );
});

test('status recalculation after Owner date edit handles all transitions atomically on disposable DB copy', async () => {
  const { computeRescheduledStatus, reconcilePendingTasks } = await import(
    '../server/utils/statusScheduler.js'
  );

  // Pure decision matrix verification
  assert.equal(
    computeRescheduledStatus({ currentStatus: 'Pending', nextStartKey: '2026-12-31', todayIST: '2026-12-31' }),
    'In Progress'
  );
  assert.equal(
    computeRescheduledStatus({ currentStatus: 'Pending', nextStartKey: '2027-01-02', todayIST: '2026-12-31' }),
    'Pending'
  );
  assert.equal(
    computeRescheduledStatus({ currentStatus: 'In Progress', nextStartKey: '2027-01-02', todayIST: '2026-12-31' }),
    'Pending'
  );
  assert.equal(
    computeRescheduledStatus({ currentStatus: 'In Progress', nextStartKey: '2026-12-31', todayIST: '2026-12-31' }),
    'In Progress'
  );
  assert.equal(
    computeRescheduledStatus({ currentStatus: 'Review', nextStartKey: '2027-01-10', todayIST: '2026-12-31' }),
    'Review'
  );
  assert.equal(
    computeRescheduledStatus({ currentStatus: 'Completed', nextStartKey: '2027-01-10', todayIST: '2026-12-31' }),
    'Completed'
  );

  const copy = makeDisposableCopy();
  const jwtSecret = 'test-only-reschedule-secret-12345';
  let srv = null;

  try {
    srv = await startTempServer(copy.dbPath, jwtSecret);
    const ownerUser = await srv.db.queryOne(
      "SELECT id, name, phone, role FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1"
    );
    const studentUser = await srv.db.queryOne(
      "SELECT id, name, phone, role FROM users WHERE role = 'student' AND phone = '9363970620'"
    );
    const mentorUser = await srv.db.queryOne(
      "SELECT id, name, phone, role FROM users WHERE role = 'mentor' ORDER BY created_at ASC LIMIT 1"
    );
    assert.ok(ownerUser && studentUser && mentorUser);

    const ownerToken = signTestToken(ownerUser, jwtSecret);
    const studentToken = signTestToken(studentUser, jwtSecret);
    const mentorToken = signTestToken(mentorUser, jwtSecret);

    const todayIST = getTodayDateKeyIST();
    const [ty, tm, td] = todayIST.split('-').map(Number);
    const plus2 = new Date(Date.UTC(ty, tm - 1, td + 2)).toISOString().slice(0, 10);
    const plus4 = new Date(Date.UTC(ty, tm - 1, td + 4)).toISOString().slice(0, 10);
    const plus6 = new Date(Date.UTC(ty, tm - 1, td + 6)).toISOString().slice(0, 10);

    // Pick a task assigned to Akilanethran and ensure it starts In Progress
    await srv.db.execute(
      "UPDATE task_statuses SET status = 'In Progress' WHERE task_id = 'F2'"
    );
    // Also set a task to Review and verify Completed task stays protected
    await srv.db.execute(
      "UPDATE task_statuses SET status = 'Review' WHERE task_id = 'A2'"
    );
    await srv.db.execute(
      "UPDATE task_statuses SET status = 'Completed' WHERE task_id = 'F5'"
    );

    const beforeRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const beforeData = await beforeRes.json();
    const beforePending = beforeData.summary.pending;
    const beforeInProgress = beforeData.summary.inProgress;

    // 1. Owner moves In Progress task F2 start date +2 days into future -> Pending atomically!
    const moveFutureRes = await fetch(`${srv.baseUrl}/api/tasks/F2/dates`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ startDate: plus2, endDate: plus4 }),
    });
    assert.equal(moveFutureRes.status, 200);
    const movedFuture = await moveFutureRes.json();
    assert.equal(movedFuture.task.status, 'Pending');
    assert.equal(movedFuture.statusChanged, true);
    assert.equal(movedFuture.previousStatus, 'In Progress');
    assert.equal(movedFuture.newStatus, 'Pending');
    assert.equal(movedFuture.summary.pending, beforePending + 1);
    assert.equal(movedFuture.summary.inProgress, beforeInProgress - 1);
    assert.equal(isTaskOverdue(movedFuture.task, movedFuture.task.status), false);

    // Student cannot submit rescheduled Pending task F2 for Review (403)
    const studentSubmitRes = await fetch(`${srv.baseUrl}/api/tasks/F2/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ status: 'Review' }),
    });
    assert.equal(studentSubmitRes.status, 403);

    // Neither Student nor Owner can manually set Pending (403)
    for (const tok of [studentToken, ownerToken, mentorToken]) {
      const manualPending = await fetch(`${srv.baseUrl}/api/tasks/F2/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ status: 'Pending' }),
      });
      assert.equal(manualPending.status, 403);
    }

    // 2. Owner edits ONLY End Date on an In Progress task (F1) -> stays In Progress!
    const f1Row = beforeData.tasks.find((t) => t.id === 'F1');
    const f1StartKey = parseTaskDateKey(f1Row.startDate);
    await srv.db.execute("UPDATE task_statuses SET status = 'In Progress' WHERE task_id = 'F1'");
    const endOnlyRes = await fetch(`${srv.baseUrl}/api/tasks/F1/dates`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ startDate: f1StartKey, endDate: plus6 }),
    });
    assert.equal(endOnlyRes.status, 200);
    const endOnly = await endOnlyRes.json();
    assert.equal(endOnly.task.status, 'In Progress');
    assert.equal(endOnly.statusChanged, false);

    // 3. Review and Completed tasks remain protected regardless of future Start Date!
    const reviewMoveRes = await fetch(`${srv.baseUrl}/api/tasks/A2/dates`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ startDate: plus2, endDate: plus4 }),
    });
    assert.equal((await reviewMoveRes.json()).task.status, 'Review');

    const completedMoveRes = await fetch(`${srv.baseUrl}/api/tasks/F5/dates`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ startDate: plus2, endDate: plus4 }),
    });
    assert.equal((await completedMoveRes.json()).task.status, 'Completed');

    // 4. Backend restart persistence check: F2 remains Pending with rescheduled dates
    await srv.stop();
    srv = await startTempServer(copy.dbPath, jwtSecret);
    const afterRestartRes = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const afterRestart = await afterRestartRes.json();
    const f2After = afterRestart.tasks.find((t) => t.id === 'F2');
    assert.equal(f2After.status, 'Pending');
    assert.equal(f2After.startDate, formatTaskDateLabel(plus2));

    // 5. Activity log recorded BOTH DATES_UPDATED and STATUS_AUTO_UPDATED (In Progress -> Pending)
    const actRes = await fetch(`${srv.baseUrl}/api/activity?taskId=F2`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const act = await actRes.json();
    assert.ok(act.logs.some((l) => l.action === 'DATES_UPDATED'));
    assert.ok(
      act.logs.some(
        (l) =>
          l.action === 'STATUS_AUTO_UPDATED' &&
          l.old_value === 'In Progress' &&
          l.new_value === 'Pending' &&
          l.user_role === 'system'
      )
    );

    // 6. Auto-scheduler activates rescheduled Pending task when new Start Date arrives AND logs it!
    const arrivalDate = new Date(Date.UTC(ty, tm - 1, td + 2, 0, 5));
    const recon = await reconcilePendingTasks(srv.db, {
      referenceDate: arrivalDate,
      trigger: 'cron',
    });
    assert.ok(recon.updatedTaskIds.includes('F2'));
    const f2StatusAfter = await srv.db.queryOne(
      "SELECT status FROM task_statuses WHERE task_id = 'F2'"
    );
    assert.equal(f2StatusAfter.status, 'In Progress');

    const latestAutoLog = await srv.db.queryOne(
      "SELECT old_value, new_value FROM activity_logs WHERE task_id = 'F2' AND action = 'STATUS_AUTO_UPDATED' ORDER BY id DESC LIMIT 1"
    );
    assert.deepEqual(
      { old_value: latestAutoLog.old_value, new_value: latestAutoLog.new_value },
      { old_value: 'Pending', new_value: 'In Progress' }
    );

    // 7. Moving a Pending task's start date to today -> In Progress immediately
    await srv.db.execute("UPDATE task_statuses SET status = 'Pending' WHERE task_id = 'B3'");
    await srv.db.execute("UPDATE tasks SET start_date = ?, end_date = ? WHERE id = 'B3'", [
      formatTaskDateLabel(plus2),
      formatTaskDateLabel(plus4),
    ]);
    const moveTodayRes = await fetch(`${srv.baseUrl}/api/tasks/B3/dates`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ startDate: todayIST, endDate: plus4 }),
    });
    const movedToday = await moveTodayRes.json();
    assert.equal(movedToday.task.status, 'In Progress');
    assert.equal(movedToday.statusChanged, true);
    assert.equal(movedToday.previousStatus, 'Pending');
    assert.equal(movedToday.newStatus, 'In Progress');
  } finally {
    if (srv) await srv.stop();
    copy.cleanup();
  }
});

test('bidirectional reconciliation repairs pre-existing future-dated In Progress tasks without duplicate logs', async () => {
  const { reconcilePendingTasks } = await import('../server/utils/statusScheduler.js');
  const copy = makeDisposableCopy();
  const jwtSecret = 'test-only-bidir-secret-12345';
  let srv = null;

  try {
    srv = await startTempServer(copy.dbPath, jwtSecret);
    const ownerUser = await srv.db.queryOne(
      "SELECT id, name, phone, role FROM users WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1"
    );
    const ownerToken = signTestToken(ownerUser, jwtSecret);

    // Seed two tasks matching the exact reported bug: future start date (2027-01-01) stuck In Progress!
    const dec31 = new Date('2026-12-31T12:00:00.000Z'); // 2026-12-31 17:30 IST
    const jan01 = new Date('2027-01-01T00:05:00.000Z'); // 2027-01-01 05:35 IST

    await srv.db.execute(
      `INSERT INTO tasks (id, excel_row, day, title, original_owner, assigned_owner, batch, start_date, end_date, duration, stage, dependencies)
       VALUES ('FUT_A', 901, 15, 'Future Stuck A', 'Nickson', 'Nickson', 'B2', 'Fri 01 Jan 2027', 'Sat 02 Jan 2027', '2 days', 'Phase 1 — Foundation', '—')`
    );
    await srv.db.execute("INSERT INTO task_statuses (task_id, status) VALUES ('FUT_A', 'In Progress')");
    await srv.db.execute(
      `INSERT INTO tasks (id, excel_row, day, title, original_owner, assigned_owner, batch, start_date, end_date, duration, stage, dependencies)
       VALUES ('FUT_B', 902, 15, 'Future Stuck B', 'Vigneshwara', 'Vigneshwara', 'B2', 'Fri 01 Jan 2027', 'Fri 01 Jan 2027', '1 day', 'Phase 1 — Foundation', '—')`
    );
    await srv.db.execute("INSERT INTO task_statuses (task_id, status) VALUES ('FUT_B', 'In Progress')");

    // Also protect Review and Completed tasks with future start dates
    await srv.db.execute("UPDATE tasks SET start_date = 'Fri 01 Jan 2027', end_date = 'Sat 02 Jan 2027' WHERE id = 'A2'");
    await srv.db.execute("UPDATE task_statuses SET status = 'Review' WHERE id IN (SELECT id FROM task_statuses WHERE task_id = 'A2')");
    await srv.db.execute("UPDATE tasks SET start_date = 'Fri 01 Jan 2027', end_date = 'Sat 02 Jan 2027' WHERE id = 'F5'");
    await srv.db.execute("UPDATE task_statuses SET status = 'Completed' WHERE task_id = 'F5'");

    // Run bidirectional reconciliation at 2026-12-31 IST — NO date edit needed!
    const run1 = await reconcilePendingTasks(srv.db, {
      referenceDate: dec31,
      trigger: 'startup',
    });
    assert.ok(run1.revertedToPendingTaskIds.includes('FUT_A'));
    assert.ok(run1.revertedToPendingTaskIds.includes('FUT_B'));

    const res1 = await fetch(`${srv.baseUrl}/api/tasks`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const data1 = await res1.json();
    assert.equal(data1.tasks.find((t) => t.id === 'FUT_A').status, 'Pending');
    assert.equal(data1.tasks.find((t) => t.id === 'FUT_B').status, 'Pending');
    assert.equal(data1.tasks.find((t) => t.id === 'A2').status, 'Review');
    assert.equal(data1.tasks.find((t) => t.id === 'F5').status, 'Completed');

    // Repeated reconciliation at 2026-12-31 IST is strictly idempotent (0 updates, 0 duplicate logs)
    const run2 = await reconcilePendingTasks(srv.db, {
      referenceDate: dec31,
      trigger: 'fetch_reconcile',
    });
    assert.equal(run2.updatedCount, 0);

    const logsFutA = await srv.db.queryAll(
      "SELECT old_value, new_value FROM activity_logs WHERE task_id = 'FUT_A' AND action = 'STATUS_AUTO_UPDATED' ORDER BY id ASC"
    );
    assert.equal(logsFutA.length, 1);
    assert.deepEqual(
      { old_value: logsFutA[0].old_value, new_value: logsFutA[0].new_value },
      { old_value: 'In Progress', new_value: 'Pending' }
    );

    // When 1 Jan 2027 IST arrives, FUT_A and FUT_B automatically activate to In Progress!
    const runArrival = await reconcilePendingTasks(srv.db, {
      referenceDate: jan01,
      trigger: 'cron',
    });
    assert.ok(runArrival.activatedTaskIds.includes('FUT_A'));
    assert.ok(runArrival.activatedTaskIds.includes('FUT_B'));
    assert.equal(
      (await srv.db.queryOne("SELECT status FROM task_statuses WHERE task_id = 'FUT_A'")).status,
      'In Progress'
    );
    assert.equal(
      (await srv.db.queryOne("SELECT status FROM task_statuses WHERE task_id = 'FUT_B'")).status,
      'In Progress'
    );

    const logsFutAAfter = await srv.db.queryAll(
      "SELECT old_value, new_value FROM activity_logs WHERE task_id = 'FUT_A' AND action = 'STATUS_AUTO_UPDATED' ORDER BY id ASC"
    );
    assert.equal(logsFutAAfter.length, 2);
    assert.deepEqual(
      { old_value: logsFutAAfter[1].old_value, new_value: logsFutAAfter[1].new_value },
      { old_value: 'Pending', new_value: 'In Progress' }
    );
  } finally {
    if (srv) await srv.stop();
    copy.cleanup();
  }
});
