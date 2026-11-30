import { useEffect, useRef, useState, type ReactNode } from 'react';

/** Where a tip bubble sits relative to its control. */
export type TipSide = 'top' | 'bottom';
/** Horizontal alignment of a tip bubble (keeps edge bubbles on screen). */
export type TipAlign = 'start' | 'center' | 'end';

/** How long a tip stays up after a touch. */
export const TOUCH_TIP_MS = 1500;

const ALIGN: Record<TipAlign, string> = {
  start: 'left-0',
  center: 'left-1/2 -translate-x-1/2',
  end: 'right-0',
};

/** Props for {@link Tip}. */
export interface TipProps {
  /** What the control does. */
  text: string;
  /** Bubble above or below the control. */
  side?: TipSide;
  /** Bubble alignment. */
  align?: TipAlign;
  /** Show the bubble briefly on touch (off for drive pads, which are pressed constantly). */
  onTouch?: boolean;
  /** The control. */
  children: ReactNode;
}

/** A popover that explains a control: on hover with a mouse, or briefly after a touch. */
export function Tip({ text, side = 'bottom', align = 'center', onTouch = true, children }: TipProps) {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <span
      className="group relative inline-flex"
      onPointerDown={(e) => {
        if (!onTouch || e.pointerType === 'mouse') return;
        if (timer.current) clearTimeout(timer.current);
        setOpen(true);
        timer.current = setTimeout(() => {
          setOpen(false);
        }, TOUCH_TIP_MS);
      }}
    >
      {children}
      <span
        role="tooltip"
        data-open={open}
        className={`pointer-events-none absolute z-50 w-max max-w-[15rem] rounded-xl bg-sky-950/90 px-3 py-1.5 text-center text-sm font-bold leading-snug text-white shadow-lg transition-opacity duration-150 ${
          side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
        } ${ALIGN[align]} ${open ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
      >
        {text}
      </span>
    </span>
  );
}
