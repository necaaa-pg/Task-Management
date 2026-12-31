import {
  getAssignedMemberTokens,
} from '../../src/data/tasks.js';
import {
  ALLOWED_ASSIGNABLE_MEMBERS,
  ROLES,
  getUserPermissions,
  normalizeRole,
} from '../../src/data/users.js';

export { ALLOWED_ASSIGNABLE_MEMBERS, ROLES, getUserPermissions, normalizeRole };

/**
 * Resolve the exact 4 canonical team member accounts from registered student rows.
 * - Strictly allows only Akilanethran, Brightton, Vigneshwara, and Nickson.
 * - Resolves duplicates deterministically using each member's canonical phone number.
 * - Never returns extra registered students, Owners, Mentors, or duplicate rows.
 */
export function resolveCanonicalAssignableMembers(studentRows = []) {
  const resolved = [];
  const ambiguous = [];

  for (const allowed of ALLOWED_ASSIGNABLE_MEMBERS) {
    const exactNameMatches = studentRows.filter(
      (row) =>
        row &&
        normalizeRole(row.role) === ROLES.STUDENT &&
        typeof row.name === 'string' &&
        row.name.trim().toLowerCase() === allowed.name.toLowerCase()
    );

    if (exactNameMatches.length === 0) {
      continue;
    }

    // 1. Canonical phone match (unambiguous real account)
    const phoneMatch = exactNameMatches.find(
      (row) => typeof row.phone === 'string' && row.phone.trim() === allowed.phone
    );
    if (phoneMatch) {
      resolved.push({
        id: phoneMatch.id,
        name: allowed.name,
        role: ROLES.STUDENT,
      });
      continue;
    }

    // 2. Single row matching name (e.g., clean fixture DB without duplicates)
    if (exactNameMatches.length === 1) {
      resolved.push({
        id: exactNameMatches[0].id,
        name: allowed.name,
        role: ROLES.STUDENT,
      });
      continue;
    }

    // 3. Multiple matches and none matched canonical phone -> record ambiguity explicitly
    ambiguous.push({
      name: allowed.name,
      candidateIds: exactNameMatches.map((r) => r.id),
    });
  }

  return { members: resolved, ambiguous };
}

/**
 * Strip password_hash or password fields before sending any user object in API responses.
 */
export function sanitizeDbUser(userRow) {
  if (!userRow) return null;
  const { password_hash: _hash, password: _password, ...safeUser } = userRow;
  return safeUser;
}

/**
 * Determine whether a task row is currently assigned to the given Student.
 * When normalized task_assignees rows are provided (non-empty), authorization
 * strictly checks exact canonical user_id membership.
 */
export function isTaskAssignedToStudentRow(taskRow, studentUser, assignees = null) {
  if (!taskRow || !studentUser) return false;

  if (Array.isArray(assignees) && assignees.length > 0) {
    return assignees.some((member) => member.id === studentUser.id);
  }

  if (!studentUser.name) return false;
  const effectiveOwner = (taskRow.assigned_owner || '').trim();
  if (!effectiveOwner) return false;

  const studentName = studentUser.name.trim().toLowerCase();
  const tokens = getAssignedMemberTokens(effectiveOwner).map((t) =>
    t.toLowerCase()
  );
  return tokens.includes(studentName);
}

/**
 * Determine whether a task row is currently assigned to an Owner account.
 */
export async function isOwnerAssignedTaskRow(taskRow, db, ownerNamesSet = null) {
  if (!taskRow) return false;
  const effectiveOwner = (taskRow.assigned_owner || '').trim();
  if (!effectiveOwner) return false;

  const lowerOwner = effectiveOwner.toLowerCase();
  if (lowerOwner === 'owner') {
    return true;
  }

  if (ownerNamesSet) {
    return ownerNamesSet.has(lowerOwner);
  }

  const ownerMatch = await db.queryOne(
    "SELECT id FROM users WHERE role = 'owner' AND LOWER(TRIM(name)) = LOWER(?)",
    [effectiveOwner]
  );

  return Boolean(ownerMatch);
}

/**
 * Enforce strict role-based workflow status transition rules on the server:
 * - Pending -> In Progress: automatic only (no manual role allowed).
 * - In Progress -> Review: Student only, on tasks assigned to that Student.
 * - Review -> Completed: Owner only, for ANY task currently in Review (student- or owner-assigned).
 * - Completed: terminal state; no ordinary user can revert or modify it.
 * - Mentor: strictly read-only.
 */
export function evaluateStatusTransition({
  currentStatus,
  nextStatus,
  userRole,
  isAssignedToStudent = false,
}) {
  if (userRole === ROLES.MENTOR) {
    return {
      allowed: false,
      status: 403,
      error: 'Permission denied: Mentors have read-only access and cannot update task statuses.',
    };
  }

  if (currentStatus === 'Completed') {
    return {
      allowed: false,
      status: 403,
      error: 'Permission denied: Completed tasks are final and cannot be changed.',
    };
  }

  if (userRole === ROLES.STUDENT) {
    if (!isAssignedToStudent) {
      return {
        allowed: false,
        status: 403,
        error: 'Permission denied: Students can update status only on tasks assigned to them.',
      };
    }
    if (nextStatus === 'Completed') {
      return {
        allowed: false,
        status: 403,
        error: 'Permission denied: Students cannot mark tasks as Completed.',
      };
    }
    if (currentStatus === 'Review') {
      return {
        allowed: false,
        status: 403,
        error: 'Permission denied: tasks in Review must remain in Review until the Owner takes action.',
      };
    }
    if (nextStatus !== 'Review') {
      return {
        allowed: false,
        status: 403,
        error: 'Permission denied: Students can only transition eligible tasks from In Progress to Review.',
      };
    }
    if (currentStatus !== 'In Progress') {
      return {
        allowed: false,
        status: 403,
        error: 'Permission denied: only In Progress tasks can be moved to Review (Pending → In Progress is automatic).',
      };
    }
    return { allowed: true, status: 200, error: null };
  }

  if (userRole === ROLES.OWNER) {
    if (nextStatus !== 'Completed') {
      return {
        allowed: false,
        status: 403,
        error: 'Permission denied: Owners cannot change task statuses to Pending, In Progress, or Review.',
      };
    }
    if (currentStatus !== 'Review') {
      return {
        allowed: false,
        status: 403,
        error: 'Permission denied: only tasks in Review can be marked as Completed.',
      };
    }
    return { allowed: true, status: 200, error: null };
  }

  return {
    allowed: false,
    status: 403,
    error: 'Permission denied: unrecognized user role.',
  };
}
