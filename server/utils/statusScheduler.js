import {
  DEFAULT_STATUS,
  getTodayDateKeyIST,
  isTaskOverdue,
  parseTaskDateKey,
} from '../../src/data/tasks.js';

export const SYSTEM_ACTOR = Object.freeze({
  id: null,
  name: 'System (Auto-Scheduler)',
  role: 'system',
});

export const AUTO_STATUS_ACTION = 'STATUS_AUTO_UPDATED';

/**
 * Determine the system-controlled workflow status from a task's Start Date
 * evaluated against today's date in Asia/Kolkata (IST).
 * Rules:
 * - Pending + startDate <= todayIST -> In Progress.
 * - Pending + startDate > todayIST -> Pending.
 * - In Progress + startDate > todayIST -> Pending.
 * - In Progress + startDate <= todayIST -> In Progress.
 * - Review, Completed, and unusual legacy statuses -> strictly preserved.
 */
export function computeRescheduledStatus({
  currentStatus,
  nextStartKey,
  todayIST = getTodayDateKeyIST(),
}) {
  if (!nextStartKey) return currentStatus;

  if (currentStatus === 'Pending') {
    return nextStartKey <= todayIST ? 'In Progress' : 'Pending';
  }

  if (currentStatus === 'In Progress') {
    return nextStartKey > todayIST ? 'Pending' : 'In Progress';
  }

  // Review, Completed, and any unusual legacy statuses are strictly preserved.
  return currentStatus;
}

/**
 * Find any tasks holding unusual status values outside the standard workflow
 * so they can be preserved and reported without silent modification.
 */
export async function getUnusualTaskStatuses(db) {
  return db.queryAll(
    `SELECT ts.task_id, ts.status
     FROM task_statuses ts
     WHERE ts.status NOT IN ('Pending', 'In Progress', 'Review', 'Completed')
     ORDER BY ts.task_id ASC`
  );
}

/**
 * Compute authoritative summary counts from task rows using Asia/Kolkata dates.
 * Overdue is independent of workflow status counts (Completed tasks are never Overdue).
 */
export function computeDashboardSummary(tasks, referenceDate = new Date()) {
  let pending = 0;
  let inProgress = 0;
  let review = 0;
  let completed = 0;
  let overdue = 0;

  for (const task of tasks) {
    const status = task.status || DEFAULT_STATUS;
    if (status === 'Pending') {
      pending += 1;
    } else if (status === 'In Progress') {
      inProgress += 1;
    } else if (status === 'Review') {
      review += 1;
    } else if (status === 'Completed') {
      completed += 1;
    }

    if (isTaskOverdue(task, status, referenceDate)) {
      overdue += 1;
    }
  }

  const total = tasks.length;
  const completionPct = total > 0 ? Math.round((completed / total) * 100) : 0;

  return {
    total,
    pending,
    inProgress,
    review,
    completed,
    overdue,
    completionPct,
    todayIST: getTodayDateKeyIST(referenceDate),
  };
}

/**
 * Automatically and idempotently reconcile 'Pending' and 'In Progress' tasks
 * against today's Asia/Kolkata (IST) calendar date:
 * - Pending + start_date <= todayIST -> In Progress.
 * - In Progress + start_date > todayIST -> Pending.
 *
 * Guarantees:
 * - Never modifies 'Review', 'Completed', or unusual legacy statuses.
 * - Handles missed cron runs and repairs inconsistent future-dated In Progress rows.
 * - Records each automatic transition in activity_logs with system actor.
 * - Idempotent across repeated or concurrent executions (no duplicate logs).
 */
