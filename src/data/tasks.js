export const TASK_STATUSES = Object.freeze([
  'Pending',
  'In Progress',
  'Review',
  'Completed',
]);

export const DEFAULT_STATUS = 'Pending';

export const LEGACY_STATUS_MAP = Object.freeze({
  'Not Started': 'Pending',
});

export const IST_TIMEZONE = 'Asia/Kolkata';

export const OWNER_REVIEW_STATUSES = Object.freeze([
  'Not Yet Reviewed',
  'Reviewed',
]);

export const DEFAULT_OWNER_REVIEW_STATUS = 'Not Yet Reviewed';

export const TASK_SOURCE_METADATA = Object.freeze({
  fileName: 'task_waterfall_10day.xlsx',
  sheetName: '10-Day Waterfall',
  scheduleYear: 2026,
  totalTaskRows: 26,
  noteRows: [
    'Row 28: Batches: B1 = Akilanethran + Vigneshwara (Backend & Access) · B2 = Nickson + Brightton (Product, Data & Public)',
    'Row 29: Source: docs/multi_event_plan_v1.2.md §7 gantt — Dec 18 start, live Dec 28',
  ],
});

/**
 * Exact tasks imported from task_waterfall_10day.xlsx ("10-Day Waterfall", rows 2-27).
 * Original task metadata is immutable and kept separate from editable status state.
 */
