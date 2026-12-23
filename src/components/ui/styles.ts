/**
 * The shared surface and control classes: the component style guide (November 2026) in one
 * place, so a retailer filter, a warning and a row action can't drift back into looking alike.
 *
 *   Panels   -- one 1px #393939 edge, a 6px corner, the #1F1F1F surface.
 *   Controls -- a 4px corner. Fields and outlined buttons get the #646464 edge; the primary
 *               confirmation is the only filled red button.
 *   Pills    -- switches, small counts and dots only. A status is a dot and a word.
 *   Type     -- page titles 24px/700, section titles 20px/700, controls 14px, metadata 12px,
 *               sentence case throughout (no uppercase labels, nothing under 12px).
 *   Focus    -- the global 2px warm-white ring in globals.css. Nothing here turns it off.
 *   Motion   -- boxed buttons press down 1px; a filter's underline grows when it's chosen;
 *               the nav's draws in on arrival. All behind `motion-safe:` (globals.css).
 *
 * Strings rather than components because most of these dress native elements (button, a,
 * input, select) whose behaviour the call site owns, and a string composes with whatever
 * layout it needs (`w-full`, `min-h-11 sm:min-h-0`, a margin) without a prop for each.
 *
 * DON'T append a class that sets something a constant already sets -- padding, text size,
 * weight, corner, colour. Tailwind doesn't dedupe, and which one wins is decided by the
 * stylesheet's order, not the string's. Need another size? Use the _SM variant, or write the
 * classes out. Display (`inline-flex`, `block`) is left to the caller for the same reason.
 *
 * No "use client": the dashboard and admin pages are server components and import these as
 * values.
 */

// ---------------------------------------------------------------------------------------------
// Type

/** A page's one h1: 24px / 700. */
export const PAGE_TITLE = "text-2xl font-bold tracking-tight text-white";

/**
 * The site's one width: every page's <main>, and the header and footer (site-shell.tsx), so
 * the logo, the page's own edge and the footer all line up and nothing jumps from page to
 * page. Wide enough for the admin profiles table to show every column beside its member list.
 *
 * Lists, tables and card grids use all of it. What reads badly that wide keeps a measure of
 * its own inside it, at the page's left edge: paragraphs (max-w-2xl), forms (max-w-4xl), a
 * charge, claim or request page (max-w-4xl), the privacy policy and terms. Sign-in and
 * not-a-member stay centred cards.
 */
export const PAGE_WIDTH = "max-w-[100rem]";

/** Every signed-in page's <main>, so each one starts at the same height under the menu. */
export const MEMBER_PAGE = `mx-auto ${PAGE_WIDTH} px-5 py-8 sm:py-10`;

/** A section's h2: 20px / 700. */
export const SECTION_TITLE =
  "flex items-center gap-2.5 text-xl font-bold tracking-tight text-white";

/** A field's label: 12px metadata. */
export const LABEL = "mb-1 block text-xs font-medium text-[var(--color-muted)]";

// ---------------------------------------------------------------------------------------------
// Surfaces

/** A panel: one 1px edge, a 6px corner, the surface fill. Padding is the caller's. */
export const PANEL = "rounded-panel border border-[var(--color-edge)] bg-[var(--color-surface)]";

/**
 * What a page's list is on, column labels and all: lighter than the page, so its heading stands
 * apart from its rows. On a phone it runs to the screen's edges. Its space above is set here, so
 * every list is as far below its heading.
 *
 * `clip`, never `hidden`: that would keep the labels from sticking to the page.
 */
export const LIST = "-mx-5 mt-3 overflow-clip bg-[var(--color-surface)] sm:mx-0 sm:rounded-panel";

/** How far in everything on a LIST starts. */
export const LIST_PAD = "px-5 sm:px-4";

const LINE =
  "after:pointer-events-none after:absolute after:inset-x-5 after:bottom-0 after:h-px after:bg-[var(--color-edge)] sm:after:inset-x-4";

/** The line under each row of a LIST but its last: on the <li>, or on the row directly in one. */
export const LIST_LINE = `relative ${LINE} [:is(ul,ol)>&]:last:after:hidden [li:last-child>&]:after:hidden`;

/**
 * A row of a LIST. One that opens something has a button covering it (`after:absolute
 * after:inset-0`), and any other control in it sits above that (`relative z-10`). Height is the
 * caller's.
 */
export const LIST_ROW = `flex items-center gap-x-3 text-sm transition-colors ${LIST_PAD} ${LIST_LINE}`;
export const LIST_ROW_OFF = "hover:bg-[var(--color-elevated)]/60";
/** Its panel is open, or it's ticked. */
export const LIST_ROW_ON = "bg-[var(--color-elevated)]";