export async function reconcilePendingTasks(
  db,
  { referenceDate = new Date(), trigger = 'auto' } = {}
) {
  const todayIST = getTodayDateKeyIST(referenceDate);
  const timestamp = (
    referenceDate instanceof Date ? referenceDate : new Date(referenceDate)
  ).toISOString();

  // Lightweight read-only pre-check avoids opening a write transaction on every poll
  // when no tasks require bidirectional status reconciliation.
  const preCandidates = await db.queryAll(
    `SELECT t.id, t.start_date, COALESCE(ts.status, 'Pending') AS status
     FROM tasks t
     LEFT JOIN task_statuses ts ON ts.task_id = t.id
     WHERE COALESCE(ts.status, 'Pending') IN ('Pending', 'In Progress')
     ORDER BY t.excel_row ASC`
  );
  const hasEligible = preCandidates.some((row) => {
    const startKey = parseTaskDateKey(row.start_date);
    if (!startKey) return false;
    const nextStatus = computeRescheduledStatus({
      currentStatus: row.status,
      nextStartKey: startKey,
      todayIST,
    });
    return nextStatus !== row.status;
  });

  if (!hasEligible) {
    return {
      todayIST,
      trigger,
      evaluatedCount: preCandidates.length,
      updatedCount: 0,
      updatedTaskIds: [],
      activatedTaskIds: [],
      revertedToPendingTaskIds: [],
    };
  }

  return db.transaction(async (tx) => {
    const candidates = await tx.queryAll(
      `SELECT t.id, t.start_date, ts.task_id AS status_task_id, COALESCE(ts.status, 'Pending') AS status
       FROM tasks t
       LEFT JOIN task_statuses ts ON ts.task_id = t.id
       WHERE COALESCE(ts.status, 'Pending') IN ('Pending', 'In Progress')
       ORDER BY t.excel_row ASC`
    );

    const eligible = [];
    for (const row of candidates) {
      const startKey = parseTaskDateKey(row.start_date);
      if (!startKey) continue;
      const nextStatus = computeRescheduledStatus({
        currentStatus: row.status,
        nextStartKey: startKey,
        todayIST,
      });
      if (nextStatus !== row.status) {
        eligible.push({
          ...row,
          nextStatus,
        });
      }
    }

    const updatedTaskIds = [];
    const activatedTaskIds = [];
    const revertedToPendingTaskIds = [];

    for (const task of eligible) {
      let changed = 0;

      if (task.status_task_id) {
        const res = await tx.execute(
          `UPDATE task_statuses
           SET status = ?,
               updated_by = NULL,
               updated_by_name = ?,
               updated_at = ?
           WHERE task_id = ? AND status = ?`,
          [task.nextStatus, SYSTEM_ACTOR.name, timestamp, task.id, task.status]
        );
        changed = res.changes;
      } else {
        const res = await tx.execute(
          `INSERT INTO task_statuses (
             task_id, status, updated_by, updated_by_name, updated_at
           )
           VALUES (?, ?, NULL, ?, ?)
           ON CONFLICT(task_id) DO NOTHING`,
          [task.id, task.nextStatus, SYSTEM_ACTOR.name, timestamp]
        );
        changed = res.changes;
      }

      if (changed === 1) {
        const latestAutoLog = await tx.queryOne(
          `SELECT old_value, new_value FROM activity_logs
           WHERE task_id = ?
             AND action = ?
             AND user_role = 'system'
           ORDER BY id DESC
           LIMIT 1`,
          [task.id, AUTO_STATUS_ACTION]
        );

        const isDuplicateAutoTransition =
          latestAutoLog &&
          latestAutoLog.old_value === task.status &&
          latestAutoLog.new_value === task.nextStatus;

        if (!isDuplicateAutoTransition) {
          await tx.execute(
            `INSERT INTO activity_logs (
               task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
             )
             VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`,
            [
              task.id,
              SYSTEM_ACTOR.name,
              SYSTEM_ACTOR.role,
              AUTO_STATUS_ACTION,
              task.status,
              task.nextStatus,
              timestamp,
            ]
          );
        }

        updatedTaskIds.push(task.id);
        if (task.nextStatus === 'In Progress') {
          activatedTaskIds.push(task.id);
        } else if (task.nextStatus === 'Pending') {
          revertedToPendingTaskIds.push(task.id);
        }
      }
    }

    return {
      todayIST,
      trigger,
      evaluatedCount: candidates.length,
      updatedCount: updatedTaskIds.length,
      updatedTaskIds,
      activatedTaskIds,
      revertedToPendingTaskIds,
    };
  });
}
