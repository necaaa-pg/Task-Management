import {
  OWNER_REVIEW_STATUSES,
  TASK_STATUSES,
  calculateInclusiveDuration,
  formatTaskDateLabel,
  parseDependencyTokens,
  parseTaskDateKey,
} from '../../src/data/tasks.js';
import { ROLES, normalizeRole } from './permissions.js';

const PHONE_REGEX = /^\d{10}$/;
const TASK_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

export function validateRegisterBody(body) {
  const name =
    typeof (body?.name ?? body?.fullName) === 'string'
      ? (body.name ?? body.fullName).trim()
      : '';
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const password = typeof body?.password === 'string' ? body.password.trim() : '';
  const requestedRole = body?.role;

  if (!name || name.length < 2) {
    return {
      valid: false,
      status: 400,
      error: 'Full name must be at least 2 characters.',
    };
  }

  if (!PHONE_REGEX.test(phone)) {
    return {
      valid: false,
      status: 400,
      error: 'Phone number must be exactly 10 digits.',
    };
  }

  if (!password || password.length < 4) {
    return {
      valid: false,
      status: 400,
      error: 'Password must be at least 4 characters.',
    };
  }

  let assignedRole = ROLES.STUDENT;
  if (requestedRole !== undefined && requestedRole !== null && requestedRole !== '') {
    const normalized = normalizeRole(requestedRole);
    if (!normalized) {
      return {
        valid: false,
        status: 400,
        error: 'Role must be one of: student, owner, or mentor.',
      };
    }
    assignedRole = normalized;
  }

  return {
    valid: true,
    data: {
      name,
      phone,
      password,
      role: assignedRole,
    },
  };
}

export function validateLoginBody(body) {
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const password = typeof body?.password === 'string' ? body.password.trim() : '';
  const hasRole =
    body?.role !== undefined && body?.role !== null && body?.role !== '';
  const role = hasRole ? normalizeRole(body.role) : null;

  if (!PHONE_REGEX.test(phone)) {
    return {
      valid: false,
      status: 400,
      error: 'Phone number must be exactly 10 digits.',
    };
  }

  if (!password) {
    return {
      valid: false,
      status: 400,
      error: 'Password is required.',
    };
  }

  if (hasRole && !role) {
    return {
      valid: false,
      status: 400,
      error: 'Role must be one of: student, owner, or mentor.',
    };
  }

  return {
    valid: true,
    data: {
      phone,
      password,
      role,
    },
  };
}

export function validateStatusBody(body) {
  const status = typeof body?.status === 'string' ? body.status.trim() : '';
  if (!TASK_STATUSES.includes(status)) {
    return {
      valid: false,
      status: 400,
      error: `Status must be one of: ${TASK_STATUSES.join(', ')}.`,
    };
  }
  return { valid: true, status };
}

export function validateAssignedMemberIdsArray(rawArray) {
  if (!Array.isArray(rawArray)) {
    return {
      valid: false,
      status: 400,
      error: 'assignedMemberIds must be an array of canonical member IDs.',
    };
  }
  if (rawArray.length === 0) {
    return {
      valid: false,
      status: 400,
      error: 'At least one assigned member is required.',
    };
  }
  if (rawArray.length > 4) {
    return {
      valid: false,
      status: 400,
      error: 'A task can be assigned to at most 4 members.',
    };
  }
  const normalized = [];
  const seen = new Set();
  for (const item of rawArray) {
    if (typeof item !== 'string' || !item.trim()) {
      return {
        valid: false,
        status: 400,
        error: 'Each assigned member ID must be a non-empty string.',
      };
    }
    const id = item.trim();
    if (seen.has(id)) {
      return {
        valid: false,
        status: 400,
        error: 'Duplicate member IDs are not allowed in the same task assignment.',
      };
    }
    seen.add(id);
    normalized.push(id);
  }
  return { valid: true, ids: normalized };
}

export function validateOwnerBody(body) {
  const hasIdsArray = body?.assignedMemberIds !== undefined;
  let assignedMemberIds = null;
  if (hasIdsArray) {
    const arrayCheck = validateAssignedMemberIdsArray(body.assignedMemberIds);
    if (!arrayCheck.valid) return arrayCheck;
    assignedMemberIds = arrayCheck.ids;
  }

  let expectedAssigneeIds = null;
  if (body?.expectedAssigneeIds !== undefined) {
    if (!Array.isArray(body.expectedAssigneeIds)) {
      return {
        valid: false,
        status: 400,
        error: 'expectedAssigneeIds must be an array.',
      };
    }
    expectedAssigneeIds = body.expectedAssigneeIds
      .filter((id) => typeof id === 'string' && id.trim())
      .map((id) => id.trim());
  }

  const assignedOwner =
    typeof (body?.assignedOwner ?? body?.assigned_owner ?? body?.owner) === 'string'
      ? (body.assignedOwner ?? body.assigned_owner ?? body.owner).trim()
      : '';
  const studentId =
    typeof (body?.studentId ?? body?.assignedOwnerId ?? body?.userId ?? body?.ownerUserId) === 'string'
      ? (body.studentId ?? body.assignedOwnerId ?? body.userId ?? body.ownerUserId).trim()
      : '';

  if (!assignedMemberIds && !assignedOwner && !studentId) {
    return {
      valid: false,
      status: 400,
      error: 'Provide assignedMemberIds (1 to 4 allowed members).',
    };
  }

  return {
    valid: true,
    assignedMemberIds,
    expectedAssigneeIds,
    assignedOwner,
    studentId,
  };
}

