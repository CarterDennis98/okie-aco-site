/**
 * On or off, for one thing in a list: a profile, a product, a raffle. The one switch.
 *
 * Light grey when it's on, not red: red is the page's one main button, and a list of red
 * switches read as a list of warnings.
 */
export function Switch({
  on,
  disabled = false,
  label,
  onChange,
}: {
  on: boolean;
  disabled?: boolean;
  /** Names what it switches, for a screen reader. */
  label: string;
  onChange: () => void;
}) {
  return (
    // 44px to hit, around a 36x20 pill.
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className="flex min-h-11 min-w-11 shrink-0 items-center justify-center disabled:opacity-50"
    >
      <span
        className={
          "relative block h-5 w-9 rounded-full transition-colors " +
          (on ? "bg-[var(--color-fg)]" : "bg-[var(--color-edge)]")
        }
      >
        <span
          className={
            "absolute top-0.5 size-4 rounded-full motion-safe:transition-[left] motion-safe:duration-200 motion-safe:ease-out-soft " +
            (on ? "left-[1.125rem] bg-[var(--color-ink)]" : "left-0.5 bg-[var(--color-muted)]")
          }
        />
      </span>
    </button>
  );
}
