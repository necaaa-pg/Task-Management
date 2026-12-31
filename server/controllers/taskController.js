import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
  getTodayDateKeyIST,
  hasCircularDependency,
  parseDependencyTokens,
  parseTaskDateKey,
} from '../../src/data/tasks.js';
import { getDatabase } from '../config/database.js';
import {
  ALLOWED_ASSIGNABLE_MEMBERS,
  ROLES,
  evaluateStatusTransition,
  isOwnerAssignedTaskRow,
  isTaskAssignedToStudentRow,
  resolveCanonicalAssignableMembers,
} from '../utils/permissions.js';
import {
  AUTO_STATUS_ACTION,
  SYSTEM_ACTOR,
  computeDashboardSummary,
  computeRescheduledStatus,
  getUnusualTaskStatuses,
  reconcilePendingTasks,
} from '../utils/statusScheduler.js';
import {
  validateCreateTaskBody,
  validateOwnerBody,
  validateReviewBody,
  validateStatusBody,
  validateUpdateDatesBody,
} from '../utils/validators.js';

const TASK_SELECT_SQL = `
  SELECT
    t.id,
    t.excel_row,
    t.day,
    t.title,
    t.original_owner,
    t.assigned_owner,
    t.batch,
    t.start_date,
    t.end_date,
    t.duration,
    t.stage,
    t.dependencies,
    t.milestone,
    t.created_at,
    COALESCE(ts.status, '${DEFAULT_STATUS}') AS status,
    ts.updated_by,
    COALESCE(uu.name, ts.updated_by_name) AS updated_by_name,
    ts.updated_at,
    ts.completed_by,
    COALESCE(cu.name, ts.completed_by_name) AS completed_by_name,
    ts.completed_at,
    r.review_status,
    r.reviewed_by,
    COALESCE(ru.name, r.reviewed_by_name) AS reviewed_by_name,
    r.reviewed_at
  FROM tasks t
  LEFT JOIN task_statuses ts ON ts.task_id = t.id
  LEFT JOIN users uu ON uu.id = ts.updated_by
  LEFT JOIN users cu ON cu.id = ts.completed_by
  LEFT JOIN owner_reviews r ON r.task_id = t.id
  LEFT JOIN users ru ON ru.id = r.reviewed_by
`;

async function loadAssigneesByTaskId(db, taskId = null) {
  const rows = taskId
    ? await db.queryAll(
        `SELECT ta.task_id, u.id, u.name, u.role
         FROM task_assignees ta
         JOIN users u ON u.id = ta.user_id
         WHERE ta.task_id = ?
         ORDER BY ta.assigned_at ASC, u.name ASC`,
        [taskId]
      )
    : await db.queryAll(
        `SELECT ta.task_id, u.id, u.name, u.role
         FROM task_assignees ta
         JOIN users u ON u.id = ta.user_id
         ORDER BY ta.task_id ASC, ta.assigned_at ASC, u.name ASC`
      );

  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.task_id)) {
      map.set(row.task_id, []);
    }
    map.get(row.task_id).push({
      id: row.id,
      name: row.name,
      role: row.role,
    });
  }
  return map;
}

function formatMembersDisplay(members = [], fallback = '') {
  if (Array.isArray(members) && members.length > 0) {
    return members.map((m) => m.name).join(' + ');
  }
  return fallback || '';
}

async function formatTaskRow(row, db, ownerNamesSet = null, assigneesByTaskId = null) {
  const assignedMembers = assigneesByTaskId
    ? assigneesByTaskId.get(row.id) || []
    : (await loadAssigneesByTaskId(db, row.id)).get(row.id) || [];
  const hasNormalizedAssignees = assignedMembers.length > 0;
  const isOwnerTask = hasNormalizedAssignees
    ? false
    : await isOwnerAssignedTaskRow(row, db, ownerNamesSet);

  return {
    id: row.id,
    excelRow: row.excel_row,
    day: row.day,
    title: row.title,
    originalOwner: row.original_owner,
    assignedOwner: hasNormalizedAssignees
      ? formatMembersDisplay(assignedMembers)
      : row.assigned_owner,
    assignedMembers,
    assignedMemberIds: assignedMembers.map((member) => member.id),
    batch: row.batch,
    startDate: row.start_date,
    endDate: row.end_date,
    duration: row.duration,
    stage: row.stage,
    dependencies: row.dependencies,
    milestone: row.milestone,
    createdAt: row.created_at,
    status: row.status,
    updatedBy: row.updated_by_name || null,
    updatedAt: row.updated_at || null,
    completedBy: row.completed_by_name || null,
    completedAt: row.completed_at || null,
    isOwnerTask,
    reviewStatus: isOwnerTask
      ? row.review_status || DEFAULT_OWNER_REVIEW_STATUS
      : null,
    reviewedBy: isOwnerTask ? row.reviewed_by_name || null : null,
    reviewedAt: isOwnerTask ? row.reviewed_at || null : null,
  };
}

