import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from './Icon';

/* ---------- Buttons ---------- */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary';
  /** hero = 54 tall, big = 56 tall (lobby start). Default 48. */
  size?: 'default' | 'hero' | 'big';
};

export function Button({ variant = 'primary', size = 'default', className = '', ...rest }: ButtonProps) {
  const sizeClass = size === 'default' ? '' : ` il-btn--${size}`;
  return <button type="button" className={`il-btn il-btn--${variant}${sizeClass} ${className}`} {...rest} />;
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  icon: IconName;
  /** Required: icon-only buttons need a name. */
  label: string;
  tone?: 'default' | 'me';
};

export function IconButton({ icon, label, tone = 'default', className = '', ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      className={`il-icon-btn${tone === 'me' ? ' il-icon-btn--me' : ''} ${className}`}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  );
}

/* ---------- Chip (filter) ---------- */

export function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="il-chip" aria-pressed={selected} onClick={onClick}>
      {children}
    </button>
  );
}

/* ---------- Segmented control ---------- */

interface SegmentedProps<T extends string | number> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  disabled?: boolean;
}

/** Radio group with roving focus: arrows move and select, like native radios. */
export function Segmented<T extends string | number>({ label, options, value, onChange, disabled }: SegmentedProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = Math.max(0, options.findIndex((o) => o.value === value));

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step || disabled) return;
    e.preventDefault();
    const next = (current + step + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };

  return (
    <div className="il-seg" role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} onKeyDown={onKeyDown}>
      {options.map((o, i) => (
        <button
          key={String(o.value)}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          className="il-seg__opt"
          aria-checked={i === current}
          tabIndex={i === current ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- Switch ---------- */

export function Switch({
  checked,
  onChange,
  labelledBy,
  describedBy,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  labelledBy: string;
  describedBy?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="il-switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="il-switch__knob" />
    </button>
  );
}

/* ---------- Card ---------- */

export function Card({ children, className = '', onClick, ...rest }: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  'aria-label'?: string;
}) {
  if (onClick) {
    return (
      <button type="button" className={`il-card il-card--clickable ${className}`} onClick={onClick} {...rest}>
        {children}
      </button>
    );
  }
  return <div className={`il-card ${className}`} {...rest}>{children}</div>;
}

/* ---------- Avatar ---------- */

export type Player = 'me' | 'them';

export function Avatar({ name, player, size = 32 }: { name: string; player: Player; size?: number }) {
  return (
    <span
      className={`il-avatar il-avatar--${player}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      role="img"
      aria-label={name}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

export function AvatarStack({ players, size }: { players: { name: string; player: Player }[]; size?: number }) {
  return (
    <span className="il-avatar-stack">
      {players.map((p) => <Avatar key={p.name + p.player} {...p} size={size} />)}
    </span>
  );
}

/* ---------- Label ---------- */

export function Label({ children, as: Tag = 'p', id }: { children: ReactNode; as?: 'p' | 'h2' | 'h3' | 'span'; id?: string }) {
  return <Tag className="il-label" id={id}>{children}</Tag>;
}

/* ---------- Toast ---------- */

/**
 * One toast at a time, auto-hides after 1.8s (spec §2).
 * Render <ToastRegion> inside a position:relative container (the table).
 */
export function useToast() {
  const [message, setMessage] = useState<{ text: string; id: number } | null>(null);
  const timer = useRef<number>();
  const show = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    setMessage({ text, id: Date.now() });
    timer.current = window.setTimeout(() => setMessage(null), 1800);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return { message, show };
}

export function ToastRegion({ message }: { message: { text: string; id: number } | null }) {
  return (
    <div className="il-toast-region" aria-live="polite" role="status">
      {message && <div key={message.id} className="il-toast">{message.text}</div>}
    </div>
  );
}

/* ---------- Logo ---------- */

/** Two interlocking pieces, left in --me and right in --them, plus the wordmark. */
export function Logo() {
  return (
    <span className="il-logo">
      <svg viewBox="0 0 30 22" aria-hidden="true" focusable="false">
        <path d="M1 3h12v5a3 3 0 0 1 0 6v5H1z" fill="var(--me)" />
        <path d="M15 3h14v16H15v-5a3 3 0 0 0 0-6z" fill="var(--them)" />
      </svg>
      Interlock
    </span>
  );
}