export function validateReviewBody(body) {
  const reviewStatus =
    typeof (body?.reviewStatus ?? body?.review_status) === 'string'
      ? (body.reviewStatus ?? body.review_status).trim()
      : '';

  if (!OWNER_REVIEW_STATUSES.includes(reviewStatus)) {
    return {
      valid: false,
      status: 400,
      error: `Review status must be one of: ${OWNER_REVIEW_STATUSES.join(', ')}.`,
    };
  }

  return { valid: true, reviewStatus };
}

/**
 * Validate Owner request to modify an existing task's start and end dates.
 * Only startDate and endDate are accepted; other fields are ignored.
 */
export function validateUpdateDatesBody(body) {
  const rawStart =
    typeof (body?.startDate ?? body?.start_date) === 'string'
      ? (body.startDate ?? body.start_date).trim()
      : '';
  const rawEnd =
    typeof (body?.endDate ?? body?.end_date) === 'string'
      ? (body.endDate ?? body.end_date).trim()
      : '';

  const startKey = parseTaskDateKey(rawStart);
  const endKey = parseTaskDateKey(rawEnd);

  if (!startKey) {
    return {
      valid: false,
      status: 400,
      error: 'Start Date must be a valid date (YYYY-MM-DD).',
    };
  }

  if (!endKey) {
    return {
      valid: false,
      status: 400,
      error: 'End Date must be a valid date (YYYY-MM-DD).',
    };
  }

  if (endKey < startKey) {
    return {
      valid: false,
      status: 400,
      error: 'End Date cannot be earlier than Start Date.',
    };
  }

  const duration = calculateInclusiveDuration(startKey, endKey);
  if (!duration) {
    return {
      valid: false,
      status: 400,
      error: 'Unable to calculate duration from the provided dates.',
    };
  }

  return {
    valid: true,
    data: {
      startKey,
      endKey,
      startDateLabel: formatTaskDateLabel(startKey),
      endDateLabel: formatTaskDateLabel(endKey),
      durationDays: duration.days,
      durationLabel: duration.label,
    },
  };
}

/**
 * Validate Owner request to create a new task.
 * Tasks always start in 'Pending' (or fail with 400 if caller tries to force Review/Completed).
 */
export function validateCreateTaskBody(body) {
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const hasIdsArray = body?.assignedMemberIds !== undefined;
  let assignedMemberIds = null;
  if (hasIdsArray) {
    const arrayCheck = validateAssignedMemberIdsArray(body.assignedMemberIds);
    if (!arrayCheck.valid) return arrayCheck;
    assignedMemberIds = arrayCheck.ids;
  }

  const assignedOwner =
    typeof (body?.assignedOwner ?? body?.assigned_owner ?? body?.owner) === 'string'
      ? (body.assignedOwner ?? body.assigned_owner ?? body.owner).trim()
      : '';
  const assignedOwnerId =
    typeof (body?.assignedOwnerId ?? body?.studentId ?? body?.ownerUserId) === 'string'
      ? (body.assignedOwnerId ?? body.studentId ?? body.ownerUserId).trim()
      : '';
  const batch = typeof body?.batch === 'string' ? body.batch.trim() : '';
  const stage =
    typeof (body?.stage ?? body?.phase) === 'string'
      ? (body.stage ?? body.phase).trim()
      : '';
  const rawDependencies =
    typeof body?.dependencies === 'string' ? body.dependencies.trim() : '';
  const rawMilestone =
    typeof body?.milestone === 'string' ? body.milestone.trim() : '';
  const requestedStatus =
    body?.status !== undefined && body?.status !== null && body?.status !== ''
      ? String(body.status).trim()
      : null;

  if (requestedStatus !== null && requestedStatus !== 'Pending') {
    return {
      valid: false,
      status: 400,
      error:
        'New tasks must start with Pending status. Direct creation in In Progress, Review, or Completed status is not allowed.',
    };
  }

  if (!id || !TASK_ID_REGEX.test(id)) {
    return {
      valid: false,
      status: 400,
      error:
        'Task ID is required and must be 1–32 characters using only letters, numbers, hyphens, or underscores.',
    };
  }

  if (!title || title.length < 2 || title.length > 160) {
    return {
      valid: false,
      status: 400,
      error: 'Task Name is required and must be between 2 and 160 characters.',
    };
  }

  if (!assignedMemberIds && !assignedOwner && !assignedOwnerId) {
    return {
      valid: false,
      status: 400,
      error: 'At least one assigned member is required.',
    };
  }

  if (!batch || batch.length > 40) {
    return {
      valid: false,
      status: 400,
      error: 'Batch is required and must be 40 characters or fewer.',
    };
  }

  if (!stage || stage.length > 80) {
    return {
      valid: false,
      status: 400,
      error: 'Phase / Stage is required and must be 80 characters or fewer.',
    };
  }

  if (rawMilestone.length > 32) {
    return {
      valid: false,
      status: 400,
      error: 'Milestone tag must be 32 characters or fewer.',
    };
  }

  const dateValidation = validateUpdateDatesBody(body);
  if (!dateValidation.valid) {
    return dateValidation;
  }

  const parsedDeps = parseDependencyTokens(rawDependencies);
  const normalizedDeps = parsedDeps.isAll
    ? 'all'
    : parsedDeps.tokens.length > 0
      ? parsedDeps.tokens.join(', ')
      : '—';

  return {
    valid: true,
    data: {
      id,
      title,
      assignedMemberIds,
      assignedOwner,
      assignedOwnerId,
      batch,
      stage,
      dependencies: normalizedDeps,
      dependencyTokens: parsedDeps.tokens,
      isAllDependencies: parsedDeps.isAll,
      milestone: rawMilestone || null,
      ...dateValidation.data,
    },
  };
}
