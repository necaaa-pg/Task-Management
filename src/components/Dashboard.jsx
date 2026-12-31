import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BATCH_OPTIONS,
  DEFAULT_STATUS,
  STAGE_OPTIONS,
  TASK_SOURCE_METADATA,
  isTaskOverdue,
  matchesAssignedMember,
  parseTaskDate,
} from '../data/tasks';
import { ROLE_LABELS } from '../data/users';
import {
  createTaskApi,
  deleteTaskApi,
  fetchActivityLogsApi,
  fetchTasksApi,
  updateTaskDatesApi,
  updateTaskOwnerApi,
  updateTaskReviewApi,
  updateTaskStatusApi,
} from '../utils/api';
import ActivityLog from './ActivityLog';
import AddTaskModal from './AddTaskModal';
import DeleteTaskModal from './DeleteTaskModal';
import EditDatesModal from './EditDatesModal';
import TaskFilters from './TaskFilters';
import TaskTable from './TaskTable';

const POLL_INTERVAL_MS = 10000;

const INITIAL_FILTERS = {
  search: '',
  member: 'All',
  batch: 'All',
  stage: 'All',
  status: 'All',
  sortBy: 'excelOrder',
  sortDir: 'asc',
};

export default function Dashboard({
  user,
  token,
  permissions,
  onAuthExpired,
}) {
  const [tasks, setTasks] = useState([]);
  const [registeredStudents, setRegisteredStudents] = useState([]);
  const [assignableMembers, setAssignableMembers] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  const [unusualStatuses, setUnusualStatuses] = useState([]);
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [updatingTaskId, setUpdatingTaskId] = useState(null);
  const [apiError, setApiError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [addTaskError, setAddTaskError] = useState('');
  const [isCreatingTask, setIsCreatingTask] = useState(false);
  const [editingDateTask, setEditingDateTask] = useState(null);
  const [editDatesError, setEditDatesError] = useState('');
  const [isSavingDates, setIsSavingDates] = useState(false);
  const [deletingTask, setDeletingTask] = useState(null);
  const [deleteTaskError, setDeleteTaskError] = useState('');
  const [isDeletingTask, setIsDeletingTask] = useState(false);
  const [editingAssigneeTaskId, setEditingAssigneeTaskId] = useState(null);
  const wasModalOpenRef = useRef(false);
  const isModalOpen =
    isAddTaskOpen ||
    Boolean(editingDateTask) ||
    Boolean(editingAssigneeTaskId) ||
    Boolean(deletingTask);

  const handleApiFailure = useCallback(
    (error, fallbackMessage) => {
      if (error?.status === 401) {
        onAuthExpired();
        return;
      }
      setApiError(error?.message || fallbackMessage);
    },
    [onAuthExpired]
  );

  const refreshWorkspaceData = useCallback(
    async ({ silent = false } = {}) => {
      if (!token) return;

      if (!silent) {
        setIsSyncing(true);
      }

      try {
        const [tasksPayload, activityPayload] = await Promise.all([
          fetchTasksApi(token),
          fetchActivityLogsApi(token),
        ]);

        setTasks(Array.isArray(tasksPayload.tasks) ? tasksPayload.tasks : []);
        setRegisteredStudents(
          Array.isArray(tasksPayload.students) ? tasksPayload.students : []
        );
        setAssignableMembers(
          Array.isArray(tasksPayload.assignableMembers)
            ? tasksPayload.assignableMembers
            : []
        );
        setActivityLogs(
          Array.isArray(activityPayload.logs) ? activityPayload.logs : []
        );
        setUnusualStatuses(
          Array.isArray(tasksPayload.unusualStatuses)
            ? tasksPayload.unusualStatuses
            : []
        );
        setApiError('');
        setLastSyncedAt(new Date().toISOString());
      } catch (error) {
        handleApiFailure(
          error,
          'Unable to load latest tasks from the server.'
        );
      } finally {
        setIsLoading(false);
        setIsSyncing(false);
      }
    },
    [token, handleApiFailure]
  );

  useEffect(() => {
    refreshWorkspaceData({ silent: false });
  }, [refreshWorkspaceData]);

  // Pause background polling & focus refresh while Add Task or Edit Dates modal is open.
  // Resume polling and immediately sync once when the modal closes.
  useEffect(() => {
    if (isModalOpen) {
      wasModalOpenRef.current = true;
      return undefined;
    }

    if (wasModalOpenRef.current) {
      wasModalOpenRef.current = false;
      refreshWorkspaceData({ silent: true });
    }

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshWorkspaceData({ silent: true });
      }
    }, POLL_INTERVAL_MS);

    const handleFocus = () => {
      refreshWorkspaceData({ silent: true });
    };

    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
    };
  }, [isModalOpen, refreshWorkspaceData]);

  const applyTaskPatch = (updatedTask) => {
    if (!updatedTask) return;
    setTasks((prev) =>
      prev.map((item) => (item.id === updatedTask.id ? updatedTask : item))
    );
  };

  const handleStatusChange = async (taskId, nextStatus) => {
    const canTransition =
      permissions.canTransitionTaskToReview ||
      permissions.canCompleteOwnerTask ||
      permissions.canUpdateTaskStatus;
    if (!canTransition) {
      setApiError('Permission denied: your role cannot update task statuses.');
      return;
    }

    setUpdatingTaskId(taskId);
    setApiError('');

    try {
      const response = await updateTaskStatusApi(taskId, nextStatus, token);
      applyTaskPatch(response.task);
      await refreshWorkspaceData({ silent: true });
    } catch (error) {
      handleApiFailure(error, 'Failed to update task status.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleOwnerChange = async (
    taskId,
    nextOwner,
    expectedAssigneeIds = null
  ) => {
    if (!permissions.canUpdateTaskOwner) {
      setApiError('Permission denied: only Owners can reassign task owners.');
      return false;
    }

    const payload = Array.isArray(nextOwner)
      ? {
          assignedMemberIds: nextOwner,
          ...(Array.isArray(expectedAssigneeIds)
            ? { expectedAssigneeIds }
            : {}),
        }
      : typeof nextOwner === 'object' && nextOwner !== null
      ? { studentId: nextOwner.id, assignedOwner: nextOwner.name }
      : { assignedOwner: nextOwner };

    setUpdatingTaskId(taskId);
    setApiError('');

    try {
      const response = await updateTaskOwnerApi(taskId, payload, token);
      applyTaskPatch(response.task);
      setSuccessMessage(
        `Updated assignees for ${taskId}: ${
          response?.task?.assignedOwner || 'Saved'
        }.`
      );
      await refreshWorkspaceData({ silent: true });
      return true;
    } catch (error) {
      handleApiFailure(error, 'Failed to reassign task owners.');
      return false;
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleOwnerReviewChange = async (taskId, nextReviewStatus) => {
    if (!permissions.canUpdateOwnerReview) {
      setApiError(
        'Permission denied: only Owners can update Owner Review Status.'
      );
      return;
    }

    setUpdatingTaskId(taskId);
    setApiError('');

    try {
      const response = await updateTaskReviewApi(taskId, nextReviewStatus, token);
      applyTaskPatch(response.task);
      await refreshWorkspaceData({ silent: true });
    } catch (error) {
      handleApiFailure(error, 'Failed to update Owner Review Status.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleCreateTask = async (payload) => {
    if (!permissions.canCreateTask) {
      setAddTaskError('Permission denied: only Owners can create tasks.');
      return;
    }

    setIsCreatingTask(true);
    setAddTaskError('');
    setApiError('');
    setSuccessMessage('');

    try {
      const response = await createTaskApi(payload, token);
      if (response?.task) {
        setTasks((prev) => [...prev, response.task]);
      }
      setIsAddTaskOpen(false);
      setSuccessMessage(
        `Task ${response?.task?.id || payload.id} created successfully with status ${
          response?.task?.status || 'Pending'
        }.`
      );
      await refreshWorkspaceData({ silent: true });
    } catch (error) {
      if (error?.status === 401) {
        onAuthExpired();
        return;
      }
      setAddTaskError(error?.message || 'Failed to create task.');
    } finally {
      setIsCreatingTask(false);
    }
  };

  const handleSaveTaskDates = async (taskId, { startDate, endDate }) => {
    if (!permissions.canEditTaskDates) {
      setEditDatesError('Permission denied: only Owners can modify task dates.');
      return;
    }

    setIsSavingDates(true);
    setEditDatesError('');
    setApiError('');
    setSuccessMessage('');

    try {
      const response = await updateTaskDatesApi(
        taskId,
        { startDate, endDate },
        token
      );
      if (response?.task) {
        applyTaskPatch(response.task);
      }
      setEditingDateTask(null);
      setSuccessMessage(
        response?.unchanged && !response?.statusChanged
          ? `Dates for ${taskId} are unchanged.`
          : response?.statusChanged
          ? `Updated dates for ${taskId} (${response?.task?.startDate} → ${response?.task?.endDate}). Status automatically updated from ${response.previousStatus} to ${response.newStatus}.`
          : `Updated dates for ${taskId} (${response?.task?.startDate} → ${response?.task?.endDate}).`
      );
      await refreshWorkspaceData({ silent: true });
    } catch (error) {
      if (error?.status === 401) {
        onAuthExpired();
        return;
      }
      setEditDatesError(error?.message || 'Failed to update task dates.');
    } finally {
      setIsSavingDates(false);
    }
  };

  const handleConfirmDeleteTask = async (taskId) => {
    if (!permissions.canDeleteTask) {
      setDeleteTaskError('Permission denied: only Owners can delete tasks.');
      return;
    }

    setIsDeletingTask(true);
    setDeleteTaskError('');
    setApiError('');
    setSuccessMessage('');

    try {
      const response = await deleteTaskApi(taskId, token);
      setTasks((prev) => prev.filter((item) => item.id !== taskId));
      setDeletingTask(null);
      setSuccessMessage(
        `Task ${response?.deletedTaskId || taskId} deleted successfully.`
      );
      await refreshWorkspaceData({ silent: true });
    } catch (error) {
      if (error?.status === 401) {
        onAuthExpired();
        return;
      }
      setDeleteTaskError(error?.message || 'Failed to delete task.');
    } finally {
      setIsDeletingTask(false);
    }
  };

  const handleFilterChange = (key, value) => {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const handleResetFilters = () => {
    setFilters(INITIAL_FILTERS);
  };

  const hasActiveFilters =
    filters.search.trim() !== '' ||
    filters.member !== 'All' ||
    filters.batch !== 'All' ||
    filters.stage !== 'All' ||
    filters.status !== 'All' ||
    filters.sortBy !== 'excelOrder' ||
    filters.sortDir !== 'asc';

  const memberOptions = useMemo(() => {
    const names = new Set(registeredStudents.map((student) => student.name));
    for (const task of tasks) {
      const effectiveOwner = (task.assignedOwner || task.originalOwner || '').trim();
      if (effectiveOwner === 'Owner') {
        names.add('Owner');
      } else if (
        assignableMembers.some(
          (member) =>
            member.name.trim().toLowerCase() === effectiveOwner.toLowerCase()
        )
      ) {
        names.add(effectiveOwner);
      }
    }
    return Array.from(names);
  }, [registeredStudents, assignableMembers, tasks]);

  const batchOptions = useMemo(() => {
    const set = new Set(BATCH_OPTIONS);
    for (const task of tasks) {
      if (task.batch) set.add(task.batch);
    }
    return Array.from(set);
  }, [tasks]);

  const stageOptions = useMemo(() => {
    const set = new Set(STAGE_OPTIONS);
    for (const task of tasks) {
      if (task.stage) set.add(task.stage);
    }
    return Array.from(set);
  }, [tasks]);

  // Global summary counts always reflect all database tasks (independent of table filters).
  const summary = useMemo(() => {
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

      if (isTaskOverdue(task, status)) {
        overdue += 1;
      }
    }

    const total = tasks.length;
    const completionPct =
      total > 0 ? Math.round((completed / total) * 100) : 0;

    return {
      total,
      pending,
      inProgress,
      review,
      completed,
      overdue,
      completionPct,
    };
  }, [tasks]);

  const visibleTasks = useMemo(() => {
    const query = filters.search.trim().toLowerCase();

    const filtered = tasks.filter((task) => {
      const effectiveOwner = task.assignedOwner || task.originalOwner || '';
      const memberNames =
        Array.isArray(task.assignedMembers) && task.assignedMembers.length > 0
          ? task.assignedMembers.map((member) => member.name)
          : [];

      if (query) {
        const matchesQuery =
          task.id.toLowerCase().includes(query) ||
          task.title.toLowerCase().includes(query) ||
          effectiveOwner.toLowerCase().includes(query) ||
          memberNames.some((name) => name.toLowerCase().includes(query));
        if (!matchesQuery) return false;
      }

      if (filters.member !== 'All') {
        const target = filters.member.trim().toLowerCase();
        const matchesNormalized = memberNames.some(
          (name) => name.trim().toLowerCase() === target
        );
        if (!matchesNormalized && !matchesAssignedMember(effectiveOwner, filters.member)) {
          return false;
        }
      }

      if (filters.batch !== 'All' && task.batch !== filters.batch) {
        return false;
      }

      if (filters.stage !== 'All' && task.stage !== filters.stage) {
        return false;
      }

      const taskStatus = task.status || DEFAULT_STATUS;
      if (filters.status === 'Overdue') {
        if (!isTaskOverdue(task, taskStatus)) {
          return false;
        }
      } else if (filters.status !== 'All' && taskStatus !== filters.status) {
        return false;
      }

      return true;
    });

    const direction = filters.sortDir === 'desc' ? -1 : 1;

    return [...filtered].sort((a, b) => {
      let comparison = 0;

      if (filters.sortBy === 'startDate') {
        const dateA = parseTaskDate(a.startDate)?.getTime() ?? 0;
        const dateB = parseTaskDate(b.startDate)?.getTime() ?? 0;
        comparison = dateA - dateB;
      } else if (filters.sortBy === 'endDate') {
        const dateA = parseTaskDate(a.endDate)?.getTime() ?? 0;
        const dateB = parseTaskDate(b.endDate)?.getTime() ?? 0;
        comparison = dateA - dateB;
      } else if (filters.sortBy === 'id') {
        comparison = a.id.localeCompare(b.id, undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      } else {
        comparison = a.excelRow - b.excelRow;
      }

      if (comparison === 0) {
        comparison = a.excelRow - b.excelRow;
      }

      return comparison * direction;
    });
  }, [tasks, filters]);

  const roleLabel = ROLE_LABELS[permissions.role] || user.role;

  const roleBannerConfig = permissions.isStudent
    ? {
        className: 'role-info-student',
        pillClass: 'access-pill-student',
        pillText: 'Student · Submit In Progress to Review',
        title: `Student Access (${roleLabel}):`,
        message:
          'You can move your assigned In Progress tasks to Review. Pending → In Progress happens automatically at midnight IST, and only the Owner can mark Review tasks as Completed.',
      }
    : permissions.isOwner
    ? {
        className: 'role-info-owner',
        pillClass: 'access-pill-owner',
        pillText: 'Owner · Create, Schedule, Review & Complete',
        title: `Owner Access (${roleLabel}):`,
        message:
          'You can create new tasks, modify task dates, reassign task owners to registered Students, update Owner Review Status on Owner-assigned tasks, and mark any task in Review as Completed. Pending and In Progress tasks cannot be completed directly.',
      }
    : {
        className: 'role-info-mentor',
        pillClass: 'access-pill-mentor',
        pillText: 'Mentor · Read-Only Access',
        title: `Mentor Access (${roleLabel} · Read-Only):`,
        message:
          'You can view all tasks, dashboard summaries, task statuses, Owner Review statuses, assigned students, and activity history. Modifying statuses, owners, or task details is disabled.',
      };

  const formattedSyncTime = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <main className="workspace-container">
      <div className={`role-info-banner ${roleBannerConfig.className}`} role="status">
        <strong>{roleBannerConfig.title}</strong> {roleBannerConfig.message}
      </div>

      {successMessage && (
        <div className="alert-success sync-alert" role="status">
          <span className="sync-alert-text">{successMessage}</span>
          <button
            type="button"
            className="btn-reset-filters"
            onClick={() => setSuccessMessage('')}
          >
            Dismiss
          </button>
        </div>
      )}

      {apiError && (
        <div className="alert-error sync-alert" role="alert">
          <span className="alert-icon" aria-hidden="true">
            !
          </span>
          <span className="sync-alert-text">{apiError}</span>
          <button
            type="button"
            className="btn-reset-filters"
            onClick={() => refreshWorkspaceData({ silent: false })}
          >
            Retry
          </button>
        </div>
      )}

      {unusualStatuses.length > 0 && (
        <div className="alert-warning sync-alert" role="status">
          <strong>Unusual status preserved:</strong>{' '}
          {unusualStatuses
            .map((item) => `${item.task_id} (${item.status})`)
            .join(', ')}
        </div>
      )}

      <section className="dashboard-header-card" aria-labelledby="dashboard-title">
        <div className="dashboard-header-top">
          <div>
            <p className="section-eyebrow">
              Source: SQLite · {TASK_SOURCE_METADATA.fileName} (
              {TASK_SOURCE_METADATA.sheetName})
            </p>
            <h1 id="dashboard-title" className="welcome-title">
              Project Task Dashboard
            </h1>
          </div>

          <div className="dashboard-header-actions">
            <span className="sync-indicator">
              {isSyncing
                ? 'Syncing...'
                : formattedSyncTime
                ? `Synced ${formattedSyncTime}`
                : 'Connecting...'}
            </span>
            <button
              type="button"
              className="btn-reset-filters"
              onClick={() => refreshWorkspaceData({ silent: false })}
              disabled={isSyncing}
            >
              Refresh
            </button>
            <span className={`access-pill ${roleBannerConfig.pillClass}`}>
              {roleBannerConfig.pillText}
            </span>
          </div>
        </div>

        <p className="summary-scope-note">
          Global totals across all <strong>{summary.total}</strong> database tasks
          (independent of table filters below). Overdue is counted separately from
          workflow statuses; Completed tasks are never overdue.
        </p>

        <div className="summary-cards-grid">
          <article className="summary-card">
            <span className="summary-label">Total Tasks</span>
            <strong className="summary-value">{summary.total}</strong>
          </article>

          <article className="summary-card summary-card-pending">
            <span className="summary-label">Pending</span>
            <strong className="summary-value">{summary.pending}</strong>
          </article>

          <article className="summary-card summary-card-progress">
            <span className="summary-label">In Progress</span>
            <strong className="summary-value">{summary.inProgress}</strong>
          </article>

          <article className="summary-card summary-card-review">
            <span className="summary-label">Review</span>
            <strong className="summary-value">{summary.review}</strong>
          </article>

          <article className="summary-card summary-card-completed">
            <span className="summary-label">Completed</span>
            <strong className="summary-value">{summary.completed}</strong>
          </article>

          <article className="summary-card summary-card-overdue">
            <div className="summary-card-label-row">
              <svg
                className="summary-overdue-icon"
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              <span className="summary-label">Overdue</span>
            </div>
            <strong className="summary-value">{summary.overdue}</strong>
          </article>

          <article className="summary-card summary-card-pct">
            <div className="summary-pct-header">
              <span className="summary-label">Overall Completion</span>
              <strong className="summary-value">{summary.completionPct}%</strong>
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuenow={summary.completionPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Overall task completion percentage"
            >
              <div
                className="progress-fill"
                style={{ width: `${summary.completionPct}%` }}
              />
            </div>
          </article>
        </div>
      </section>

      <TaskFilters
        filters={filters}
        memberOptions={memberOptions}
        batchOptions={batchOptions}
        stageOptions={stageOptions}
        onFilterChange={handleFilterChange}
        onResetFilters={handleResetFilters}
        hasActiveFilters={hasActiveFilters}
        filteredCount={visibleTasks.length}
        totalCount={tasks.length}
      />

      <TaskTable
        tasks={visibleTasks}
        currentUser={user}
        registeredStudents={registeredStudents}
        canUpdateStatus={permissions.canUpdateTaskStatus}
        canCompleteOwnerTask={Boolean(permissions.canCompleteOwnerTask)}
        canUpdateOwner={permissions.canUpdateTaskOwner}
        canUpdateOwnerReview={permissions.canUpdateOwnerReview}
        canCreateTask={Boolean(permissions.canCreateTask)}
        canEditTaskDates={Boolean(permissions.canEditTaskDates)}
        canDeleteTask={Boolean(permissions.canDeleteTask)}
        updatingTaskId={updatingTaskId}
        isLoading={isLoading}
        onStatusChange={handleStatusChange}
        onOwnerChange={handleOwnerChange}
        onOwnerReviewChange={handleOwnerReviewChange}
        onOpenAddTask={() => {
          setAddTaskError('');
          setIsAddTaskOpen(true);
        }}
        onOpenEditDates={(task) => {
          setEditDatesError('');
          setEditingDateTask(task);
        }}
        onOpenDeleteTask={(task) => {
          setDeleteTaskError('');
          setDeletingTask(task);
        }}
        onEditingAssigneeChange={setEditingAssigneeTaskId}
        onResetFilters={handleResetFilters}
      />

      <ActivityLog logs={activityLogs} isLoading={isLoading} />

      {permissions.canCreateTask && (
        <AddTaskModal
          isOpen={isAddTaskOpen}
          assignableMembers={
            assignableMembers.length > 0 ? assignableMembers : registeredStudents
          }
          existingTasks={tasks}
          batchOptions={batchOptions}
          stageOptions={stageOptions}
          isSubmitting={isCreatingTask}
          serverError={addTaskError}
          onClose={() => {
            if (!isCreatingTask) {
              setIsAddTaskOpen(false);
              setAddTaskError('');
            }
          }}
          onSubmit={handleCreateTask}
        />
      )}

      {permissions.canEditTaskDates && (
        <EditDatesModal
          task={editingDateTask}
          isSubmitting={isSavingDates}
          serverError={editDatesError}
          onClose={() => {
            if (!isSavingDates) {
              setEditingDateTask(null);
              setEditDatesError('');
            }
          }}
          onSave={handleSaveTaskDates}
        />
      )}

      {permissions.canDeleteTask && (
        <DeleteTaskModal
          task={deletingTask}
          isDeleting={isDeletingTask}
          serverError={deleteTaskError}
          onCancel={() => {
            if (!isDeletingTask) {
              setDeletingTask(null);
              setDeleteTaskError('');
            }
          }}
          onConfirm={handleConfirmDeleteTask}
        />
      )}
    </main>
  );
}
