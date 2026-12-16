/**
 * An export link with the shape of its file picked right beside it: what AccountsExport,
 * ProfilesExport, AppPasswordsExport and a seller's ClaimsExport draw, each with choices of its
 * own.
 *
 * Drawn as one outlined tool -- BUTTON_OUTLINE_SM's edge, corner, type and neutral hover
 * (components/ui/styles.ts) -- with the select as a segment of it behind a divider. Each half
 * rounds its own outer corners rather than the box clipping them with overflow-hidden, which
 * also clipped the focus ring off both halves.
 *
 * Nothing here decides what may be exported: the route checks who is asking, and refuses a
 * shape it doesn't offer.
 */
export function ExportPicker({
  href,
  label,
  choice,
  choices,
  onChoose,
  selectLabel,
  title,
  mono = false,
  compact = false,
  download = true,
}: {
  /** The file itself, choice included. Null while there's nothing to export: the link is off. */
  href: string | null;
  label: string;
  choice: string;
  choices: readonly { key: string; label: string }[];
  onChoose: (key: string) => void;
  /** What the select is for, to a screen reader: "Accounts: line format". */
  selectLabel: string;
  /** What choosing does, on hover. */
  title: string;
  /** For choices that are text to be matched character for character. */
  mono?: boolean;
  /** The bulk bar's version: a phone-sized touch height, and a surface fill to sit on its tint. */
  compact?: boolean;
  /**
   * False where the route's refusals are sentences worth reading: with the attribute, the browser
   * shows one as a failed download. The file downloads either way, by its own header.
   */
  download?: boolean;
}) {
  const half =
    "inline-flex items-center rounded-l-control px-3 py-1.5 text-sm font-semibold text-[var(--color-fg)] " +
    (compact ? "min-h-11 sm:min-h-0 " : "");
  return (
    <span
      className={
        "inline-flex items-stretch rounded-control border border-[var(--color-edge-strong)] " +
        (compact ? "bg-[var(--color-surface)]" : "")
      }
    >
      {href === null ? (
        <button type="button" disabled className={`${half} cursor-not-allowed opacity-60`}>
          {label}
        </button>
      ) : (
        <a
          href={href}
          // Plain anchor, not a Link: this is a file, not a route transition.
          download={download || undefined}
          className={`${half} transition-colors hover:bg-[var(--color-elevated)] hover:text-white`}
        >
          {label}
        </a>
      )}
      {/* A field, so 16px on a phone like every other (FIELD). */}
      <select
        aria-label={selectLabel}
        title={title}
        value={choice}
        onChange={(event) => onChoose(event.currentTarget.value)}
        className={
          "rounded-r-control border-l border-[var(--color-edge-strong)] bg-[var(--color-ink)] px-2 text-base font-medium text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)] focus:text-[var(--color-fg)] sm:text-sm " +
          (mono ? "font-mono" : "")
        }
      >
        {choices.map(({ key, label: name }) => (
          <option key={key} value={key}>
            {name}
          </option>
        ))}
      </select>
    </span>
  );
}
