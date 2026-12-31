import { useEffect, useRef } from 'react';

export default function DeleteTaskModal({
  task,
  isDeleting = false,
  serverError = '',
  onCancel,
  onConfirm,
}) {
  const submittingRef = useRef(false);

  useEffect(() => {
    submittingRef.current = false;
  }, [task?.id]);

  useEffect(() => {
    if (!task) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isDeleting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [task, isDeleting, onCancel]);

  if (!task) return null;

  const assignedDisplay =
    Array.isArray(task.assignedMembers) && task.assignedMembers.length > 0
      ? task.assignedMembers.map((member) => member.name).join(' + ')
      : task.assignedOwner || task.originalOwner || '—';

  const handleConfirm = async () => {
    if (isDeleting || submittingRef.current) return;
    submittingRef.current = true;
    try {
      await onConfirm(task.id);
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-task-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isDeleting) {
          onCancel();
        }
      }}
    >
      <div className="modal-card modal-card-delete">
        <div className="modal-header">
          <div>
            <h2 id="delete-task-modal-title" className="modal-title">
              Delete Task
            </h2>
            <p className="modal-subtitle">
              This removes the task from the dashboard. Historical activity logs
              and user accounts are preserved.
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close Delete Task dialog"
            onClick={onCancel}
            disabled={isDeleting}
          >
            &times;
          </button>
        </div>

        <div className="modal-body">
          {serverError && (
            <div className="alert-error modal-alert" role="alert">
              <span className="alert-icon" aria-hidden="true">
                !
              </span>
              <span>{serverError}</span>
            </div>
          )}

          <p className="delete-confirm-prompt">
            Are you sure you want to permanently delete this task?
          </p>

          <dl className="delete-task-summary">
            <div className="delete-summary-row">
              <dt>Task ID</dt>
              <dd className="task-id-code">{task.id}</dd>
            </div>
            <div className="delete-summary-row">
              <dt>Task Name</dt>
              <dd>{task.title}</dd>
            </div>
            <div className="delete-summary-row">
              <dt>Assigned Members</dt>
              <dd>{assignedDisplay}</dd>
            </div>
            <div className="delete-summary-row">
              <dt>Current Status</dt>
              <dd>{task.status}</dd>
            </div>
          </dl>
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn-reset-filters"
            onClick={onCancel}
            disabled={isDeleting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn-danger modal-submit-btn"
            disabled={isDeleting}
            aria-label={`Confirm delete task ${task.id}`}
            onClick={handleConfirm}
          >
            {isDeleting ? 'Deleting...' : 'Delete Task'}
          </button>
        </div>
      </div>
    </div>
  );
}