async function getFormattedTaskById(db, taskId) {
  const [row, assigneesByTaskId] = await Promise.all([
    db.queryOne(`${TASK_SELECT_SQL} WHERE t.id = ?`, [taskId]),
    loadAssigneesByTaskId(db, taskId),
  ]);
  return row ? formatTaskRow(row, db, null, assigneesByTaskId) : null;
}

function matchAllowedCanonicalMembers(
  studentRows,
  { assignedMemberIds, memberId, memberName }
) {
  const { members: allowedMembers, ambiguous } =
    resolveCanonicalAssignableMembers(studentRows);
  const allowedNames = ALLOWED_ASSIGNABLE_MEMBERS.map((m) => m.name).join(', ');

  if (ambiguous.length > 0) {
    const names = ambiguous.map((a) => a.name).join(', ');
    console.warn('Ambiguous duplicate team member accounts detected:', ambiguous);
    return {
      ok: false,
      status: 409,
      error: `Canonical account identification is ambiguous for: ${names}. Please verify user phone numbers before reassigning or creating tasks.`,
    };
  }

  if (Array.isArray(assignedMemberIds)) {
    const matched = [];
    const seen = new Set();
    for (const id of assignedMemberIds) {
      if (seen.has(id)) {
        return {
          ok: false,
          status: 400,
          error: 'Duplicate member IDs are not allowed in the same task assignment.',
        };
      }
      seen.add(id);
      const found = allowedMembers.find((m) => m.id === id);
      if (!found) {
        return {
          ok: false,
          status: 400,
          error: `Member ID '${id}' is not one of the allowed canonical team members (${allowedNames}).`,
        };
      }
      matched.push(found);
    }
    if (matched.length === 0) {
      return {
        ok: false,
        status: 400,
        error: 'At least one allowed team member must be selected.',
      };
    }
    return { ok: true, members: matched };
  }

  const single = matchAllowedCanonicalMember(studentRows, { memberId, memberName });
  if (!single.ok) return single;
  return { ok: true, members: [single.member] };
}

function matchAllowedCanonicalMember(studentRows, { memberId, memberName }) {
  const { members, ambiguous } = resolveCanonicalAssignableMembers(studentRows);
  const allowedNames = ALLOWED_ASSIGNABLE_MEMBERS.map((m) => m.name).join(', ');

  if (ambiguous.length > 0) {
    const names = ambiguous.map((a) => a.name).join(', ');
    console.warn('Ambiguous duplicate team member accounts detected:', ambiguous);
    return {
      ok: false,
      status: 409,
      error: `Canonical account identification is ambiguous for: ${names}. Please verify user phone numbers before reassigning or creating tasks.`,
    };
  }

  let matched = null;
  if (memberId) {
    matched = members.find((m) => m.id === memberId) || null;
    if (!matched) {
      return {
        ok: false,
        status: 400,
        error: `Assigned member ID is not one of the allowed canonical team members (${allowedNames}).`,
      };
    }
    if (memberName && matched.name.toLowerCase() !== memberName.trim().toLowerCase()) {
      return {
        ok: false,
        status: 400,
        error: 'Assigned member ID does not match the provided member name.',
      };
    }
    return { ok: true, member: matched };
  }

  if (memberName) {
    matched =
      members.find((m) => m.name.toLowerCase() === memberName.trim().toLowerCase()) ||
      null;
  }

  if (!matched) {
    return {
      ok: false,
      status: 400,
      error: `Assigned member must be one of: ${allowedNames}.`,
    };
  }

  return { ok: true, member: matched };
}

function computeScheduleDay(startKey, existingTasks = []) {
  let baseKey = null;
  for (const t of existingTasks) {
    const parsed = parseTaskDateKey(t.start_date);
    if (parsed && (!baseKey || parsed < baseKey)) {
      baseKey = parsed;
    }
  }
  const effectiveBase = baseKey || '2026-12-18';
  const [by, bm, bd] = effectiveBase.split('-').map(Number);
  const [sy, sm, sd] = startKey.split('-').map(Number);
  const diffDays = Math.round(
    (Date.UTC(sy, sm - 1, sd) - Date.UTC(by, bm - 1, bd)) / 86400000
  );
  return Math.max(1, diffDays + 1);
}

