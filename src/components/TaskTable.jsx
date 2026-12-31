import { useState } from 'react';
import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
  OWNER_REVIEW_STATUSES,
  getTaskRowVisualState,
  isTaskAssignedToStudent,
  isTaskOverdue,
} from '../data/tasks';
import MemberMultiSelect from './MemberMultiSelect';

const STATUS_CLASS_MAP = Object.freeze({
  Pending: 'status-badge-pending',
  'In Progress': 'status-badge-in-progress',
  Review: 'status-badge-review',
  Completed: 'status-badge-completed',
});

const REVIEW_CLASS_MAP = Object.freeze({
  'Not Yet Reviewed': 'review-badge-pending',
  Reviewed: 'review-badge-done',
});

function formatTimestamp(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getLatestUpdateMeta(task) {
  const statusTime = task.updatedAt ? new Date(task.updatedAt).getTime() : 0;
  const reviewTime =
    task.isOwnerTask && task.reviewedAt
      ? new Date(task.reviewedAt).getTime()
      : 0;

  if (reviewTime > statusTime && task.reviewedBy) {
    return {
      user: task.reviewedBy,
      time: formatTimestamp(task.reviewedAt),
    };
  }

  if (task.updatedBy) {
    return {
      user: task.updatedBy,
      time: formatTimestamp(task.updatedAt),
    };
  }

  return null;
}

export default function TaskTable({
  tasks,
  currentUser,
  registeredStudents,
  canUpdateStatus,
  canCompleteOwnerTask = false,
  canUpdateOwner,
  canUpdateOwnerReview,
  canCreateTask = false,
  canEditTaskDates = false,
  canDeleteTask = false,
  updatingTaskId,
  isLoading,
  onStatusChange,
  onOwnerChange,
  onOwnerReviewChange,
  onOpenAddTask,
  onOpenEditDates,
  onOpenDeleteTask,
  onEditingAssigneeChange,
  onResetFilters,
}) {
  const [editingAssigneeTaskId, setEditingAssigneeTaskId] = useState(null);
  const [draftAssigneeIds, setDraftAssigneeIds] = useState([]);
  const [draftAssigneeError, setDraftAssigneeError] = useState('');
  const [initialAssigneeIds, setInitialAssigneeIds] = useState([]);

  const startEditingAssignees = (task) => {
    const currentIds = Array.isArray(task.assignedMemberIds)
      ? task.assignedMemberIds
      : [];
    setEditingAssigneeTaskId(task.id);
    setDraftAssigneeIds(currentIds);
    setInitialAssigneeIds(currentIds);
    setDraftAssigneeError('');
    if (onEditingAssigneeChange) onEditingAssigneeChange(task.id);
  };

  const cancelEditingAssignees = () => {
    setEditingAssigneeTaskId(null);
    setDraftAssigneeIds([]);
    setInitialAssigneeIds([]);
    setDraftAssigneeError('');
    if (onEditingAssigneeChange) onEditingAssigneeChange(null);
  };

  const saveEditingAssignees = async (taskId) => {
    if (draftAssigneeIds.length === 0) {
      setDraftAssigneeError('Select at least 1 member.');
      return;
    }
    if (draftAssigneeIds.length > 4) {
      setDraftAssigneeError('Select at most 4 members.');
      return;
    }
    setDraftAssigneeError('');
    const ok = await onOwnerChange(taskId, draftAssigneeIds, initialAssigneeIds);
    if (ok !== false) {
      cancelEditingAssignees();
    }
  };

  return (
    <section className="table-card" aria-label="Task waterfall table">
      <div className="table-card-header">
        <div>
          <h2 className="card-heading">Project Tasks</h2>
          <p className="table-subtitle">
            {canUpdateStatus
              ? 'Student mode: submit your assigned In Progress tasks for Review. Completed status and Owner Reviews are restricted to the Owner.'
              : canUpdateOwner
              ? 'Owner mode: reassign task owners to registered Students, update Owner Review on Owner-assigned tasks, and mark reviewed tasks assigned to any member (including Owner tasks) as Completed.'
              : 'Mentor mode (Read-Only): view all tasks, statuses, Owner Review statuses, assigned students, and activity history. Editing is disabled.'}
          </p>
        </div>

        <div className="table-header-actions">
          <div className="row-legend" aria-label="Task row colour legend">
            <span className="legend-item">
              <span className="legend-swatch legend-overdue" aria-hidden="true" />
              Overdue
            </span>
            <span className="legend-item">
              <span className="legend-swatch legend-ongoing" aria-hidden="true" />
              Ongoing (In Progress)
            </span>
            <span className="legend-item">
              <span className="legend-swatch legend-completed" aria-hidden="true" />
              Completed
            </span>
          </div>

          {canCreateTask && (
            <button
              type="button"
              className="btn-primary btn-add-task"
              onClick={onOpenAddTask}
            >
              + Add Task
            </button>
          )}
        </div>
      </div>

      {isLoading && tasks.length === 0 ? (
        <div className="empty-state">
          <p>Loading tasks from SQLite...</p>
        </div>
      ) : tasks.length === 0 ? (
        <div className="empty-state">
          <p>No tasks match the current search or filter criteria.</p>
          <button
            type="button"
            className="btn-reset-filters"
            onClick={onResetFilters}
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="table-scroll-wrapper">
          <table className="task-table">
            <thead>
              <tr>
                <th scope="col">Task ID</th>
                <th scope="col">Task Name</th>
                <th scope="col">Assigned Member</th>
                <th scope="col">Batch</th>
                <th scope="col">Start Date</th>
                <th scope="col">End Date</th>
                <th scope="col">Duration</th>
                <th scope="col">Stage</th>
                <th scope="col">Dependencies</th>
                <th scope="col">Status</th>
                <th scope="col">Owner Review</th>
                <th scope="col">Last Updated</th>
                {(canEditTaskDates || canDeleteTask) && (
                  <th scope="col">Actions</th>
                )}
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const currentStatus = task.status || DEFAULT_STATUS;
                const currentOwner = task.assignedOwner || task.originalOwner;
                const ownerAssigned = Boolean(task.isOwnerTask);
                const assignedToCurrentStudent =
                  canUpdateStatus &&
                  isTaskAssignedToStudent(
                    { ...task, owner: currentOwner },
                    {},
                    currentUser
                  );
                const canStudentSubmitReview =
                  assignedToCurrentStudent && currentStatus === 'In Progress';
                const canOwnerMarkCompleted =
                  canCompleteOwnerTask && currentStatus === 'Review';
                const currentReviewStatus =
                  task.reviewStatus || DEFAULT_OWNER_REVIEW_STATUS;
                const overdue = isTaskOverdue(task, currentStatus);
                const visualState = getTaskRowVisualState(task, currentStatus);
                const completedAtLabel = formatTimestamp(task.completedAt);
                const reviewedAtLabel = formatTimestamp(task.reviewedAt);
                const latestMeta = getLatestUpdateMeta(task);
                const isBusy = updatingTaskId === task.id;
                const isEditingAssignees = editingAssigneeTaskId === task.id;
                const assignedDisplay =
                  Array.isArray(task.assignedMembers) &&
                  task.assignedMembers.length > 0
                    ? task.assignedMembers.map((m) => m.name).join(' + ')
                    : currentOwner;

                const rowClasses = [
                  visualState === 'completed'
                    ? 'row-completed'
                    : visualState === 'overdue'
                    ? 'row-overdue'
                    : visualState === 'ongoing'
                    ? 'row-ongoing'
                    : task.milestone
                    ? 'row-milestone'
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <tr
                    key={task.id}
                    className={rowClasses}
                    data-row-state={visualState}
                  >
                    <td className="cell-id">
                      <span className="task-id-code">{task.id}</span>
                      {task.milestone && (
                        <span className="milestone-tag">{task.milestone}</span>
                      )}
                    </td>

                    <td className="cell-title">
                      <span className="task-title-text">{task.title}</span>
                    </td>

                    <td className="cell-owner">
                      {canUpdateOwner && isEditingAssignees ? (
                        <div className="assignee-editor">
                          <MemberMultiSelect
                            options={registeredStudents}
                            selectedIds={draftAssigneeIds}
                            onChange={(nextIds) => {
                              setDraftAssigneeIds(nextIds);
                              if (nextIds.length > 0) setDraftAssigneeError('');
                            }}
                            maxSelections={4}
                            disabled={isBusy}
                            compact
                            placeholder="Search member..."
                            ariaLabel={`Search and edit assigned members for ${task.id}`}
                          />
                          {draftAssigneeError && (
                            <p className="field-error assignee-error">
                              {draftAssigneeError}
                            </p>
                          )}
                          <div className="assignee-editor-actions">
                            <button
                              type="button"
                              className="status-action-btn assignee-save-btn"
                              disabled={isBusy || draftAssigneeIds.length === 0}
                              aria-label={`Save assignees for ${task.id}`}
                              onClick={() => saveEditingAssignees(task.id)}
                            >
                              {isBusy ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              className="status-action-btn assignee-cancel-btn"
                              disabled={isBusy}
                              aria-label={`Cancel editing assignees for ${task.id}`}
                              onClick={cancelEditingAssignees}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="assignee-display-row">
                          <span className="assignee-display-text">
                            {assignedDisplay}
                          </span>
                          {canUpdateOwner && (
                            <button
                              type="button"
                              className="assignee-edit-btn"
                              disabled={isBusy}
                              aria-label={`Edit assignees for ${task.id}`}
                              onClick={() => startEditingAssignees(task)}
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      )}

                      {task.originalOwner &&
                        assignedDisplay !== task.originalOwner && (
                          <div className="owner-meta">
                            Original: {task.originalOwner}
                          </div>
                        )}
                    </td>

                    <td>
                      <span className="batch-pill">{task.batch}</span>
                    </td>

                    <td className="cell-date">{task.startDate}</td>

                    <td className="cell-date">
                      <div className="end-date-cell">
                        <span>{task.endDate}</span>
                        {overdue && (
                          <span className="overdue-pill">Overdue</span>
                        )}
                      </div>
                    </td>

                    <td className="cell-duration">{task.duration}</td>

                    <td className="cell-stage">
                      <span className="stage-pill">{task.stage}</span>
                    </td>

                    <td className="cell-deps">{task.dependencies}</td>

                    <td className="cell-status">
                      <div className="status-stack">
                        {canStudentSubmitReview ? (
                          <>
                            <select
                              aria-label={`Status for ${task.id}`}
                              value={currentStatus}
                              disabled={isBusy}
                              onChange={(event) => {
                                const nextValue = event.target.value;
                                if (nextValue === 'Review') {
                                  onStatusChange(task.id, 'Review');
                                }
                              }}
                              className={`status-select ${
                                STATUS_CLASS_MAP[currentStatus] || 'status-badge-in-progress'
                              }`}
                            >
                              <option value="In Progress">In Progress</option>
                              <option value="Review">Review</option>
                            </select>
                            <button
                              type="button"
                              className="status-action-btn status-action-review"
                              disabled={isBusy}
                              aria-label={`Submit ${task.id} for Review`}
                              onClick={() => onStatusChange(task.id, 'Review')}
                            >
                              {isBusy ? 'Updating...' : 'Submit for Review'}
                            </button>
                          </>
                        ) : (
                          <span
                            className={`status-badge ${
                              STATUS_CLASS_MAP[currentStatus] || 'status-badge-pending'
                            }`}
                          >
                            {currentStatus}
                          </span>
                        )}

                        {canOwnerMarkCompleted && (
                          <button
                            type="button"
                            className="status-action-btn status-action-complete"
                            disabled={isBusy}
                            aria-label={`Mark ${task.id} as Completed`}
                            onClick={() => onStatusChange(task.id, 'Completed')}
                          >
                            {isBusy ? 'Updating...' : 'Mark Completed'}
                          </button>
                        )}
                      </div>

                      {currentStatus === 'Completed' && task.completedBy && (
                        <div className="completion-meta">
                          Completed by {task.completedBy}
                          {completedAtLabel ? ` · ${completedAtLabel}` : ''}
                        </div>
                      )}
                    </td>

                    <td className="cell-owner-review">
                      {ownerAssigned ? (
                        <div className="owner-review-cell">
                          {canUpdateOwnerReview ? (
                            <select
                              aria-label={`Owner review status for ${task.id}`}
                              value={currentReviewStatus}
                              disabled={isBusy}
                              onChange={(event) =>
                                onOwnerReviewChange(task.id, event.target.value)
                              }
                              className={`review-select ${
                                REVIEW_CLASS_MAP[currentReviewStatus] || ''
                              }`}
                            >
                              {OWNER_REVIEW_STATUSES.map((reviewOption) => (
                                <option key={reviewOption} value={reviewOption}>
                                  {reviewOption}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className={`review-badge ${
                                REVIEW_CLASS_MAP[currentReviewStatus] || ''
                              }`}
                            >
                              {currentReviewStatus}
                            </span>
                          )}

                          {currentReviewStatus === 'Reviewed' &&
                            task.reviewedBy && (
                              <div className="review-meta">
                                Reviewed by {task.reviewedBy}
                                {reviewedAtLabel ? ` · ${reviewedAtLabel}` : ''}
                              </div>
                            )}
                        </div>
                      ) : (
                        <span className="muted-dash">—</span>
                      )}
                    </td>

                    <td className="cell-updated">
                      {latestMeta ? (
                        <div className="updated-meta">
                          <span className="updated-user">
                            {latestMeta.user}
                          </span>
                          {latestMeta.time && (
                            <span className="updated-time">
                              {latestMeta.time}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="muted-dash">—</span>
                      )}
                    </td>

                    {(canEditTaskDates || canDeleteTask) && (
                      <td className="cell-actions">
                        <div className="row-actions-group">
                          {canEditTaskDates && (
                            <button
                              type="button"
                              className="btn-edit-dates"
                              disabled={isBusy}
                              aria-label={`Edit dates for ${task.id}`}
                              onClick={() => onOpenEditDates && onOpenEditDates(task)}
                            >
                              Edit Dates
                            </button>
                          )}
                          {canDeleteTask && (
                            <button
                              type="button"
                              className="btn-delete-task"
                              disabled={isBusy}
                              title={`Delete task ${task.id}`}
                              aria-label={`Delete task ${task.id}`}
                              onClick={() => onOpenDeleteTask && onOpenDeleteTask(task)}
                            >
                              <svg
                                viewBox="0 0 24 24"
                                width="14"
                                height="14"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M3 6h18" />
                                <path d="M8 6V4h8v2" />
                                <path d="M19 6l-1 14H6L5 6" />
                                <path d="M10 11v6" />
                                <path d="M14 11v6" />
                              </svg>
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
