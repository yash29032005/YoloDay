import { useCallback, useEffect, useRef, useState } from 'react';

export function InfoTip({ text }: { text: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; below: boolean } | null>(null);

  const show = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.min(260, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8));
    const below = rect.top < 110;
    setPos({ left, top: below ? rect.bottom + 8 : rect.top - 8, below });
  }, []);
  const hide = useCallback(() => setPos(null), []);

  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [pos, hide]);

  return (
    <>
      <button
        ref={ref}
        type="button"
        className="info-tip"
        aria-label={text}
        aria-expanded={pos !== null}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => { e.stopPropagation(); if (pos) hide(); else show(); }}
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="8" r="1" fill="currentColor" stroke="none" />
          <path d="M12 11v6" />
        </svg>
      </button>
      {pos && (
        <span
          role="tooltip"
          className="info-tip-bubble"
          style={{
            left: pos.left,
            top: pos.top,
            transform: pos.below ? 'none' : 'translateY(-100%)',
          }}
        >
          {text}
        </span>
      )}
    </>
  );
}