async function getTasksAndSummary(db) {
  const [rows, owners, assigneesByTaskId] = await Promise.all([
    db.queryAll(`${TASK_SELECT_SQL} ORDER BY t.excel_row ASC`),
    db.queryAll("SELECT id, name, role FROM users WHERE role = 'owner' ORDER BY name ASC"),
    loadAssigneesByTaskId(db),
  ]);
  const ownerNamesSet = new Set(
    owners.map((owner) => (owner.name || '').trim().toLowerCase()).filter(Boolean)
  );
  const tasks = await Promise.all(
    rows.map((row) => formatTaskRow(row, db, ownerNamesSet, assigneesByTaskId))
  );
  return {
    tasks,
    summary: computeDashboardSummary(tasks),
  };
}

export async function getTasks(req, res, next) {
  try {
    const db = await getDatabase();

    // Server-side reconciliation ensures missed cron runs do not leave
    // eligible Pending tasks stuck or future-dated In Progress tasks inconsistent.
    const reconciliation = await reconcilePendingTasks(db, {
      trigger: 'fetch_reconcile',
    });

    const [rows, studentRows, owners, unusualStatuses, assigneesByTaskId] =
      await Promise.all([
        db.queryAll(`${TASK_SELECT_SQL} ORDER BY t.excel_row ASC`),
        db.queryAll(
          "SELECT id, name, phone, role FROM users WHERE role = 'student' ORDER BY name ASC"
        ),
        db.queryAll(
          "SELECT id, name, role FROM users WHERE role = 'owner' ORDER BY name ASC"
        ),
        getUnusualTaskStatuses(db),
        loadAssigneesByTaskId(db),
      ]);

    const ownerNamesSet = new Set(
      owners.map((owner) => (owner.name || '').trim().toLowerCase()).filter(Boolean)
    );

    const tasks = await Promise.all(
      rows.map((row) => formatTaskRow(row, db, ownerNamesSet, assigneesByTaskId))
    );

    const summary = computeDashboardSummary(tasks);
    const { members: assignableMembers, ambiguous: ambiguousMembers } =
      resolveCanonicalAssignableMembers(studentRows);

    if (ambiguousMembers.length > 0) {
      console.warn('Ambiguous duplicate team member accounts detected:', ambiguousMembers);
    }

    return res.status(200).json({
      tasks,
      students: assignableMembers,
      assignableMembers,
      ambiguousMembers,
      summary,
      autoUpdatedCount: reconciliation.updatedCount,
      unusualStatuses,
    });
  } catch (error) {
    return next(error);
  }
}