export const EXCEL_TASKS = [
  {
    excelRow: 2,
    day: 1,
    id: 'F1',
    title: 'Schema + MySQL foundation',
    batch: 'B2',
    owner: 'Brightton',
    startDate: 'Fri 18 Dec',
    endDate: 'Sat 19 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Phase 1 — Foundation',
    dependencies: '—',
    milestone: null,
  },
  {
    excelRow: 3,
    day: 1,
    id: 'F5',
    title: 'Exceptions & logging',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Fri 18 Dec',
    endDate: 'Fri 18 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Phase 1 — Foundation',
    dependencies: '—',
    milestone: null,
  },
  {
    excelRow: 4,
    day: 1,
    id: 'P0',
    title: 'Public-page UI kit',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Fri 18 Dec',
    endDate: 'Sat 19 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Phase 1 — Foundation',
    dependencies: '—',
    milestone: null,
  },
  {
    excelRow: 5,
    day: 2,
    id: 'F6',
    title: 'Test harness',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Sat 19 Dec',
    endDate: 'Sun 20 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Phase 1 — Foundation',
    dependencies: 'F5',
    milestone: null,
  },
  {
    excelRow: 6,
    day: 3,
    id: 'B3',
    title: 'Calendar + event pages + ICS',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Sun 20 Dec',
    endDate: 'Mon 21 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 2 — First wave',
    dependencies: 'P0',
    milestone: null,
  },
  {
    excelRow: 7,
    day: 3,
    id: 'F2',
    title: 'Check-in engine port',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Sun 20 Dec',
    endDate: 'Mon 21 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Phase 1 — Foundation',
    dependencies: 'F1',
    milestone: null,
  },
  {
    excelRow: 8,
    day: 3,
    id: 'F4',
    title: 'SQLite→MySQL data migration',
    batch: 'B2',
    owner: 'Brightton',
    startDate: 'Sun 20 Dec',
    endDate: 'Sun 20 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Phase 1 — Foundation',
    dependencies: 'F1',
    milestone: null,
  },
  {
    excelRow: 9,
    day: 4,
    id: 'A1',
    title: 'Chapters CRUD',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Mon 21 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 2 — First wave',
    dependencies: 'F6',
    milestone: null,
  },
  {
    excelRow: 10,
    day: 4,
    id: 'A6',
    title: 'Member directory + merge',
    batch: 'B2',
    owner: 'Brightton',
    startDate: 'Mon 21 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 2 — First wave',
    dependencies: 'F4',
    milestone: null,
  },
  {
    excelRow: 11,
    day: 5,
    id: 'A3',
    title: 'Chapter-scoped navigation',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Tue 22 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B3',
    milestone: null,
  },
  {
    excelRow: 12,
    day: 5,
    id: 'F3',
    title: 'Access core / RBAC',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Tue 22 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Phase 1 — Foundation',
    dependencies: 'F2',
    milestone: null,
  },
  {
    excelRow: 13,
    day: 5,
    id: 'GATE',
    title: 'Phase-1 gate — owner review',
    batch: '—',
    owner: 'Owner',
    startDate: 'Tue 22 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: null,
    durationLabel: '—',
    stage: 'Milestone',
    dependencies: 'F3',
    milestone: 'GATE',
  },
  {
    excelRow: 14,
    day: 6,
    id: 'A2',
    title: 'Users, scopes & password reset',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Wed 23 Dec',
    endDate: 'Thu 24 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 2 — First wave',
    dependencies: 'F3',
    milestone: null,
  },
  {
    excelRow: 15,
    day: 6,
    id: 'A4',
    title: 'Global views',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Wed 23 Dec',
    endDate: 'Wed 23 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A3',
    milestone: null,
  },
  {
    excelRow: 16,
    day: 6,
    id: 'B1',
    title: 'Events CRUD + presets + clone',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Wed 23 Dec',
    endDate: 'Thu 24 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A1',
    milestone: null,
  },
  {
    excelRow: 17,
    day: 6,
    id: 'B10',
    title: 'Report card / analytics',
    batch: 'B2',
    owner: 'Brightton',
    startDate: 'Wed 23 Dec',
    endDate: 'Thu 24 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A6',
    milestone: null,
  },
  {
    excelRow: 18,
    day: 7,
    id: 'B8',
    title: 'Mobile pass',
    batch: 'B2',
    owner: 'Nickson (+Vig)',
    startDate: 'Thu 24 Dec',
    endDate: 'Fri 25 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A4',
    milestone: null,
  },
  {
    excelRow: 19,
    day: 7,
    id: 'REV',
    title: 'Wave-1 review — owner',
    batch: '—',
    owner: 'Owner',
    startDate: 'Thu 24 Dec',
    endDate: 'Thu 24 Dec',
    durationDays: null,
    durationLabel: '—',
    stage: 'Milestone',
    dependencies: 'A2',
    milestone: 'REV',
  },
  {
    excelRow: 20,
    day: 8,
    id: 'A5',
    title: 'Tests: access',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Fri 25 Dec',
    endDate: 'Fri 25 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A2',
    milestone: null,
  },
  {
    excelRow: 21,
    day: 8,
    id: 'B2',
    title: 'Choices management',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Fri 25 Dec',
    endDate: 'Fri 25 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B1',
    milestone: null,
  },
  {
    excelRow: 22,
    day: 9,
    id: 'B4',
    title: 'Registration + spot reg + feedback',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Sat 26 Dec',
    endDate: 'Sun 27 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A5',
    milestone: null,
  },
  {
    excelRow: 23,
    day: 9,
    id: 'B6',
    title: 'QR codes',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Sat 26 Dec',
    endDate: 'Sat 26 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B2',
    milestone: null,
  },
  {
    excelRow: 24,
    day: 9,
    id: 'B9',
    title: 'Roster / print',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Sat 26 Dec',
    endDate: 'Sat 26 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B8',
    milestone: null,
  },
  {
    excelRow: 25,
    day: 10,
    id: 'B7',
    title: 'Tests: events flows',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Sun 27 Dec',
    endDate: 'Mon 28 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B6',
    milestone: null,
  },
  {
    excelRow: 26,
    day: 11,
    id: 'B5',
    title: 'Scoped admin + sync + undo + wa.me',
    batch: 'B1+B2',
    owner: 'Akilanethran + Brightton',
    startDate: 'Mon 28 Dec',
    endDate: 'Mon 28 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B4',
    milestone: null,
  },
  {
    excelRow: 27,
    day: 11,
    id: 'LIVE',
    title: 'Go-live — merge + deploy',
    batch: '—',
    owner: 'Owner',
    startDate: 'Mon 28 Dec',
    endDate: 'Mon 28 Dec',
    durationDays: null,
    durationLabel: '—',
    stage: 'Go-live',
    dependencies: 'all',
    milestone: 'LIVE',
  },
];

