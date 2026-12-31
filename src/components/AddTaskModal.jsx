import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BATCH_OPTIONS,
  STAGE_OPTIONS,
  calculateInclusiveDuration,
  getTodayDateKeyIST,
  hasCircularDependency,
  parseDependencyTokens,
} from '../data/tasks';
import MemberMultiSelect from './MemberMultiSelect';

const TASK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

export default function AddTaskModal({
  isOpen,
  assignableMembers = [],
  existingTasks = [],
  batchOptions = BATCH_OPTIONS,
  stageOptions = STAGE_OPTIONS,
  isSubmitting = false,
  serverError = '',
  onClose,
  onSubmit,
}) {
  const [id, setId] = useState('');
  const [title, setTitle] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState([]);
  const [batch, setBatch] = useState(batchOptions[0] || 'B1');
  const [stage, setStage] = useState(stageOptions[0] || 'Phase 1 — Foundation');
  const [startDate, setStartDate] = useState(() => getTodayDateKeyIST());
  const [endDate, setEndDate] = useState(() => getTodayDateKeyIST());
  const [dependencies, setDependencies] = useState('');
  const [milestone, setMilestone] = useState('');
  const [localError, setLocalError] = useState('');
  const submittingRef = useRef(false);
  const wasOpenRef = useRef(false);
  const hasPrefilledRef = useRef(false);

  // Initialize form state strictly ONCE when the modal transitions from closed -> open.
  // Never reset form fields when background refreshes produce new prop array references.
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      submittingRef.current = false;
      hasPrefilledRef.current = assignableMembers.length > 0;
      setId('');
      setTitle('');
      setSelectedMemberIds(
        assignableMembers[0]?.id ? [assignableMembers[0].id] : []
      );
      setBatch(batchOptions[0] || 'B1');
      setStage(stageOptions[0] || 'Phase 1 — Foundation');
      const today = getTodayDateKeyIST();
      setStartDate(today);
      setEndDate(today);
      setDependencies('');
      setMilestone('');
      setLocalError('');
    }
    if (!isOpen) {
      hasPrefilledRef.current = false;
    }
    wasOpenRef.current = isOpen;
    // Intentionally depend ONLY on isOpen so polling refreshes never wipe entered inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Only prefill once if the modal opened before assignable members had finished initial load.
  // Never re-add a member after the user intentionally removes all selected chips.
  useEffect(() => {
    if (
      isOpen &&
      !hasPrefilledRef.current &&
      selectedMemberIds.length === 0 &&
      assignableMembers.length > 0
    ) {
      hasPrefilledRef.current = true;
      setSelectedMemberIds([assignableMembers[0].id]);
    }
  }, [isOpen, selectedMemberIds.length, assignableMembers]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  const durationPreview = useMemo(
    () => calculateInclusiveDuration(startDate, endDate),
    [startDate, endDate]
  );

  if (!isOpen) return null;

  const displayedError = localError || serverError;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting || submittingRef.current) return;

    const trimmedId = id.trim();
    const trimmedTitle = title.trim();
    const selectedMembers = selectedMemberIds
      .map((memberId) => assignableMembers.find((m) => m.id === memberId))
      .filter(Boolean);
    const trimmedBatch = batch.trim();
    const trimmedStage = stage.trim();
    const trimmedDeps = dependencies.trim();
    const trimmedMilestone = milestone.trim();

    if (!trimmedId || !TASK_ID_PATTERN.test(trimmedId)) {
      setLocalError(
        'Task ID is required (1–32 characters: letters, numbers, hyphens, or underscores).'
      );
      return;
    }

    const exists = existingTasks.some(
      (task) => task.id.trim().toLowerCase() === trimmedId.toLowerCase()
    );
    if (exists) {
      setLocalError(`Task ID '${trimmedId}' already exists. Please enter a unique ID.`);
      return;
    }

    if (trimmedTitle.length < 2) {
      setLocalError('Task Name must be at least 2 characters.');
      return;
    }

    if (selectedMembers.length === 0) {
      setLocalError('Please select at least one allowed team member.');
      return;
    }

    if (selectedMembers.length > 4) {
      setLocalError('A task can be assigned to at most 4 members.');
      return;
    }

    if (!trimmedBatch) {
      setLocalError('Batch is required.');
      return;
    }

    if (!trimmedStage) {
      setLocalError('Phase / Stage is required.');
      return;
    }

    if (!startDate || !endDate) {
      setLocalError('Both Start Date and End Date are required.');
      return;
    }

    if (endDate < startDate) {
      setLocalError('End Date cannot be earlier than Start Date.');
      return;
    }

    const parsedDeps = parseDependencyTokens(trimmedDeps);
    if (!parsedDeps.isAll && parsedDeps.tokens.length > 0) {
      const validIds = new Set(existingTasks.map((t) => t.id.trim().toLowerCase()));
      for (const token of parsedDeps.tokens) {
        if (token.toLowerCase() === trimmedId.toLowerCase()) {
          setLocalError(`Task '${trimmedId}' cannot depend on itself.`);
          return;
        }
        if (!validIds.has(token.toLowerCase())) {
          setLocalError(`Dependency task '${token}' does not exist.`);
          return;
        }
      }
      if (hasCircularDependency(trimmedId, parsedDeps.tokens, existingTasks)) {
        setLocalError('Circular dependency detected. Please revise dependencies.');
        return;
      }
    }

    setLocalError('');
    submittingRef.current = true;
    try {
      await onSubmit({
        id: trimmedId,
        title: trimmedTitle,
        assignedMemberIds: selectedMembers.map((member) => member.id),
        batch: trimmedBatch,
        stage: trimmedStage,
        startDate,
        endDate,
        dependencies: trimmedDeps || '—',
        milestone: trimmedMilestone || null,
      });
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-task-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <div>
            <h2 id="add-task-modal-title" className="modal-title">
              Add New Task
            </h2>
            <p className="modal-subtitle">
              New tasks start as <strong>Pending</strong>. If Start Date is today
              or earlier (IST), the scheduler automatically moves it to{' '}
              <strong>In Progress</strong>.
            </p>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            aria-label="Close Add Task modal"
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
                <label htmlFor="new-task-id" className="form-label">
                  Unique Task ID <span className="required-mark">*</span>
                </label>
                <input
                  id="new-task-id"
                  type="text"
                  className="form-input modal-input"
                  placeholder="e.g. C1, QA-1"
                  value={id}
                  onChange={(event) => setId(event.target.value)}
                  maxLength={32}
                  disabled={isSubmitting}
                  required
                />
              </div>

              <div className="form-group">
                <span className="form-label">
                  Assigned Members (1–4) <span className="required-mark">*</span>
                </span>
                <MemberMultiSelect
                  options={assignableMembers}
                  selectedIds={selectedMemberIds}
                  onChange={(nextIds) => {
                    setSelectedMemberIds(nextIds);
                    if (nextIds.length > 0 && localError) {
                      setLocalError('');
                    }
                  }}
                  maxSelections={4}
                  disabled={isSubmitting}
                  placeholder="Type to search member..."
                  ariaLabel="Search and assign members for new task"
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="new-task-title" className="form-label">
                Task Name <span className="required-mark">*</span>
              </label>
              <input
                id="new-task-title"
                type="text"
                className="form-input modal-input"
                placeholder="e.g. Deployment verification checklist"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={160}
                disabled={isSubmitting}
                required
              />
            </div>

            <div className="modal-grid">
              <div className="form-group">
                <label htmlFor="new-task-batch" className="form-label">
                  Batch <span className="required-mark">*</span>
                </label>
                <input
                  id="new-task-batch"
                  type="text"
                  list="batch-options-list"
                  className="form-input modal-input"
                  value={batch}
                  onChange={(event) => setBatch(event.target.value)}
                  maxLength={40}
                  disabled={isSubmitting}
                  required
                />
                <datalist id="batch-options-list">
                  {batchOptions.map((option) => (
                    <option key={option} value={option} />
                  ))}
                </datalist>
              </div>

              <div className="form-group">
                <label htmlFor="new-task-stage" className="form-label">
                  Phase / Stage <span className="required-mark">*</span>
                </label>
                <input
                  id="new-task-stage"
                  type="text"
                  list="stage-options-list"
                  className="form-input modal-input"
                  value={stage}
                  onChange={(event) => setStage(event.target.value)}
                  maxLength={80}
                  disabled={isSubmitting}
                  required
                />
                <datalist id="stage-options-list">
                  {stageOptions.map((option) => (
                    <option key={option} value={option} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="modal-grid modal-grid-three">
              <div className="form-group">
                <label htmlFor="new-task-start" className="form-label">
                  Start Date (IST) <span className="required-mark">*</span>
                </label>
                <input
                  id="new-task-start"
                  type="date"
                  className="form-input modal-input"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                  disabled={isSubmitting}
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="new-task-end" className="form-label">
                  End Date (IST) <span className="required-mark">*</span>
                </label>
                <input
                  id="new-task-end"
                  type="date"
                  className="form-input modal-input"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(event) => setEndDate(event.target.value)}
                  disabled={isSubmitting}
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label">Duration (Auto)</label>
                <div className="modal-readonly-field">
                  {durationPreview ? durationPreview.label : 'Invalid range'}
                </div>
              </div>
            </div>

            <div className="modal-grid">
              <div className="form-group">
                <label htmlFor="new-task-deps" className="form-label">
                  Dependencies (optional)
                </label>
                <input
                  id="new-task-deps"
                  type="text"
                  className="form-input modal-input"
                  placeholder="e.g. F1, F2 (or leave blank)"
                  value={dependencies}
                  onChange={(event) => setDependencies(event.target.value)}
                  disabled={isSubmitting}
                />
                <span className="modal-field-hint">
                  Comma-separated existing Task IDs (or &ldquo;all&rdquo;).
                </span>
              </div>

              <div className="form-group">
                <label htmlFor="new-task-milestone" className="form-label">
                  Milestone Tag (optional)
                </label>
                <input
                  id="new-task-milestone"
                  type="text"
                  className="form-input modal-input"
                  placeholder="e.g. GATE, DEMO"
                  value={milestone}
                  onChange={(event) => setMilestone(event.target.value)}
                  maxLength={32}
                  disabled={isSubmitting}
                />
              </div>
            </div>

            <div className="modal-status-notice">
              <span>Initial Status:</span>
              <span className="status-badge status-badge-pending">Pending</span>
              <span className="modal-field-hint">
                Owner cannot directly create tasks in Review or Completed status.
              </span>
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
              {isSubmitting ? 'Creating Task...' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
