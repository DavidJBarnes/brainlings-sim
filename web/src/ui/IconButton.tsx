import type { ReactNode } from 'react';
import { Tip, type TipAlign, type TipSide } from './Tip';

/** Props for a big round icon button. */
export interface IconButtonProps {
  /** Short accessible label. */
  label: string;
  /** Popover text explaining what the button does. */
  tip: string;
  /** Popover side. */
  side?: TipSide;
  /** Popover alignment. */
  align?: TipAlign;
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
  /** Short visible caption under the button. */
  caption?: string;
}

/** A large, touch-friendly icon button with an explanatory popover. */
export function IconButton({
  label,
  tip,
  side = 'bottom',
  align = 'center',
  children,
  onClick,
  active = false,
  disabled = false,
  className = '',
  caption,
}: IconButtonProps) {
  const button = (
    <button
      type="button"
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
  return (
    <Tip text={tip} side={side} align={align}>
      {caption ? (
        <span className="flex flex-col items-center gap-1">
          {button}
          <span className="rounded-full bg-white/85 px-2 text-center text-xs font-bold leading-tight text-sky-950 shadow">
            {caption}
          </span>
        </span>
      ) : (
        button
      )}
    </Tip>
  );
}
