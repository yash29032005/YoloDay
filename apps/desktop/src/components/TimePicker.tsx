import { useEffect, useRef, useState } from 'react';
import { formatTaskTime } from '../api';

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const PERIODS = ['AM', 'PM'] as const;
const MINUTE_STEP = 5;
// Opening the picker on an all-day task starts here, ready to scroll.
const DEFAULT_TIME = '09:00';

function toHHmm(hour12: number, minute: number, period: 'AM' | 'PM'): string {
  let hour = hour12 % 12;
  if (period === 'PM') hour += 12;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** One scrollable dropdown column; the selected row is highlighted. */
function Column<T extends string | number>({
  items,
  selected,
  label,
  format,
  onSelect,
}: {
  items: readonly T[];
  selected: T;
  label: string;
  format: (item: T) => string;
  onSelect: (item: T) => void;
}) {
  const selectedRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'center' });
  }, []);
  return (
    <div className="time-col" role="listbox" aria-label={label}>
      {items.map((item) => (
        <button
          key={String(item)}
          type="button"
          role="option"
          aria-selected={item === selected}
          ref={item === selected ? selectedRef : undefined}
          className={`time-col-item${item === selected ? ' time-col-item-on' : ''}`}
          onClick={() => onSelect(item)}
        >
          {format(item)}
        </button>
      ))}
    </div>
  );
}

/**
 * Time selector for the task detail modal: click the time, hour /
 * minute / AM-PM columns drop down. No typing (WebKitGTK's native
 * time picker is unreliable). `value` is 'HH:mm', null = all day.
 */
export function TimePicker({ value, onChange }: {
  value: string | null;
  onChange: (time: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  // Keep an off-step minute (e.g. 6:37 from an integration) selectable
  // for this editing session instead of silently rounding it away.
  const [oddMinute] = useState(() => {
    const minute = value ? Number(value.slice(3, 5)) : 0;
    return minute % MINUTE_STEP === 0 ? null : minute;
  });
  const minutes = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP);
  if (oddMinute !== null) {
    minutes.push(oddMinute);
    minutes.sort((a, b) => a - b);
  }
  const shown = value ?? DEFAULT_TIME;
  const hour24 = Number(shown.slice(0, 2));
  const minute = Number(shown.slice(3, 5));
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const emit = (h: number, m: number, p: 'AM' | 'PM') => onChange(toHHmm(h, m, p));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    // Capture + stop, so Escape closes only the picker, not the modal.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  return (
    <span className="time-picker" ref={rootRef}>
      <button
        type="button"
        className="time-picker-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={value ? `Time ${formatTaskTime(value)}` : 'All day. Set a time'}
        onClick={() => {
          if (!open && value === null) onChange(DEFAULT_TIME);
          setOpen((v) => !v);
        }}
      >
        <span className={value ? 'time-picker-value' : 'muted'}>
          {value ? formatTaskTime(value) : 'All day'}
        </span>
        <span className="time-picker-chevron" aria-hidden="true">{open ? '⌃' : '⌄'}</span>
      </button>
      {value && (
        <button
          type="button"
          className="modal-clear"
          onClick={() => {
            onChange(null);
            setOpen(false);
          }}
        >
          Clear
        </button>
      )}
      {open && (
        <span className="time-popover">
          <Column
            items={HOURS}
            selected={hour12}
            label="Hour"
            format={(h) => String(h)}
            onSelect={(h) => emit(h, minute, period)}
          />
          <span className="time-colon" aria-hidden="true">:</span>
          <Column
            items={minutes}
            selected={minute}
            label="Minute"
            format={(m) => String(m).padStart(2, '0')}
            onSelect={(m) => emit(hour12, m, period)}
          />
          <Column
            items={PERIODS}
            selected={period}
            label="AM PM"
            format={(p) => p}
            onSelect={(p) => emit(hour12, minute, p)}
          />
        </span>
      )}
    </span>
  );
}