const MONTHS = Object.freeze({
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
});

const MONTH_SHORT_NAMES = Object.freeze([
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]);

const WEEKDAY_SHORT_NAMES = Object.freeze([
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
]);

function padTwo(num) {
  return String(num).padStart(2, '0');
}

/**
 * Validate a strict calendar date key ("YYYY-MM-DD") and reject impossible dates
 * such as "2026-02-31".
 */
export function isValidDateKey(dateKey) {
  if (typeof dateKey !== 'string') return false;
  const match = dateKey.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Convert a task date label (legacy "Fri 18 Dec", "18 Dec 2026", or ISO "2026-12-18")
 * into a canonical calendar date key ("YYYY-MM-DD"), or null if invalid.
 */
export function parseTaskDateKey(dateLabel) {
  if (!dateLabel || typeof dateLabel !== 'string') return null;
  const trimmed = dateLabel.trim();

  // ISO date-only or ISO timestamp prefix
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  if (isoMatch) {
    const key = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    return isValidDateKey(key) ? key : null;
  }

  // Excel label such as "Fri 18 Dec" or "18 Dec 2026"
  const labelMatch = trimmed.match(
    /^(?:[A-Za-z]+\s+)?(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?$/
  );
  if (!labelMatch) return null;

  const dayOfMonth = Number(labelMatch[1]);
  const monthIndex = MONTHS[labelMatch[2].slice(0, 3).toLowerCase()];
  const year = labelMatch[3] ? Number(labelMatch[3]) : TASK_SOURCE_METADATA.scheduleYear;
  if (
    monthIndex === undefined ||
    Number.isNaN(dayOfMonth) ||
    dayOfMonth < 1 ||
    dayOfMonth > 31 ||
    Number.isNaN(year)
  ) {
    return null;
  }

  const key = `${year}-${padTwo(monthIndex + 1)}-${padTwo(dayOfMonth)}`;
  return isValidDateKey(key) ? key : null;
}

/**
 * Format a canonical "YYYY-MM-DD" date key into a human-readable label that
 * preserves the year unambiguously (e.g. "Fri 18 Dec 2026" / "Fri 01 Jan 2027").
 */
export function formatTaskDateLabel(dateKey) {
  if (!isValidDateKey(dateKey)) return null;
  const [year, month, day] = dateKey.trim().split('-').map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  const weekday = WEEKDAY_SHORT_NAMES[utcDate.getUTCDay()];
  const monthName = MONTH_SHORT_NAMES[month - 1];
  return `${weekday} ${padTwo(day)} ${monthName} ${year}`;
}

/**
 * Calculate inclusive calendar-day duration between two valid date keys/labels
 * matching the existing project convention (same day => "1 day", 2 days => "2 days").
 */
export function calculateInclusiveDuration(startInput, endInput) {
  const startKey = parseTaskDateKey(startInput);
  const endKey = parseTaskDateKey(endInput);
  if (!startKey || !endKey) return null;

  const [sy, sm, sd] = startKey.split('-').map(Number);
  const [ey, em, ed] = endKey.split('-').map(Number);
  const startUtc = Date.UTC(sy, sm - 1, sd);
  const endUtc = Date.UTC(ey, em - 1, ed);
  const diffDays = Math.round((endUtc - startUtc) / 86400000);
  if (diffDays < 0) return null;

  const days = diffDays + 1;
  return {
    days,
    label: days === 1 ? '1 day' : `${days} days`,
  };
}

/**
 * Return today's calendar date key ("YYYY-MM-DD") in Asia/Kolkata (IST).
 */
export function getTodayDateKeyIST(referenceDate = new Date()) {
  const date = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;

  return `${year}-${month}-${day}`;
}

/**
 * Parse a task dependency string (e.g. "F1", "F1, F2", "—", "all") into
 * clean dependency tokens. Returns { isAll, tokens }.
 */
export function parseDependencyTokens(dependenciesValue) {
  if (!dependenciesValue || typeof dependenciesValue !== 'string') {
    return { isAll: false, tokens: [] };
  }

  const trimmed = dependenciesValue.trim();
  if (!trimmed || trimmed === '—' || trimmed === '-' || trimmed.toLowerCase() === 'none') {
    return { isAll: false, tokens: [] };
  }

  const rawTokens = trimmed
    .split(/[,;+/]+/)
    .map((part) => part.trim())
    .filter((part) => part && part !== '—' && part !== '-' && part.toLowerCase() !== 'none');

  if (rawTokens.some((tok) => tok.toLowerCase() === 'all')) {
    return { isAll: true, tokens: [] };
  }

  return {
    isAll: false,
    tokens: Array.from(new Set(rawTokens)),
  };
}

/**
 * Detect whether adding/updating edges for `taskId -> dependencyIds` creates
 * a self-dependency or cycle in the existing task dependency graph.
 */
export function hasCircularDependency(taskId, dependencyIds, existingTasks = []) {
  const target = (taskId || '').trim().toLowerCase();
  if (!target) return false;

  const adj = new Map();
  for (const task of existingTasks) {
    const id = (task?.id || '').trim().toLowerCase();
    if (!id) continue;
    const { isAll, tokens } = parseDependencyTokens(task.dependencies);
    if (!isAll) {
      adj.set(
        id,
        tokens.map((t) => t.toLowerCase())
      );
    }
  }

  const newDeps = (dependencyIds || []).map((d) => d.trim().toLowerCase()).filter(Boolean);
  if (newDeps.includes(target)) {
    return true;
  }

  adj.set(target, newDeps);

  const visited = new Set();
  const inStack = new Set();

  function dfs(node) {
    if (inStack.has(node)) return true;
    if (visited.has(node)) return false;

    visited.add(node);
    inStack.add(node);

    const neighbors = adj.get(node) || [];
    for (const next of neighbors) {
      if (dfs(next)) return true;
    }

    inStack.delete(node);
    return false;
  }

  return dfs(target);
}

/**
 * Parse an Excel date label such as "Fri 18 Dec" into a local Date (year 2026).
 */
export function parseTaskDate(dateLabel) {
  const key = parseTaskDateKey(dateLabel);
  if (!key) return null;
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/**
 * True when today's IST date is on or after the task's start_date.
 */
export function isTaskStartDateArrived(task, referenceDate = new Date()) {
  if (!task) return false;
  const startKey = parseTaskDateKey(task.startDate ?? task.start_date);
  if (!startKey) return false;
  return getTodayDateKeyIST(referenceDate) >= startKey;
}

/**
 * Determine whether a task is overdue relative to today's IST calendar date.
 * Completed tasks are never overdue.
 */
export function isTaskOverdue(task, status, referenceDate = new Date()) {
  if (!task || status === 'Completed') return false;
  const endKey = parseTaskDateKey(task.endDate ?? task.end_date);
  if (!endKey) return false;
  return getTodayDateKeyIST(referenceDate) > endKey;
}

/**
 * True when today's IST date is within [start_date, end_date] inclusive
 * and the task status is 'In Progress'.
 */
export function isTaskCurrentOngoing(task, status, referenceDate = new Date()) {
  if (!task || status !== 'In Progress') return false;
  const startKey = parseTaskDateKey(task.startDate ?? task.start_date);
  const endKey = parseTaskDateKey(task.endDate ?? task.end_date);
  if (!startKey || !endKey) return false;
  const todayKey = getTodayDateKeyIST(referenceDate);
  return todayKey >= startKey && todayKey <= endKey;
}

/**
 * Determine row background visual state with strict priority:
 * 1. completed
 * 2. overdue (end_date passed and not Completed)
 * 3. ongoing (within [start_date, end_date] inclusive and In Progress)
 * 4. default
 */
export function getTaskRowVisualState(task, status, referenceDate = new Date()) {
  if (status === 'Completed') return 'completed';
  if (isTaskOverdue(task, status, referenceDate)) return 'overdue';
  if (isTaskCurrentOngoing(task, status, referenceDate)) return 'ongoing';
  return 'default';
}

/**
 * Extract individual assignee tokens from an owner string such as
 * "Nickson (+Vig)" or "Akilanethran + Brightton".
 */
export function getAssignedMemberTokens(ownerValue) {
  if (!ownerValue || typeof ownerValue !== 'string') return [];

  const normalized = ownerValue.replace(/\(\s*\+\s*Vig\s*\)/gi, '+ Vigneshwara');
  return normalized
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Determine whether a task's current effective owner is an Owner account
 * based on actual task-owner assignment data.
 */
export function isOwnerAssignedTask(task, ownerMap = {}, usersList = []) {
  if (!task) return false;
  const effectiveOwner = (ownerMap[task.id]?.owner || task.owner || '').trim();
  if (!effectiveOwner) return false;

  if (effectiveOwner.toLowerCase() === 'owner') {
    return true;
  }

  return Array.isArray(usersList)
    ? usersList.some(
        (u) =>
          u?.role === 'owner' &&
          typeof u.name === 'string' &&
          u.name.trim().toLowerCase() === effectiveOwner.toLowerCase()
      )
    : false;
}

/**
 * Determine whether a task is currently assigned to the given Student user.
 * Prefers normalized task.assignedMembers (matched by user ID) when present.
 */
export function isTaskAssignedToStudent(task, ownerMap = {}, studentUser = null) {
  if (!task || !studentUser) return false;

  if (Array.isArray(task.assignedMembers) && task.assignedMembers.length > 0) {
    if (studentUser.id) {
      return task.assignedMembers.some((member) => member?.id === studentUser.id);
    }
    if (!studentUser.name) return false;
    const studentName = studentUser.name.trim().toLowerCase();
    return task.assignedMembers.some(
      (member) =>
        typeof member?.name === 'string' &&
        member.name.trim().toLowerCase() === studentName
    );
  }

  if (!studentUser.name) return false;
  const effectiveOwner = (ownerMap[task.id]?.owner || task.owner || '').trim();
  if (!effectiveOwner) return false;

  const studentName = studentUser.name.trim().toLowerCase();
  const tokens = getAssignedMemberTokens(effectiveOwner).map((t) =>
    t.toLowerCase()
  );

  return tokens.includes(studentName);
}

/**
 * Member filter helper supporting shared task ownership (e.g. "Nickson (+Vig)", "Akilanethran + Brightton").
 */
export function matchesAssignedMember(ownerValue, selectedMember) {
  if (!selectedMember || selectedMember === 'All') return true;
  if (!ownerValue) return false;

  const target = selectedMember.trim().toLowerCase();
  const tokens = getAssignedMemberTokens(ownerValue).map((t) => t.toLowerCase());
  return tokens.includes(target);
}

export const ASSIGNED_MEMBER_OPTIONS = [
  'Akilanethran',
  'Brightton',
  'Nickson',
  'Vigneshwara',
  'Owner',
];

export const BATCH_OPTIONS = Array.from(
  new Set(EXCEL_TASKS.map((task) => task.batch))
);

export const STAGE_OPTIONS = Array.from(
  new Set(EXCEL_TASKS.map((task) => task.stage))
);
