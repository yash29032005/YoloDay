import type { ButtonHTMLAttributes } from 'react';

// Plain button; styling comes from className (add-btn, connect, …).
export function Button(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} />;
}