export async function createTask(req, res, next) {
  try {
    if (req.user?.role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: only Owners can create new tasks.',
      });
    }

    const validation = validateCreateTaskBody(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const data = validation.data;
    const db = await getDatabase();
    const timestamp = new Date().toISOString();

    const outcome = await db.transaction(async (tx) => {
      if (tx.isPostgres) {
        await tx.execute(
          "SELECT pg_advisory_xact_lock(hashtext('task_tracker_create_task_v1'))"
        );
      }

      const duplicate = await tx.queryOne(
        'SELECT id FROM tasks WHERE LOWER(id) = LOWER(?)',
        [data.id]
      );
      if (duplicate) {
        return {
          ok: false,
          status: 409,
          error: `Task ID '${data.id}' already exists. Please choose a unique Task ID.`,
        };
      }

      const [studentRows, existingTasks] = await Promise.all([
        tx.queryAll("SELECT id, name, phone, role FROM users WHERE role = 'student'"),
        tx.queryAll('SELECT id, start_date, dependencies FROM tasks'),
      ]);

      const memberMatch = matchAllowedCanonicalMembers(studentRows, {
        assignedMemberIds: data.assignedMemberIds,
        memberId: data.assignedOwnerId,
        memberName: data.assignedOwner,
      });
      if (!memberMatch.ok) {
        return {
          ok: false,
          status: memberMatch.status,
          error: memberMatch.error,
        };
      }
      const matchedMembers = memberMatch.members;
      const primaryMemberName = matchedMembers[0].name;
      const assignedDisplayLabel = formatMembersDisplay(matchedMembers);

      const existingIdsMap = new Map(
        existingTasks.map((t) => [t.id.trim().toLowerCase(), t.id])
      );
      const canonicalDeps = [];
      for (const token of data.dependencyTokens) {
        if (token.toLowerCase() === data.id.toLowerCase()) {
          return {
            ok: false,
            status: 400,
            error: `Task '${data.id}' cannot depend on itself.`,
          };
        }
        const canonicalId = existingIdsMap.get(token.toLowerCase());
        if (!canonicalId) {
          return {
            ok: false,
            status: 400,
            error: `Dependency task '${token}' does not exist.`,
          };
        }
        canonicalDeps.push(canonicalId);
      }

      if (
        canonicalDeps.length > 0 &&
        hasCircularDependency(data.id, canonicalDeps, existingTasks)
      ) {
        return {
          ok: false,
          status: 400,
          error: 'Circular dependency detected. Please revise task dependencies.',
        };
      }

      const finalDependencies = data.isAllDependencies
        ? 'all'
        : canonicalDeps.length > 0
          ? Array.from(new Set(canonicalDeps)).join(', ')
          : '—';

      const maxRowRecord = await tx.queryOne(
        'SELECT COALESCE(MAX(excel_row), 0) AS max_row FROM tasks'
      );
      const nextExcelRow = Number(maxRowRecord?.max_row ?? 0) + 1;
      const day = computeScheduleDay(data.startKey, existingTasks);

      await tx.execute(
        `INSERT INTO tasks (
           id, excel_row, day, title, original_owner, assigned_owner,
           batch, start_date, end_date, duration, stage, dependencies, milestone, created_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          data.id,
          nextExcelRow,
          day,
          data.title,
          primaryMemberName,
          primaryMemberName,
          data.batch,
          data.startDateLabel,
          data.endDateLabel,
          data.durationLabel,
          data.stage,
          finalDependencies,
          data.milestone,
          timestamp,
        ]
      );

      for (const member of matchedMembers) {
        await tx.execute(
          `INSERT INTO task_assignees (task_id, user_id, assigned_at)
           VALUES (?, ?, ?)
           ON CONFLICT(task_id, user_id) DO NOTHING`,
          [data.id, member.id, timestamp]
        );
      }

      await tx.execute(
        `INSERT INTO task_statuses (
           task_id, status, updated_by, updated_by_name, updated_at
         )
         VALUES (?, 'Pending', ?, ?, ?)`,
        [data.id, req.user.id, req.user.name, timestamp]
      );

      const summaryNote = `${data.title} · Assigned: ${assignedDisplayLabel} · Batch: ${data.batch} · Phase: ${data.stage} · ${data.startDateLabel} → ${data.endDateLabel} (${data.durationLabel}) · Initial: Pending`;

      await tx.execute(
        `INSERT INTO activity_logs (
           task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
         )
         VALUES (?, ?, ?, ?, 'TASK_CREATED', NULL, ?, ?)`,
        [data.id, req.user.id, req.user.name, req.user.role, summaryNote, timestamp]
      );

      return { ok: true };
    });

    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error });
    }

    // Apply existing IST reconciliation so tasks whose start date has arrived auto-start.
    const reconciliation = await reconcilePendingTasks(db, {
      trigger: 'task_created',
    });

    const [createdTask, { summary }] = await Promise.all([
      getFormattedTaskById(db, data.id),
      getTasksAndSummary(db),
    ]);

    return res.status(201).json({
      task: createdTask,
      summary,
      autoUpdatedCount: reconciliation.updatedCount,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskDates(req, res, next) {
  try {
    if (req.user?.role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: only Owners can modify task dates.',
      });
    }

    const validation = validateUpdateDatesBody(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const { id: taskId } = req.params;
    const data = validation.data;
    const db = await getDatabase();
    const timestamp = new Date().toISOString();

    const outcome = await db.transaction(async (tx) => {
      const task = await tx.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
      if (!task) {
        return {
          ok: false,
          status: 404,
          error: `Task '${taskId}' not found.`,
        };
      }

      const lockClause = tx.isPostgres ? ' FOR UPDATE' : '';
      const existingStatusRow = await tx.queryOne(
        `SELECT task_id, status FROM task_statuses WHERE task_id = ?${lockClause}`,
        [taskId]
      );
      const currentStatus = existingStatusRow?.status || DEFAULT_STATUS;

      const oldStartKey = parseTaskDateKey(task.start_date);
      const oldEndKey = parseTaskDateKey(task.end_date);
      const oldStartLabel = task.start_date;
      const oldEndLabel = task.end_date;
      const datesUnchanged =
        oldStartKey === data.startKey &&
        oldEndKey === data.endKey &&
        task.duration === data.durationLabel;

      const todayIST = getTodayDateKeyIST();
      const nextStatus = computeRescheduledStatus({
        currentStatus,
        nextStartKey: data.startKey,
        todayIST,
      });
      const statusChanged = nextStatus !== currentStatus;

      if (datesUnchanged && !statusChanged) {
        return {
          ok: true,
          unchanged: true,
          statusChanged: false,
          previousStatus: currentStatus,
          newStatus: currentStatus,
        };
      }

      if (!datesUnchanged) {
        await tx.execute(
          'UPDATE tasks SET start_date = ?, end_date = ?, duration = ? WHERE id = ?',
          [data.startDateLabel, data.endDateLabel, data.durationLabel, taskId]
        );

        await tx.execute(
          `INSERT INTO activity_logs (
             task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
           )
           VALUES (?, ?, ?, ?, 'DATES_UPDATED', ?, ?, ?)`,
          [
            taskId,
            req.user.id,
            req.user.name,
            req.user.role,
            `${oldStartLabel} → ${oldEndLabel} (${task.duration})`,
            `${data.startDateLabel} → ${data.endDateLabel} (${data.durationLabel})`,
            timestamp,
          ]
        );
      }

      if (statusChanged) {
        const statusResult = existingStatusRow
          ? await tx.execute(
              `UPDATE task_statuses
               SET status = ?,
                   updated_by = NULL,
                   updated_by_name = ?,
                   updated_at = ?
               WHERE task_id = ? AND status = ?`,
              [nextStatus, SYSTEM_ACTOR.name, timestamp, taskId, currentStatus]
            )
          : await tx.execute(
              `INSERT INTO task_statuses (
                 task_id, status, updated_by, updated_by_name, updated_at
               )
               VALUES (?, ?, NULL, ?, ?)
               ON CONFLICT(task_id) DO NOTHING`,
              [taskId, nextStatus, SYSTEM_ACTOR.name, timestamp]
            );

        if (statusResult.changes !== 1) {
          const conflictErr = new Error(
            'Task status was changed concurrently. Please refresh and try again.'
          );
          conflictErr.httpStatus = 409;
          throw conflictErr;
        }

        await tx.execute(
          `INSERT INTO activity_logs (
             task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
           )
           VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`,
          [
            taskId,
            SYSTEM_ACTOR.name,
            SYSTEM_ACTOR.role,
            AUTO_STATUS_ACTION,
            currentStatus,
            nextStatus,
            timestamp,
          ]
        );
      }

      return {
        ok: true,
        unchanged: datesUnchanged,
        statusChanged,
        previousStatus: currentStatus,
        newStatus: nextStatus,
      };
    });

    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error });
    }

    const [updatedTask, { summary }] = await Promise.all([
      getFormattedTaskById(db, taskId),
      getTasksAndSummary(db),
    ]);

    return res.status(200).json({
      task: updatedTask,
      summary,
      unchanged: outcome.unchanged,
      statusChanged: outcome.statusChanged,
      previousStatus: outcome.previousStatus,
      newStatus: outcome.newStatus,
      autoUpdatedCount: outcome.statusChanged ? 1 : 0,
    });
  } catch (error) {
    if (error?.httpStatus === 409) {
      return res.status(409).json({ error: error.message });
    }
    return next(error);
  }
}

export async function updateTaskStatus(req, res, next) {
  try {
    const role = req.user?.role;
    if (role !== ROLES.STUDENT && role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: Mentors have read-only access and cannot update task statuses.',
      });
    }

    const validation = validateStatusBody(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const { id: taskId } = req.params;
    const { status: nextStatus } = validation;
    const db = await getDatabase();

    // Ensure eligible Pending tasks reflect their current IST state before evaluating transitions.
    await reconcilePendingTasks(db, { trigger: 'status_update_check' });

    const timestamp = new Date().toISOString();
    const isCompleted = nextStatus === 'Completed';

    const outcome = await db.transaction(async (tx) => {
      const task = await tx.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
      if (!task) {
        return {
          ok: false,
          status: 404,
          error: `Task '${taskId}' not found.`,
        };
      }

      const lockClause = tx.isPostgres ? ' FOR UPDATE' : '';
      const existingStatusRow = await tx.queryOne(
        `SELECT task_id, status FROM task_statuses WHERE task_id = ?${lockClause}`,
        [taskId]
      );
      const oldStatus = existingStatusRow?.status || DEFAULT_STATUS;

      const assigneeMap = await loadAssigneesByTaskId(tx, taskId);
      const currentAssignees = assigneeMap.get(taskId) || [];
      const assignedToStudent =
        role === ROLES.STUDENT
          ? isTaskAssignedToStudentRow(task, req.user, currentAssignees)
          : false;

      const transition = evaluateStatusTransition({
        currentStatus: oldStatus,
        nextStatus,
        userRole: role,
        isAssignedToStudent: assignedToStudent,
      });

      if (!transition.allowed) {
        return {
          ok: false,
          status: transition.status,
          error: transition.error,
        };
      }

      const updateResult = existingStatusRow
        ? await tx.execute(
            `UPDATE task_statuses
             SET status = ?,
                 updated_by = ?,
                 updated_by_name = ?,
                 updated_at = ?,
                 completed_by = ?,
                 completed_by_name = ?,
                 completed_at = ?
             WHERE task_id = ? AND status = ?`,
            [
              nextStatus,
              req.user.id,
              req.user.name,
              timestamp,
              isCompleted ? req.user.id : null,
              isCompleted ? req.user.name : null,
              isCompleted ? timestamp : null,
              taskId,
              oldStatus,
            ]
          )
        : await tx.execute(
            `INSERT INTO task_statuses (
               task_id, status, updated_by, updated_by_name, updated_at,
               completed_by, completed_by_name, completed_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(task_id) DO NOTHING`,
            [
              taskId,
              nextStatus,
              req.user.id,
              req.user.name,
              timestamp,
              isCompleted ? req.user.id : null,
              isCompleted ? req.user.name : null,
              isCompleted ? timestamp : null,
            ]
          );

      if (updateResult.changes !== 1) {
        return {
          ok: false,
          status: 409,
          error: 'Task status was changed by another request. Please refresh and try again.',
        };
      }

      await tx.execute(
        `INSERT INTO activity_logs (
           task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
         )
         VALUES (?, ?, ?, ?, 'STATUS_UPDATED', ?, ?, ?)`,
        [
          taskId,
          req.user.id,
          req.user.name,
          req.user.role,
          oldStatus,
          nextStatus,
          timestamp,
        ]
      );

      return { ok: true };
    });

    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error });
    }

    return res.status(200).json({
      task: await getFormattedTaskById(db, taskId),
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskOwner(req, res, next) {
  try {
    if (req.user?.role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: only Owners can reassign task owners.',
      });
    }

    const validation = validateOwnerBody(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const { id: taskId } = req.params;
    const {
      assignedMemberIds,
      expectedAssigneeIds,
      assignedOwner,
      studentId,
    } = validation;
    const db = await getDatabase();
    const timestamp = new Date().toISOString();

    const outcome = await db.transaction(async (tx) => {
      const lockClause = tx.isPostgres ? ' FOR UPDATE' : '';
      const task = await tx.queryOne(
        `SELECT * FROM tasks WHERE id = ?${lockClause}`,
        [taskId]
      );
      if (!task) {
        return {
          ok: false,
          status: 404,
          error: `Task '${taskId}' not found.`,
        };
      }

      const studentRows = await tx.queryAll(
        "SELECT id, name, phone, role FROM users WHERE role = 'student'"
      );
      const memberMatch = matchAllowedCanonicalMembers(studentRows, {
        assignedMemberIds,
        memberId: studentId,
        memberName: assignedOwner,
      });
      if (!memberMatch.ok) {
        return {
          ok: false,
          status: memberMatch.status,
          error: memberMatch.error,
        };
      }
      const targetMembers = memberMatch.members;

      const currentAssignees =
        (await loadAssigneesByTaskId(tx, taskId)).get(taskId) || [];
      const currentIds = currentAssignees.map((member) => member.id);

      // Optimistic concurrency guard when caller supplies expectedAssigneeIds
      if (Array.isArray(expectedAssigneeIds)) {
        const expectedSorted = [...new Set(expectedAssigneeIds)].sort().join('|');
        const currentSorted = [...new Set(currentIds)].sort().join('|');
        if (expectedSorted !== currentSorted) {
          return {
            ok: false,
            status: 409,
            error:
              'Task assignment was updated by another request. Please refresh and try again.',
          };
        }
      }

      const oldDisplay =
        currentAssignees.length > 0
          ? formatMembersDisplay(currentAssignees)
          : task.assigned_owner;
      const newDisplay = formatMembersDisplay(targetMembers);
      const primaryMemberName = targetMembers[0].name;

      // Replace normalized junction rows atomically (never store comma/plus lists in DB)
      await tx.execute('DELETE FROM task_assignees WHERE task_id = ?', [taskId]);
      for (const member of targetMembers) {
        await tx.execute(
          `INSERT INTO task_assignees (task_id, user_id, assigned_at)
           VALUES (?, ?, ?)
           ON CONFLICT(task_id, user_id) DO NOTHING`,
          [taskId, member.id, timestamp]
        );
      }

      // Keep legacy single-value column populated with primary member name only
      await tx.execute('UPDATE tasks SET assigned_owner = ? WHERE id = ?', [
        primaryMemberName,
        taskId,
      ]);

      await tx.execute(
        `INSERT INTO activity_logs (
           task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
         )
         VALUES (?, ?, ?, ?, 'OWNER_REASSIGNED', ?, ?, ?)`,
        [
          taskId,
          req.user.id,
          req.user.name,
          req.user.role,
          oldDisplay,
          newDisplay,
          timestamp,
        ]
      );

      return { ok: true };
    });

    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error });
    }

    const [{ summary }, updatedTask] = await Promise.all([
      getTasksAndSummary(db),
      getFormattedTaskById(db, taskId),
    ]);

    return res.status(200).json({
      task: updatedTask,
      summary,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskReview(req, res, next) {
  try {
    if (req.user?.role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: only Owners can update Owner Review Status.',
      });
    }

    const validation = validateReviewBody(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const { id: taskId } = req.params;
    const { reviewStatus: nextReviewStatus } = validation;
    const db = await getDatabase();

    const task = await db.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
    if (!task) {
      return res.status(404).json({ error: `Task '${taskId}' not found.` });
    }

    if (!(await isOwnerAssignedTaskRow(task, db))) {
      return res.status(403).json({
        error:
          'Permission denied: Owner Review Status applies only to Owner-assigned tasks.',
      });
    }

    const existingReview = await db.queryOne(
      'SELECT review_status FROM owner_reviews WHERE task_id = ?',
      [taskId]
    );
    const oldReviewStatus =
      existingReview?.review_status || DEFAULT_OWNER_REVIEW_STATUS;
    const timestamp = new Date().toISOString();

    await db.transaction(async (tx) => {
      await tx.execute(
        `INSERT INTO owner_reviews (
           task_id, review_status, reviewed_by, reviewed_by_name, reviewed_at
         )
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET
           review_status = excluded.review_status,
           reviewed_by = excluded.reviewed_by,
           reviewed_by_name = excluded.reviewed_by_name,
           reviewed_at = excluded.reviewed_at`,
        [taskId, nextReviewStatus, req.user.id, req.user.name, timestamp]
      );

      await tx.execute(
        `INSERT INTO activity_logs (
           task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
         )
         VALUES (?, ?, ?, ?, 'REVIEW_UPDATED', ?, ?, ?)`,
        [
          taskId,
          req.user.id,
          req.user.name,
          req.user.role,
          oldReviewStatus,
          nextReviewStatus,
          timestamp,
        ]
      );
    });

    return res.status(200).json({
      task: await getFormattedTaskById(db, taskId),
    });
  } catch (error) {
    return next(error);
  }
}

export async function deleteTask(req, res, next) {
  try {
    if (req.user?.role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: only Owners can delete tasks.',
      });
    }

    const { id: taskId } = req.params;
    const db = await getDatabase();
    const timestamp = new Date().toISOString();

    const outcome = await db.transaction(async (tx) => {
      const lockClause = tx.isPostgres ? ' FOR UPDATE' : '';
      const task = await tx.queryOne(
        `SELECT * FROM tasks WHERE id = ?${lockClause}`,
        [taskId]
      );
      if (!task) {
        return {
          ok: false,
          status: 404,
          error: `Task '${taskId}' not found.`,
        };
      }

      // Dependency safety: block deletion if another task explicitly depends on this task.
      const otherTasks = await tx.queryAll(
        'SELECT id, title, dependencies FROM tasks WHERE id != ? ORDER BY excel_row ASC',
        [taskId]
      );
      const dependentTaskIds = [];
      for (const other of otherTasks) {
        const parsed = parseDependencyTokens(other.dependencies);
        if (
          !parsed.isAll &&
          parsed.tokens.some(
            (token) => token.toLowerCase() === taskId.toLowerCase()
          )
        ) {
          dependentTaskIds.push(other.id);
        }
      }

      if (dependentTaskIds.length > 0) {
        return {
          ok: false,
          status: 409,
          error: `Cannot delete task '${taskId}' because other task(s) depend on it: ${dependentTaskIds.join(', ')}. Update or remove those dependencies first.`,
          dependentTaskIds,
        };
      }

      const [statusRow, assigneeMap] = await Promise.all([
        tx.queryOne('SELECT status FROM task_statuses WHERE task_id = ?', [
          taskId,
        ]),
        loadAssigneesByTaskId(tx, taskId),
      ]);
      const previousStatus = statusRow?.status || DEFAULT_STATUS;
      const assignees = assigneeMap.get(taskId) || [];
      const assignedDisplay =
        assignees.length > 0
          ? formatMembersDisplay(assignees)
          : task.assigned_owner;

      // Record persistent deletion tombstone so startup seeding never resurrects deleted tasks.
      await tx.execute(
        `INSERT INTO deleted_tasks (
           task_id, title, assigned_owner, previous_status, deleted_by, deleted_by_name, deleted_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET
           title = excluded.title,
           assigned_owner = excluded.assigned_owner,
           previous_status = excluded.previous_status,
           deleted_by = excluded.deleted_by,
           deleted_by_name = excluded.deleted_by_name,
           deleted_at = excluded.deleted_at`,
        [
          taskId,
          task.title,
          assignedDisplay,
          previousStatus,
          req.user.id,
          req.user.name,
          timestamp,
        ]
      );

      // Snapshot task_title on all existing logs for this task so history remains readable forever.
      await tx.execute(
        'UPDATE activity_logs SET task_title = COALESCE(task_title, ?) WHERE task_id = ?',
        [task.title, taskId]
      );

      // Record TASK_DELETED audit log entry (survives deletion of task row).
      const deletionSummary = `${task.title} · Assigned: ${assignedDisplay} · Status: ${previousStatus}`;
      await tx.execute(
        `INSERT INTO activity_logs (
           task_id, task_title, user_id, user_name, user_role, action, old_value, new_value, created_at
         )
         VALUES (?, ?, ?, ?, ?, 'TASK_DELETED', ?, 'Deleted', ?)`,
        [
          taskId,
          task.title,
          req.user.id,
          req.user.name,
          req.user.role,
          deletionSummary,
          timestamp,
        ]
      );

      // Remove task relationship rows explicitly inside the same transaction (never deletes users or activity_logs).
      await tx.execute('DELETE FROM task_assignees WHERE task_id = ?', [taskId]);
      await tx.execute('DELETE FROM owner_reviews WHERE task_id = ?', [taskId]);
      await tx.execute('DELETE FROM task_statuses WHERE task_id = ?', [taskId]);
      const delRes = await tx.execute('DELETE FROM tasks WHERE id = ?', [taskId]);

      if (delRes.changes !== 1) {
        throw new Error(`Expected to delete 1 task row, deleted ${delRes.changes}.`);
      }

      return {
        ok: true,
        deletedTaskId: taskId,
        deletedTitle: task.title,
        previousStatus,
        assignedOwner: assignedDisplay,
      };
    });

    if (!outcome.ok) {
      return res.status(outcome.status).json({
        error: outcome.error,
        ...(outcome.dependentTaskIds
          ? { dependentTaskIds: outcome.dependentTaskIds }
          : {}),
      });
    }

    const { summary } = await getTasksAndSummary(db);

    return res.status(200).json({
      deletedTaskId: outcome.deletedTaskId,
      deletedTitle: outcome.deletedTitle,
      previousStatus: outcome.previousStatus,
      assignedOwner: outcome.assignedOwner,
      summary,
    });
  } catch (error) {
    return next(error);
  }
}

export async function getActivityLogs(req, res, next) {
  try {
    const db = await getDatabase();
    const taskId =
      typeof req.query.taskId === 'string' ? req.query.taskId.trim() : '';
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 200)
        : 100;

    const baseQuery = `
      SELECT
        al.id,
        al.task_id,
        COALESCE(t.title, al.task_title, al.task_id) AS task_title,
        al.user_id,
        COALESCE(u.name, al.user_name, 'Deleted User') AS user_name,
        COALESCE(u.role, al.user_role, 'unknown') AS user_role,
        al.action,
        al.old_value,
        al.new_value,
        al.created_at
      FROM activity_logs al
      LEFT JOIN users u ON u.id = al.user_id
      LEFT JOIN tasks t ON t.id = al.task_id
    `;

    const rows = taskId
      ? await db.queryAll(
          `${baseQuery} WHERE al.task_id = ? ORDER BY al.id DESC LIMIT ?`,
          [taskId, limit]
        )
      : await db.queryAll(`${baseQuery} ORDER BY al.id DESC LIMIT ?`, [limit]);

    return res.status(200).json({
      logs: rows,
    });
  } catch (error) {
    return next(error);
  }
}
