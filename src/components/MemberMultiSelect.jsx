import { useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * Searchable multi-select for canonical team members.
 * - Case-insensitive partial-name search.
 * - Displays selected members as removable chips.
 * - Supports ArrowDown / ArrowUp / Enter / Escape / Backspace keyboard navigation.
 * - Never allows duplicate selections or arbitrary unregistered names.
 * - Preserves typed search text and selected IDs across background prop array refreshes.
 */
export default function MemberMultiSelect({
  options = [],
  selectedIds = [],
  onChange,
  maxSelections = 4,
  disabled = false,
  placeholder = 'Search team members...',
  ariaLabel = 'Search and select assigned members',
  compact = false,
}) {
  const [searchText, setSearchText] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const listboxId = useId();

  useEffect(() => {
    const handlePointerDown = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, []);

  const optionsById = useMemo(() => {
    const map = new Map();
    for (const option of options) {
      map.set(option.id, option);
    }
    return map;
  }, [options]);

  const selectedMembers = useMemo(
    () => selectedIds.map((id) => optionsById.get(id)).filter(Boolean),
    [selectedIds, optionsById]
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filteredOptions = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return options.filter((option) => {
      if (selectedSet.has(option.id)) return false;
      if (!query) return true;
      return option.name.toLowerCase().includes(query);
    });
  }, [options, selectedSet, searchText]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [searchText, filteredOptions.length]);

  const addMember = (member) => {
    if (disabled || !member) return;
    if (selectedSet.has(member.id)) return;
    if (selectedIds.length >= maxSelections) return;
    onChange([...selectedIds, member.id]);
    setSearchText('');
    setHighlightedIndex(0);
    setIsOpen(true);
    if (inputRef.current) {
      inputRef.current.focus();
    }
  };

  const removeMember = (memberId) => {
    if (disabled) return;
    onChange(selectedIds.filter((id) => id !== memberId));
  };

  const handleKeyDown = (event) => {
    if (disabled) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      if (filteredOptions.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % filteredOptions.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      if (filteredOptions.length > 0) {
        setHighlightedIndex(
          (prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length
        );
      }
      return;
    }

    if (event.key === 'Enter') {
      if (isOpen && filteredOptions.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        const candidate = filteredOptions[highlightedIndex] || filteredOptions[0];
        addMember(candidate);
      } else if (searchText.trim()) {
        event.preventDefault();
      }
      return;
    }

    if (event.key === 'Escape') {
      if (isOpen) {
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
      }
      return;
    }

    if (
      event.key === 'Backspace' &&
      !searchText &&
      selectedIds.length > 0
    ) {
      removeMember(selectedIds[selectedIds.length - 1]);
    }
  };

  const atMax = selectedIds.length >= maxSelections;

  return (
    <div
      ref={containerRef}
      className={`multi-select ${compact ? 'multi-select-compact' : ''} ${
        disabled ? 'is-disabled' : ''
      }`}
    >
      <div
        className="multi-select-control"
        onClick={() => {
          if (!disabled && inputRef.current) {
            inputRef.current.focus();
            setIsOpen(true);
          }
        }}
      >
        <div className="multi-select-chips">
          {selectedMembers.map((member) => (
            <span key={member.id} className="member-chip">
              <span>{member.name}</span>
              <button
                type="button"
                className="member-chip-remove"
                aria-label={`Remove ${member.name}`}
                disabled={disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  removeMember(member.id);
                }}
              >
                &times;
              </button>
            </span>
          ))}

          <input
            ref={inputRef}
            type="text"
            className="multi-select-input"
            value={searchText}
            disabled={disabled}
            placeholder={
              atMax
                ? `Max ${maxSelections} selected`
                : selectedMembers.length === 0
                  ? placeholder
                  : 'Add member...'
            }
            aria-label={ariaLabel}
            aria-autocomplete="list"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            role="combobox"
            onFocus={() => setIsOpen(true)}
            onChange={(event) => {
              setSearchText(event.target.value);
              setIsOpen(true);
            }}
            onKeyDown={handleKeyDown}
          />
        </div>
      </div>

      {isOpen && !disabled && (
        <ul
          id={listboxId}
          role="listbox"
          aria-multiselectable="true"
          className="multi-select-dropdown"
        >
          {atMax ? (
            <li className="multi-select-empty">
              Maximum of {maxSelections} members selected.
            </li>
          ) : filteredOptions.length === 0 ? (
            <li className="multi-select-empty">
              {options.length === selectedIds.length
                ? 'All 4 allowed members selected.'
                : 'No matching allowed member.'}
            </li>
          ) : (
            filteredOptions.map((option, index) => (
              <li
                key={option.id}
                role="option"
                aria-selected={false}
                className={`multi-select-option ${
                  index === highlightedIndex ? 'is-highlighted' : ''
                }`}
                onMouseEnter={() => setHighlightedIndex(index)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  addMember(option);
                }}
              >
                {option.name}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
