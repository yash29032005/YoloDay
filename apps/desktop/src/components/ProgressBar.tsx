export function ProgressBar({ done, total, className = '' }: {
  done: number; total: number; className?: string;
}) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className={`progress${total === 0 ? ' progress-empty' : ''} ${className}`}
      role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}
      aria-label={`${done} of ${total} done`} title={`${done}/${total} done`}>
      <span className="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  );
}