const HEAD = `items-center text-xs font-semibold text-[var(--color-muted)] relative lg:sticky lg:top-17 lg:z-15 ${LIST_PAD} ${LINE}`;

/**
 * The column labels of a list laid out as a table, first on its LIST: 12px semibold, sentence
 * case, muted. Keep amount columns right-aligned and their figures `tabular-nums`.
 *
 * From `lg`, where there are columns to label, it stays under the site's header (69px, so 68
 * leaves no gap) until its LIST ends. Display and height are the caller's.
 */
export const LIST_HEAD = `${HEAD} lg:bg-[var(--color-surface)]`;
/** One set of labels over several LISTs, on the page above them. */
export const LISTS_HEAD = `${HEAD} lg:bg-[var(--color-ink)]`;

/** LIST_HEAD for a real table's <thead>, and its rows. Browsers make every `th` bold. */
export const TABLE_HEAD =
  "text-xs text-[var(--color-muted)] lg:sticky lg:top-17 lg:z-15 lg:bg-[var(--color-surface)] [&_th]:font-semibold";
export const TABLE_ROW = `relative ${LINE} [tbody>&]:last:after:hidden [&>:first-child]:pl-5 sm:[&>:first-child]:pl-4 [&>:last-child]:pr-5 sm:[&>:last-child]:pr-4`;

// ---------------------------------------------------------------------------------------------
// Fields

/**
 * Text inputs, selects and textareas. The #646464 edge makes the box findable; focus is the
 * global warm-white ring. 16px text below `sm`, because iOS zooms the page into any field
 * smaller than that on focus; 14px from `sm` up. Width is the caller's.
 */
export const FIELD =
  "rounded-control border border-[var(--color-edge-strong)] bg-[var(--color-ink)] px-3 py-2 text-base text-[var(--color-fg)] placeholder:text-[var(--color-muted)]/60 disabled:opacity-60 sm:text-sm";

/** A field inside a dense row: the same edge, focus and type, with less padding. */
export const FIELD_SM =
  "rounded-control border border-[var(--color-edge-strong)] bg-[var(--color-ink)] px-2 py-1 text-base text-[var(--color-fg)] placeholder:text-[var(--color-muted)]/60 disabled:opacity-60 sm:text-sm";

// ---------------------------------------------------------------------------------------------
// Buttons

/**
 * The primary confirmation -- Save, Confirm, Send -- and the one filled Okie-red button in any
 * form or dialog.
 */
export const BUTTON_PRIMARY =
  "rounded-control bg-[var(--color-brand)] px-4 py-2 text-sm font-semibold text-[var(--color-on-brand)] transition hover:bg-[var(--color-brand-dark)] motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60";

/**
 * Every other boxed button: Cancel, row actions like Edit, and the tools that open an editor
 * (New raffle, Arrange sets, Add products). Outlined and never filled, so the red button stays
 * the one answer to "what does this form want me to press".
 */
export const BUTTON_OUTLINE =
  "rounded-control border border-[var(--color-edge-strong)] px-4 py-2 text-sm font-semibold text-[var(--color-fg)] transition hover:bg-[var(--color-elevated)] hover:text-white motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60";

/** BUTTON_OUTLINE for a dense row: Edit on a profile, Show app password, Test. */
export const BUTTON_OUTLINE_SM =
  "rounded-control border border-[var(--color-edge-strong)] px-3 py-1.5 text-sm font-semibold text-[var(--color-fg)] transition hover:bg-[var(--color-elevated)] hover:text-white motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60";

/**
 * A destructive action that's already behind a confirmation step: outlined like the rest,
 * with the warning in the word and the edge rather than a red fill that would read as "go".
 */
export const BUTTON_DANGER =
  "rounded-control border border-[var(--color-brand)]/60 px-4 py-2 text-sm font-semibold text-[var(--color-fg)] transition hover:bg-[var(--color-brand)]/15 hover:text-white motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60";

/** BUTTON_DANGER for a dense row, so it lines up with a BUTTON_OUTLINE_SM beside it. */
export const BUTTON_DANGER_SM =
  "rounded-control border border-[var(--color-brand)]/60 px-3 py-1.5 text-sm font-semibold text-[var(--color-fg)] transition hover:bg-[var(--color-brand)]/15 hover:text-white motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60";

/**
 * A text-only action -- Copy, Hide, Show more, Clear. Muted until hovered, with no box, so it
 * never competes with an outlined button beside it. Padding and touch height
 * (`min-h-11 sm:min-h-0`) are the caller's.
 */
export const BUTTON_QUIET =
  "rounded-control text-sm font-medium text-[var(--color-muted)] transition-colors hover:text-[var(--color-fg)] disabled:cursor-not-allowed disabled:opacity-40";

