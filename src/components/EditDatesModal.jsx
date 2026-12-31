import { useEffect, useMemo, useRef, useState } from 'react';
import {
  calculateInclusiveDuration,
  parseTaskDateKey,
} from '../data/tasks';

export default function EditDatesModal({
  task,
  isSubmitting = false,
  serverError = '',
  onClose,
  onSave,
}) {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [localError, setLocalError] = useState('');
  const submittingRef = useRef(false);
  const initializedTaskIdRef = useRef(null);

  const activeTaskId = task?.id || null;

  // Initialize strictly ONCE when opening a task (or switching to a different task ID).
  // Never wipe edited dates if parent re-renders with a new object reference for the same task.
  useEffect(() => {
    if (!activeTaskId) {
      initializedTaskIdRef.current = null;
      return;
    }
    if (initializedTaskIdRef.current !== activeTaskId) {
      initializedTaskIdRef.current = activeTaskId;
      submittingRef.current = false;
      setStartDate(parseTaskDateKey(task.startDate) || '');
      setEndDate(parseTaskDateKey(task.endDate) || '');
      setLocalError('');
    }
    // Intentionally depend ONLY on activeTaskId so refreshes never reset in-progress edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTaskId]);

  useEffect(() => {
    if (!task) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [task, isSubmitting, onClose]);

  const durationPreview = useMemo(
    () => calculateInclusiveDuration(startDate, endDate),
    [startDate, endDate]
  );

  if (!task) return null;

  const displayedError = localError || serverError;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting || submittingRef.current) return;

    if (!startDate || !endDate) {
      setLocalError('Both Start Date and End Date are required.');
      return;
    }

    if (endDate < startDate) {
      setLocalError('End Date cannot be earlier than Start Date.');
      return;
    }

    setLocalError('');
    submittingRef.current = true;
    try {
      await onSave(task.id, { startDate, endDate });
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-dates-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="edit-dates-modal-title" className="modal-title">
              Edit Task Dates
            </h2>
            <p className="modal-subtitle">
              Updates only Start Date, End Date, and recalculated Duration. Task
              assignment and status workflow remain preserved.
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close Edit Dates modal"
            onClick={onClose}
            disabled={isSubmitting}
          >
            &times;
          </button>
        </div>

        <form className="modal-form" onSubmit={handleSubmit} noValidate>
          <div className="modal-body">
            {displayedError && (
              <div className="alert-error modal-alert" role="alert">
                <span className="alert-icon" aria-hidden="true">
                  !
                </span>
                <span>{displayedError}</span>
              </div>
            )}

            <div className="modal-grid">
              <div className="form-group">
                <span className="form-label">Task ID</span>
                <div className="modal-readonly-field task-id-code">
                  {task.id}
                </div>
              </div>
              <div className="form-group">
                <span className="form-label">Current Status</span>
                <div className="modal-readonly-field">{task.status}</div>
              </div>
            </div>

            <div className="form-group">
              <span className="form-label">Task Name</span>
              <div className="modal-readonly-field">{task.title}</div>
            </div>

            <div className="modal-grid">
              <div className="form-group">
                <span className="form-label">Current Start Date</span>
                <div className="modal-readonly-field">{task.startDate}</div>
              </div>
              <div className="form-group">
                <span className="form-label">Current End Date</span>
                <div className="modal-readonly-field">{task.endDate}</div>
              </div>
            </div>

            <div className="modal-grid">
              <div className="form-group">
                <label htmlFor="edit-start-date" className="form-label">
                  Updated Start Date (IST) <span className="required-mark">*</span>
                </label>
                <input
                  id="edit-start-date"
                  type="date"
                  className="form-input modal-input"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                  disabled={isSubmitting}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="edit-end-date" className="form-label">
                  Updated End Date (IST) <span className="required-mark">*</span>
                </label>
                <input
                  id="edit-end-date"
                  type="date"
                  className="form-input modal-input"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(event) => setEndDate(event.target.value)}
                  disabled={isSubmitting}
                  required
                />
              </div>
            </div>

            <div className="form-group">
              <span className="form-label">Calculated Duration</span>
              <div className="modal-readonly-field">
                {durationPreview
                  ? durationPreview.label
                  : 'End Date cannot be earlier than Start Date'}
              </div>
            </div>
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn-reset-filters"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary modal-submit-btn"
              disabled={isSubmitting || !durationPreview}
            >
              {isSubmitting ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
