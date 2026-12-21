// Switch row button (Settings option rows).
export function Toggle({ label, value, disabled, onChange }: {
  label: string;
  value: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button type="button" role="switch" aria-checked={value} aria-label={label}
      className={value ? 'switch switch-on' : 'switch'}
      disabled={disabled}
      onClick={() => onChange(!value)}>
      <span className="switch-thumb" aria-hidden="true" />
    </button>
  );
}
