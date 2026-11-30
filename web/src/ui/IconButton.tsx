import type { ReactNode } from 'react';

/** Props for a big round icon button. */
export interface IconButtonProps {
  /** Short tooltip and accessible label. */
  label: string;
  /** Icon content (emoji). */
  children: ReactNode;
  /** Click handler. */
  onClick?: () => void;
  /** Highlighted state. */
  active?: boolean;
  /** Disabled state. */
  disabled?: boolean;
  /** Extra classes. */
  className?: string;
}

/** A large, touch-friendly icon button with a tooltip. */
export function IconButton({
  label,
  children,
  onClick,
  active = false,
  disabled = false,
  className = '',
}: IconButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-14 w-14 items-center justify-center rounded-2xl text-3xl shadow-md transition active:scale-90 disabled:opacity-40 ${
        active ? 'bg-amber-300 ring-4 ring-amber-500' : 'bg-white/90 hover:bg-white'
      } ${className}`}
    >
      {children}
    </button>
  );
}