// ---------------------------------------------------------------------------------------------
// Filters and navigation

/** A row of filters -- retailers, a time range -- held in a quiet panel. Wraps when it must. */
export const FILTER_GROUP =
  "inline-flex max-w-full flex-wrap gap-1 rounded-panel border border-[var(--color-edge)] bg-[var(--color-surface)] p-1";

/**
 * One filter in a FILTER_GROUP. Pair with FILTER_ON or FILTER_OFF.
 *
 * Every filter carries the red underline; FILTER_OFF just squashes it to nothing. That way
 * choosing a filter can grow its underline out from the middle (and shrink the old one)
 * instead of the line blinking from one to the other.
 */
export const FILTER =
  "relative inline-flex min-h-11 items-center gap-2 rounded-control border px-3 py-1.5 text-sm transition-colors after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-[var(--color-brand)] motion-safe:after:transition-transform motion-safe:after:duration-200 motion-safe:after:ease-out-soft sm:min-h-0";

/** The selected filter: a solid neutral fill, a semibold name and a short red underline. */
export const FILTER_ON =
  "border-[var(--color-edge-strong)] bg-[var(--color-elevated)] font-semibold text-white";

export const FILTER_OFF =
  "border-transparent font-medium text-[var(--color-muted)] after:scale-x-0 hover:bg-[var(--color-elevated)]/60 hover:text-[var(--color-fg)]";

/**
 * One choice in a row of them, usually a retailer's logo: a filter above a list, or a choice in
 * a form. Pair with TILE_ON or TILE_OFF.
 */
export const TILE =
  "inline-flex h-12 min-w-16 shrink-0 items-center justify-center gap-2 rounded-control border px-4 text-sm font-semibold whitespace-nowrap transition-colors";
export const TILE_ON = "border-[var(--color-fg)] bg-[var(--color-elevated)] text-white";
export const TILE_OFF =
  "border-[var(--color-edge)] text-[var(--color-fg)] hover:border-[var(--color-edge-strong)] hover:bg-[var(--color-elevated)]";
/** A logo's height in one. */
export const TILE_LOGO = 26;

/** A page link in a nav row. Pair with NAV_LINK_ON (and aria-current="page") or NAV_LINK_OFF. */
export const NAV_LINK =
  "relative inline-flex min-h-11 items-center rounded-control px-3 py-2 text-sm font-medium transition-colors sm:min-h-0";

/**
 * The page you're on: white, with a small red bar under the label that draws in from the
 * middle as the page arrives.
 */
export const NAV_LINK_ON =
  "text-white after:absolute after:inset-x-3 after:bottom-1 after:h-0.5 after:rounded-full after:bg-[var(--color-brand)] motion-safe:after:animate-underline";

export const NAV_LINK_OFF =
  "text-[var(--color-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-fg)]";

// ---------------------------------------------------------------------------------------------
// Counts and statuses

/**
 * A small count: a nav badge, a tab's tally. One of the few pills left -- compact, bold,
 * tabular. Add the colours (COUNT_WARN, or your own) and any positioning.
 */
export const COUNT =
  "inline-flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full px-1 text-xs leading-none font-bold tabular-nums";

/** The amber count on anything waiting for an admin: pending changes, claimed payments. */
export const COUNT_WARN = `${COUNT} bg-[var(--color-warn)] text-[var(--color-ink)]`;

/**
 * What a status means. The DOT always carries the colour; the WORD takes it only where that
 * colour is readable at 12px -- amber, orange and green are, red isn't (globals.css), so a red
 * status is a red dot beside plain text.
 */
export type Tone = "good" | "warn" | "risk" | "brand" | "neutral";

/** A status: a 12px sentence-case word beside a coloured dot. Use <Status> where you can. */
export const STATUS = "inline-flex items-center gap-1.5 text-xs font-medium";

export const STATUS_TEXT: Record<Tone, string> = {
  good: "text-[var(--color-fg)]",
  warn: "text-[var(--color-warn)]",
  risk: "text-[var(--color-risk)]",
  brand: "text-[var(--color-fg)]",
  neutral: "text-[var(--color-muted)]",
};

export const STATUS_DOT: Record<Tone, string> = {
  good: "bg-[var(--color-good)]",
  warn: "bg-[var(--color-warn)]",
  risk: "bg-[var(--color-risk)]",
  brand: "bg-[var(--color-brand)]",
  neutral: "bg-[var(--color-muted)]",
};

/**
 * The dot itself, before its colour from STATUS_DOT. `inline-block` so it keeps its size
 * outside a flex parent too -- a bare span ignores width and height.
 */
export const DOT = "inline-block size-1.5 shrink-0 rounded-full";
