"use client";

import { useActionState, useState } from "react";
import type {
  VaultLoginSummary,
  VaultProfileDetail,
  VaultProfileSummary,
} from "@/db/queries/vault";
import { listNames, plural, relativeTime } from "@/lib/format";
import {
  siteMembership,
  siteProfilesPerAccount,
  siteStyle,
  siteTakesRaffleLogins,
} from "@/lib/sites";
import { raffleLoginsForBot } from "@/lib/vault/bot-split";
import { EMPTY_ADDRESS_BOOK, type AddressBook } from "@/lib/vault/address-book";
import { errorDetail } from "@/lib/vault/profile-errors";
import {
  deleteProfiles,
  loadProfileForEdit,
  revealOwnAppPassword,
  setProfileActive,
  setProfilesActive,
  type ActionResult,
} from "@/lib/vault/actions";
import { SiteChip } from "@/components/site-chip";
import { LeadDot, Status, StatusDot } from "@/components/ui/status";
import {
  BUTTON_DANGER,
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  PANEL,
  STATUS,
  STATUS_TEXT,
  type Tone,
} from "@/components/ui/styles";
import { FailureChip } from "@/components/vault/failure-flag";
import {
  ACTIVITY_SINCE_LABEL,
  ActivityCount,
  ProfileHistoryPanel,
} from "@/components/vault/profile-activity";
import { FAILURE_ROW_ACCENT } from "@/components/vault/failure-styles";
import { RemoveLogin } from "@/components/vault/login-manager";
import { ProfileArranger } from "@/components/vault/profile-arranger";
import { ProfileForm } from "@/components/vault/profile-form";
import { RaffleLogins } from "@/components/vault/raffle-logins";
import { RevealAppPassword } from "@/components/vault/reveal-app-password";

/**
 * One retailer's profiles, with add / edit / enable / remove, reorder (ProfileArranger), and
 * an AYCD export of the member's own profiles (api/vault/export).
 *
 * Above them, any of the member's logins here that have no profile behind them -- every
 * Costco login saved before Costco took full profiles. Each is finished with "Add address
 * & card", which opens the profile form on that login, or removed. See UnfinishedLogins.
 *
 * Where several profiles can share an account (Topps), a row also offers "Add another card":
 * the same form, filled in from that profile but for the card. See lib/vault/shared-login.ts.
 *
 * Where the retailer has raffles (Target), its raffle-only profiles follow the full ones: logins
 * entered in raffles and nothing else. See RaffleLogins.
 *
 * The edit form fetches the full profile on demand rather than the page shipping every
 * field for every profile up front -- a member with 90 profiles would otherwise send a
 * large payload of addresses to the browser to render a list that shows five columns.
 */

/**
 * The tooltip on a green tick.
 *
 * A date when there is one, and a plain "up to date" when there isn't -- an imported
 * profile has nothing confirmed because it has no change history, not because something is
 * unknown, and "Confirmed never" would be worse than saying nothing precise.
 */
function confirmedLabel(confirmedAt: Date | null): string {
  return confirmedAt ? `Confirmed ${relativeTime(confirmedAt)}` : "Up to date";
}

/**
 * The form that's open, if one is. One at a time: opening another closes it, and its unsaved
 * typing goes with it.
 */
type OpenForm =
  | { kind: "add" }
  | { kind: "edit"; profile: VaultProfileDetail }
  /** Another card on the account this profile is on. */
  | { kind: "copy"; from: VaultProfileDetail }
  /** A login with no profile behind it, being finished into one. */
  | { kind: "finish"; login: VaultLoginSummary };

function Toggle({ profile }: { profile: VaultProfileSummary }) {
  // useActionState rather than a bare form action: these return an ActionResult, and a
  // failure ("profile not found" after it was removed in another tab) should say so
  // rather than look like a click that did nothing.
  const [state, formAction, pending] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => setProfileActive(formData),
    null,
  );

  return (
    <form action={formAction} title={state && !state.ok ? state.error : undefined}>
      <input type="hidden" name="profileId" value={profile.id} />
      <input type="hidden" name="active" value={profile.active ? "false" : "true"} />
      {/* The pill stays 20px tall; the BUTTON around it is 44 on touch, pulled back with
          a negative margin so the row height is unchanged. A 36x20 switch is a coin-flip
          to hit with a thumb, and hitting it wrong toggles a profile mid-drop. */}
      <button
        type="submit"
        disabled={pending}
        aria-label={profile.active ? `Disable ${profile.name}` : `Enable ${profile.name}`}
        title={profile.active ? "Disable for this site" : "Enable for this site"}
        className="-my-3 flex min-h-11 shrink-0 items-center disabled:opacity-50 sm:my-0 sm:min-h-0"
      >
        <span
          className={
            "relative block h-5 w-9 rounded-full transition-colors " +
            (profile.active ? "bg-[var(--color-brand)]" : "bg-[var(--color-elevated)]")
          }
        >
          <span
            className={
              "absolute top-0.5 size-4 rounded-full bg-white motion-safe:transition-[left] motion-safe:duration-200 motion-safe:ease-out-soft " +
              (profile.active ? "left-[1.125rem]" : "left-0.5")
            }
          />
        </span>
      </button>
    </form>
  );
}

/**
 * How many profile rows are visible before the list starts scrolling.
 *
 * Also clamped to a share of the viewport below, because a row count alone produced a
 * box taller than the screen -- you scrolled the page for two screens before the list's
 * own scrollbar even engaged, which defeats the point of capping it.
 */
const VISIBLE_ROWS = 10;
/**
 * Approximate rendered height of one row, in rem: two text lines, the reveal control,
 * and the row padding. Only ever sizes the scroll box, so being a little out shows 24
 * or 26 rows rather than breaking anything.
 */
const ROW_REM = 5.75;
/** Upper bound as a share of the window, so the scroll always starts on screen. */
const VIEWPORT_SHARE = "55vh";

/**
 * A chip whose meaning lives in a `title` attribute is a chip that explains nothing on a
 * phone -- there is no hover on touch, and these carry real information: which profiles
 * share a card, and why one is on the backup bot.
 *
 * Tapping toggles the explanation inline (`basis-full` puts it on its own line inside the
 * wrapping flex, so it never squeezes the name). The title stays for mouse users, who
 * lose nothing.
 *
 * Drawn as a status -- a dot in the tone's colour and a 12px word -- like everything else on
 * the row that reports a state (components/ui/status.tsx). It used to be a small pill, the
 * shape the retailer filters and the row's buttons had too; being a button is what still
 * lets it explain itself.
 */
function HintChip({ label, detail, tone }: { label: string; detail: string; tone: Tone }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={detail}
        className={`${STATUS} ${STATUS_TEXT[tone]} min-h-6 transition-colors hover:text-white`}
      >
        <StatusDot tone={tone} />
        {label}
      </button>
      {open && (
        <span className="basis-full text-xs leading-snug font-normal text-[var(--color-muted)] motion-safe:animate-fade-in">
          {detail}
        </span>
      )}
    </>
  );
}

function ProfileRow({
  profile,
  onEdit,
  onAddCard,
  onBackup,
  selected,
  onSelect,
}: {
  profile: VaultProfileSummary;
  onEdit: (id: string) => void;
  /** Where its account has room for another profile. Nothing is offered otherwise. */
  onAddCard?: (id: string) => void;
  /** Sits past the retailer's soft cap, so it runs on the backup bot. */
  onBackup: boolean;
  selected: boolean;
  onSelect: (checked: boolean) => void;
}) {
  const membership = siteMembership(profile.siteKey);
  const sharesLogins = siteProfilesPerAccount(profile.siteKey) > 1;
  // The success/fail history under the row, opened from its count.
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyId = `history-${profile.id}`;

  return (
    <li
      className={
        "flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5 " +
        (selected ? "bg-[var(--color-brand)]/5 " : "") +
        // A runner's profile error takes the red bar a third failure does: both mean this
        // profile won't check out until its owner changes it.
        (profile.error
          ? FAILURE_ROW_ACCENT.high
          : profile.failures
            ? FAILURE_ROW_ACCENT[profile.failures.risk]
            : "")
      }
    >
      {/* Both controls sit in one fixed-height box so the checkbox and the toggle share a
          centre line, rather than each centring inside its own differently-sized cell.
          The box only has a fixed height from `sm` up -- below that each control grows its
          own 44px hit area and the shared centre line comes from items-center instead. */}
      <span className="flex shrink-0 items-center gap-2 sm:h-5 sm:gap-3">
        <label className="-my-3 flex min-h-11 items-center px-1 sm:my-0 sm:min-h-0 sm:px-0">
          <input
            type="checkbox"
            checked={selected}
            onChange={(e) => onSelect(e.currentTarget.checked)}
            aria-label={`Select ${profile.name}`}
            className="size-5 accent-[var(--color-brand)] sm:size-4"
          />
        </label>
        <Toggle profile={profile} />
      </span>

      <div className="min-w-0 flex-1">
        {/* Wraps: a long profile name plus three statuses does not fit on one line at 375px,
            and without wrapping they ran off the side of the row. 12px between items, twice
            a status's own dot-to-word gap, so each dot reads with the word after it rather
            than the one before. */}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm font-semibold text-white">
          <span className={profile.active ? "" : "text-[var(--color-muted)] line-through"}>
            {profile.name}
          </span>
          {/* Its record since failure tracking began, first after the name: what members asked
              to see at a glance. Opens the history below the row. See profile-activity.tsx. */}
          {profile.activity && (
            <ActivityCount
              activity={profile.activity}
              open={historyOpen}
              onToggle={() => setHistoryOpen((v) => !v)}
              controls={historyId}
            />
          )}
          {/* A runner flagged it: first of the problems, since it is the one that has already
              taken the profile out of the bot. Who and when on tap; the note is on its own
              line below, where it needn't be tapped for. See lib/vault/profile-errors.ts. */}
          {profile.error && (
            <HintChip label="Profile error" detail={errorDetail(profile.error)} tone="brand" />
          )}
          {profile.cardExpired && <Status tone="brand">Card expired</Status>}
          {/* Failed checkouts since it was last changed: orange, red at three. Beside the
              expired card because both say the same thing -- this profile needs its owner. */}
          {profile.failures && <FailureChip flag={profile.failures} />}
          {/* The answer to "did my change take effect". Saving here writes to the vault;
              it is in use once the operator has confirmed it, and until then this profile
              still checks out with its previous details.

              Pending wins over the tick when both are true: a profile with a confirmed
              history and a fresh edit waiting is pending, and showing a green tick beside
              it would say the opposite. */}
          {profile.pendingSince ? (
            <HintChip
              label="Pending confirmation"
              detail={`Edited ${relativeTime(profile.pendingSince)}. Until it's confirmed, this profile still checks out with its previous details.`}
              tone="warn"
            />
          ) : (
            // NOTHING PENDING is the test, not "has a confirmed change row". 1,268 of the
            // 1,287 real profiles came in through the AYCD import and have no
            // `vault_changes` row at all, so keying the tick off one would leave almost
            // every profile blank -- and the alternative, inventing a change row per
            // profile to backfill, would put events that never happened into an
            // append-only audit log. "Up to date" is the honest reading of no pending edit.
            //
            // A tick, not a status: most profiles are in this state most of the time, so a
            // dot and a word on every row would be noise. The eye should catch the amber
            // exception, not read a wall of green.
            <span
              title={confirmedLabel(profile.confirmedAt)}
              aria-label={confirmedLabel(profile.confirmedAt)}
              className="inline-flex items-center text-xs leading-none font-bold text-[var(--color-good)]"
            >
              ✓
            </span>
          )}
          {onBackup && (
            <HintChip
              label="Backup bot"
              detail="Past the main bot's profile cap for this retailer — still runs, just on the backup."
              tone="neutral"
            />
          )}
          {/* What the member ticked on the form -- Red Line Club on Mattel -- so a profile
              that should say so, and doesn't, is visible without opening it. */}
          {membership && profile.hasMembership && (
            <HintChip
              label={membership.short}
              detail={`You've marked this account as having ${membership.name}.`}
              tone="neutral"
            />
          )}
          {/* A status rather than a sentence per row: on real data almost half the Walmart
              profiles share a card, and a paragraph on each would drown the list. The
              explanation sits once above the list; the siblings are named on tap. */}
          {profile.sharesCardWith.length > 0 && (
            <HintChip
              label="Shared card"
              detail={`Same card as ${listNames(profile.sharesCardWith)}.`}
              tone="neutral"
            />
          )}
        </p>
        {/* Wraps on a phone, truncates on a wide screen. Truncating here cost the card and
            the city outright -- a long address ate the whole line -- and those are the two
            fields that tell one profile from another. `break-words` lets the address
            itself break, which also keeps this line from setting a min-content floor. */}
        <p className="mt-1 text-xs break-words text-[var(--color-muted)] sm:truncate">
          {profile.email} · {profile.cardLabel} · exp {profile.cardExpMonth}/
          {profile.cardExpYear.slice(-2)} · {profile.shipCity}, {profile.shipState}
        </p>
        {/* The runner's words, as they wrote them: what's wrong and what to change. */}
        {profile.error?.note && (
          <p className="mt-1 text-xs break-words text-[var(--color-fg)]">
            &ldquo;{profile.error.note}&rdquo;
          </p>
        )}
        <RevealAppPassword
          email={profile.email}
          mailbox={profile.mailbox}
          usesEmailCodes={siteStyle(profile.siteKey).usesEmailCodes !== false}
          action={revealOwnAppPassword}
          compact
        />
      </div>

      {/* Removal is deliberately only via the checkbox + "Remove selected" above. One
          stray click next to a toggle used to delete a profile and its retailer login
          with a single confirm; making it a two-step selection is the point.

          Outlined with a 4px corner at every size -- the style guide's row action, a shape
          nothing else on the row shares: the switch is a pill and the statuses are a dot and
          a word. It used to drop to bare text from `sm` up, where as a 21x16 text run it was
          both the smallest target in the row and the only one that didn't look tappable.
          44px tall on touch, pulled back with a negative margin so the row keeps its
          height.

          Where a profile can also be copied for another card, the two take a line of their own on
          a phone, which beside the name would squeeze it to nothing. "Add another card" is text
          only, so Edit stays the row's one box. */}
      <div
        className={
          "flex shrink-0 items-center justify-end gap-4 self-center " +
          (sharesLogins ? "basis-full sm:basis-auto" : "")
        }
      >
        {onAddCard && (
          <button
            type="button"
            onClick={() => onAddCard(profile.id)}
            aria-label={`Add another card on ${profile.name}’s account`}
            className={`${BUTTON_QUIET} -my-2 flex min-h-11 items-center sm:my-0 sm:min-h-0`}
          >
            Add another card
          </button>
        )}
        <button
          type="button"
          onClick={() => onEdit(profile.id)}
          className={`${BUTTON_OUTLINE_SM} -my-2 flex min-h-11 items-center sm:my-0 sm:min-h-0`}
        >
          Edit
        </button>
      </div>

      {historyOpen && profile.activity && (
        <ProfileHistoryPanel profileId={profile.id} activity={profile.activity} id={historyId} />
      )}
    </li>
  );
}

/**
 * Select-all, the bulk enable/disable, and the bulk remove.
 *
 * REMOVE is deliberately two clicks even when many rows are selected: it takes their
 * retailer logins with them and there is no undo, so the count is spelled out in the
 * confirmation rather than hidden behind a generic "Are you sure?".
 *
 * ENABLE and DISABLE are one click, on purpose. Nothing is destroyed and the same button
 * puts it back, so a confirmation step would only be friction -- and the whole point of
 * the bulk action is a member turning off twenty profiles before a drop they're sitting
 * out. Each button is shown only when some of the selection is actually in the other
 * state, so a click always does something.
 *
 * "Remove selected" has the red edge because it leads somewhere destructive; the one filled
 * red button is "Yes, remove", the confirmation itself, so the step that deletes is the step
 * that looks like the answer.
 */
function BulkBar({
  profiles,
  sharesLogins,
  selected,
  onToggleAll,
  onCleared,
}: {
  profiles: VaultProfileSummary[];
  /** Whether a login here can have other profiles on it, and so outlive the ones removed. */
  sharesLogins: boolean;
  selected: Set<string>;
  onToggleAll: (checked: boolean) => void;
  onCleared: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (_previous: ActionResult | null, formData: FormData) => {
      const result = await deleteProfiles(formData);
      if (result.ok) {
        setConfirming(false);
        onCleared();
      }
      return result;
    },
    null,
  );

  const [toggleState, toggleAction, togglePending] = useActionState(
    async (_previous: (ActionResult & { changed?: number }) | null, formData: FormData) => {
      const result = await setProfilesActive(formData);
      if (result.ok) onCleared();
      return result;
    },
    null,
  );

  const count = selected.size;
  const allSelected = count > 0 && count === profiles.length;

  // Counted from the CURRENT rows, so the buttons reflect what is really selected rather
  // than what was selected before the last toggle landed.
  const chosen = profiles.filter((p) => selected.has(p.id));
  const activeChosen = chosen.filter((p) => p.active).length;
  const inactiveChosen = chosen.length - activeChosen;

  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2 px-1">
      <label className="flex min-h-11 items-center gap-2 text-sm text-[var(--color-muted)] sm:min-h-0">
        <input
          type="checkbox"
          checked={allSelected}
          ref={(el) => {
            // Partial selection reads as neither on nor off.
            if (el) el.indeterminate = count > 0 && !allSelected;
          }}
          onChange={(e) => onToggleAll(e.currentTarget.checked)}
          className="size-4 accent-[var(--color-brand)]"
        />
        Select all
      </label>

      {count > 0 && <span className="text-xs text-[var(--color-fg)]">{count} selected</span>}

      {count > 0 && !confirming && (inactiveChosen > 0 || activeChosen > 0) && (
        <form action={toggleAction} className="flex flex-wrap items-center gap-2">
          {[...selected].map((id) => (
            <input key={id} type="hidden" name="profileId" value={id} />
          ))}
          {inactiveChosen > 0 && (
            <button
              type="submit"
              name="active"
              value="true"
              disabled={togglePending}
              className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
            >
              Enable {inactiveChosen}
            </button>
          )}
          {activeChosen > 0 && (
            <button
              type="submit"
              name="active"
              value="false"
              disabled={togglePending}
              className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
            >
              Disable {activeChosen}
            </button>
          )}
          {/* An error state: a red dot beside plain text, since red text is too dark to
              read at 12px (globals.css). */}
          {toggleState && !toggleState.ok && (
            <span role="alert" className={`${STATUS} ${STATUS_TEXT.brand}`}>
              <StatusDot tone="brand" />
              {toggleState.error}
            </span>
          )}
        </form>
      )}

      {count > 0 &&
        (confirming ? (
          <form action={formAction} className="flex flex-wrap items-center gap-2">
            {[...selected].map((id) => (
              <input key={id} type="hidden" name="profileId" value={id} />
            ))}
            <span className="text-xs text-[var(--color-muted)]">
              {state && !state.ok
                ? state.error
                : `Delete ${count} profile${count === 1 ? "" : "s"}${
                    sharesLogins
                      ? "? A login goes with the last profile on it."
                      : " and their logins?"
                  }`}
            </span>
            <button
              type="submit"
              disabled={pending}
              className={`${BUTTON_PRIMARY} inline-flex min-h-11 items-center sm:min-h-0`}
            >
              {pending ? "Removing…" : "Yes, remove"}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
            >
              Cancel
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className={`${BUTTON_DANGER} inline-flex min-h-11 items-center sm:min-h-0`}
          >
            Remove selected
          </button>
        ))}
    </div>
  );
}

/**
 * The member's logins here with no address or card behind them, and the way to finish each.
 *
 * Said before the profile list and in the warning colour, because these are rows the member
 * believes are signed up and are not: an account with no profile is in no export, so it is
 * never run. Costco members who signed up while Costco took a login only all start here --
 * nothing about their login changed, and without this they would find out at a drop.
 */
function UnfinishedLogins({
  label,
  logins,
  onFinish,
}: {
  label: string;
  logins: VaultLoginSummary[];
  onFinish: (login: VaultLoginSummary) => void;
}) {
  const one = logins.length === 1;
  // Said only when true: an imported login can arrive with no password, and the form asks
  // for one there.
  const credentialsSaved = logins.every((login) => login.hasPassword);

  return (
    <div className="mb-4 rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/10 px-4 py-3">
      <p className="text-sm text-[var(--color-fg)]">
        <strong className="font-semibold">
          Finish your {one ? "" : `${logins.length} `}
          {label} {one ? "login" : "logins"}.
        </strong>{" "}
        {one ? "It's" : "They're"} missing a shipping address and a card, so {one ? "it" : "they"}{" "}
        can&rsquo;t be checked out with until you add them.
        {credentialsSaved &&
          (one
            ? " The email and password are already saved."
            : " The emails and passwords are already saved.")}
      </p>
      <ul className="mt-2 divide-y divide-[var(--color-warn)]/20">
        {logins.map((login) => (
          <li key={login.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
            <span className="min-w-0 flex-1 text-sm font-medium break-all text-white">
              {login.email}
            </span>
            {/* Outlined, not red: it opens the profile form, and the filled red button is
                that form's own "Finish profile". */}
            <button
              type="button"
              onClick={() => onFinish(login)}
              className={`${BUTTON_OUTLINE_SM} inline-flex min-h-11 shrink-0 items-center sm:min-h-0`}
            >
              Add address &amp; card
            </button>
            <RemoveLogin login={login} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ProfileManager({
  siteKey,
  siteLogo,
  profiles,
  unfinished = [],
  raffleLogins = [],
  nextName,
  renumbered,
  addressBook = EMPTY_ADDRESS_BOOK,
}: {
  siteKey: string;
  siteLogo: string | null;
  profiles: VaultProfileSummary[];
  /** Their logins here with no profile behind them. See UnfinishedLogins. */
  unfinished?: VaultLoginSummary[];
  /** Their raffle-only logins here, where the retailer has raffles. See RaffleLogins. */
  raffleLogins?: VaultLoginSummary[];
  nextName: string;
  /** The name each position takes when the member reorders. See ProfileArranger. */
  renumbered: string[];
  /** Their saved addresses and cards, which every profile form here can fill from. */
  addressBook?: AddressBook;
}) {
  const [form, setForm] = useState<OpenForm | null>(null);
  const closeForm = () => setForm(null);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const style = siteStyle(siteKey);
  const activeCount = profiles.filter((p) => p.active).length;
  const sharedCardCount = profiles.filter((p) => p.sharesCardWith.length > 0).length;
  const pendingCount = profiles.filter((p) => p.pendingSince !== null).length;
  const flaggedCount = profiles.filter((p) => p.failures).length;
  const highRiskCount = profiles.filter((p) => p.failures?.risk === "high").length;
  // Flagged by a runner with an error: out of the bot until changed. See profile-errors.ts.
  const errorCount = profiles.filter((p) => p.error).length;
  // The retailer's record since failure tracking began, or null when no profile has one.
  const totals = profiles.some((p) => p.activity)
    ? profiles.reduce(
        (sum, p) => ({
          checkedOut: sum.checkedOut + (p.activity?.checkedOut ?? 0),
          cancelled: sum.cancelled + (p.activity?.cancelled ?? 0),
          failed: sum.failed + (p.activity?.failed ?? 0),
        }),
        { checkedOut: 0, cancelled: 0, failed: 0 },
      )
    : null;

  // Soft cap: the first N ACTIVE profiles run on the main bot, the rest on a backup.
  // Disabled profiles aren't running, so they don't hold a slot -- which means toggling
  // one off promotes the next in line, and the "Backup bot" statuses move accordingly. A
  // profile flagged with an error isn't running either, so it gives up its slot the same way
  // (the admin table and the exports count them like this too -- admin-vault.ts).
  const cap = style.profileSoftCap;
  const backupIds = new Set<string>();
  if (cap !== undefined) {
    let slot = 0;
    for (const profile of profiles) {
      if (!profile.active || profile.error) continue;
      slot += 1;
      if (slot > cap) backupIds.add(profile.id);
    }
  }
  const runningCount = profiles.filter((p) => p.active && !p.error).length;
  const onMain = cap === undefined ? runningCount : Math.min(runningCount, cap);
  // Raffle-only logins take the main bot's slots the running profiles leave, as the export
  // enters them (raffleLoginsForBot).
  const raffleBackupIds = new Set(
    raffleLoginsForBot(
      raffleLogins.filter((l) => l.active),
      runningCount,
      cap,
      "backup",
    ).map((l) => l.id),
  );

  // How many profiles each account has on it, where one can have several.
  const perLogin = siteProfilesPerAccount(siteKey);
  const onAccount = new Map<string, number>();
  for (const { email } of profiles) onAccount.set(email, (onAccount.get(email) ?? 0) + 1);

  /** Fetch a profile in full, then open a form on it. */
  async function openOn(id: string, open: (profile: VaultProfileDetail) => OpenForm) {
    setLoading(id);
    const detail = await loadProfileForEdit(id);
    setLoading(null);
    if (detail) setForm(open(detail));
  }

  return (
    <section className="mt-10">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        {/* Wraps: the retailer label plus "18 of 24 active · 5/5 on the main bot · 3 on
            backup" is wider than a 320px screen, and on one line it ran off the edge.

            The label is the drop cards' quiet SiteChip -- logo and name, no tinted pill. The
            filter row above already names the retailer, and a coloured lozenge here was one
            more small pill on a list where pills now mean switches and counts. */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <SiteChip site={siteKey} logo={siteLogo} />
          {/* 12px like the label beside it: both are metadata about the list below. */}
          <span className="text-xs text-[var(--color-muted)]">
            {activeCount} of {profiles.length} active
            {cap !== undefined && (
              <>
                {" · "}
                {onMain}/{cap} on the main bot
                {backupIds.size > 0 && ` · ${backupIds.size} on backup`}
              </>
            )}
            {perLogin > 1 &&
              onAccount.size > 0 &&
              ` · ${onAccount.size} ${plural(onAccount.size, "account")}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {profiles.length > 0 && (
            <button
              type="button"
              onClick={() => setExporting((v) => !v)}
              aria-expanded={exporting}
              className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
            >
              Export to AYCD
            </button>
          )}
          {/* Nothing to arrange with one. */}
          {profiles.length > 1 && (
            <ProfileArranger siteKey={siteKey} profiles={profiles} renumbered={renumbered} />
          )}
          <button
            type="button"
            onClick={() => setForm(form?.kind === "add" ? null : { kind: "add" })}
            className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
          >
            {form?.kind === "add" ? "Cancel" : "Add profile"}
          </button>
        </div>
      </header>

      {/* Before there is anything to list as well as after: it is how to set the first one up. */}
      {style.accountAdvice && (
        <p className="mb-4 max-w-2xl text-sm text-[var(--color-muted)]">{style.accountAdvice}</p>
      )}

      {/* A step before the download rather than a bare link: the file holds every full card
          number and security code on this retailer, in plain text, and that is worth one
          sentence before it lands in someone's Downloads folder. */}
      {exporting && (
        <div className={`${PANEL} mb-4 max-w-4xl p-5 motion-safe:animate-reveal`}>
          <p className="text-sm font-semibold text-white">Export to AYCD</p>
          <p className="mt-1 max-w-2xl text-sm text-[var(--color-muted)]">
            Downloads{" "}
            {profiles.length === 1
              ? `your ${style.label} profile`
              : `all ${profiles.length} of your ${style.label} profiles, enabled or not,`}{" "}
            as an AYCD profile file. It has your full card numbers and security codes in it, so keep
            it somewhere safe. Every export is logged.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <a
              href={`/api/vault/export?site=${encodeURIComponent(siteKey)}`}
              // Plain anchor, not a Link: this is a file download, not a route transition.
              download
              onClick={() => setExporting(false)}
              className={`${BUTTON_PRIMARY} inline-flex min-h-11 items-center sm:min-h-0`}
            >
              Download
            </a>
            <button
              type="button"
              onClick={() => setExporting(false)}
              className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {unfinished.length > 0 && (
        <UnfinishedLogins
          label={style.label}
          logins={unfinished}
          onFinish={(login) => setForm({ kind: "finish", login })}
        />
      )}

      {form?.kind === "finish" && (
        <div className="mb-4 max-w-4xl rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-surface)] p-5 motion-safe:animate-reveal">
          <p className="mb-4 text-sm font-semibold break-all text-white">
            Finishing {form.login.email}
          </p>
          {/* Keyed on the login for the reason the edit form below is keyed on the profile:
              finishing a second login while one is open must remount, not inherit. */}
          <ProfileForm
            key={form.login.id}
            siteKey={siteKey}
            login={form.login}
            nextName={nextName}
            siblings={profiles}
            addressBook={addressBook}
            onDone={closeForm}
          />
        </div>
      )}

      {form?.kind === "add" && (
        <div className={`${PANEL} mb-4 max-w-4xl p-5 motion-safe:animate-reveal`}>
          <ProfileForm
            siteKey={siteKey}
            nextName={nextName}
            siblings={profiles}
            addressBook={addressBook}
            onDone={closeForm}
          />
        </div>
      )}

      {form?.kind === "copy" && (
        <div className={`${PANEL} mb-4 max-w-4xl p-5 motion-safe:animate-reveal`}>
          <p className="text-sm font-semibold break-all text-white">
            Another card on {form.from.email}
          </p>
          <p className="mt-1 mb-4 text-xs text-[var(--color-muted)]">
            Everything is copied from {form.from.name} except its card. Enter the new one, and
            change anything else that&rsquo;s different.
          </p>
          {/* Keyed on the profile it copies, for the reason the edit form is keyed below. */}
          <ProfileForm
            key={form.from.id}
            siteKey={siteKey}
            template={form.from}
            nextName={nextName}
            siblings={profiles}
            addressBook={addressBook}
            onDone={closeForm}
          />
        </div>
      )}

      {form?.kind === "edit" && (
        <div className="mb-4 max-w-4xl rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-surface)] p-5 motion-safe:animate-reveal">
          <p className="mb-4 text-sm font-semibold text-white">Editing {form.profile.name}</p>
          {/* The runner's note again, where the fixing happens -- and the rule, since a save
              with nothing changed is the one thing that won't clear it. */}
          {form.profile.error && (
            <p className="-mt-2 mb-4 flex gap-2 text-xs text-[var(--color-muted)]">
              <LeadDot tone="brand" />
              <span>
                <span className="font-medium text-[var(--color-fg)]">
                  Flagged with a profile error
                  {form.profile.error.note ? `: “${form.profile.error.note}”` : "."}
                </span>{" "}
                Change what&rsquo;s wrong and save — a saved change clears it and puts this profile
                back in the bot. Saving it unchanged won&rsquo;t.
              </span>
            </p>
          )}
          {/* KEYED ON THE PROFILE ID, and it is load-bearing. Clicking Edit on a second row
              while one is already open swaps this prop, and without a key React keeps the
              same form instance: its `useState(profile?.firstName)` initialisers don't re-run
              and its uncontrolled inputs keep the DOM values they already had. The heading
              said "Editing carter - 4" over carter - 3's name, address and card expiry --
              and saving wrote them onto carter - 4. Remounting is what makes switching
              profiles cancel the open edit rather than inherit it. */}
          <ProfileForm
            key={form.profile.id}
            siteKey={siteKey}
            profile={form.profile}
            // Everything but the one being edited: its own name is not a collision.
            siblings={profiles.filter((p) => p.id !== form.profile.id)}
            addressBook={addressBook}
            onDone={closeForm}
          />
        </div>
      )}

      {profiles.length === 0 ? (
        <p className={`${PANEL} px-5 py-10 text-center text-sm text-[var(--color-muted)]`}>
          No profiles for {style.label} yet.
        </p>
      ) : (
        <>
          <BulkBar
            profiles={profiles}
            sharesLogins={perLogin > 1}
            selected={selected}
            onToggleAll={(checked) =>
              setSelected(checked ? new Set(profiles.map((p) => p.id)) : new Set())
            }
            onCleared={() => setSelected(new Set())}
          />
          {/* The retailer's record, totalled from the rows' counts, and how to see one
              profile's. First, because it is the one note that's about results rather than
              something to fix. */}
          {totals && (
            <p className="mb-2 max-w-4xl px-1 text-xs text-[var(--color-muted)]">
              Since {ACTIVITY_SINCE_LABEL} on these profiles:{" "}
              <span className="font-medium text-[var(--color-good)]">
                {totals.checkedOut} checked out
              </span>
              {" · "}
              <span className={totals.cancelled ? "font-medium text-[var(--color-risk)]" : ""}>
                {totals.cancelled} cancelled
              </span>
              {" · "}
              <span className={totals.failed ? "font-medium text-[var(--color-risk)]" : ""}>
                {totals.failed} failed
              </span>
              . Tap a profile&rsquo;s count for its history.
            </p>
          )}
          {/* First of the problems: a runner has already taken these out of the bot. The rows
              carry each note; this says what to do, once. */}
          {errorCount > 0 && (
            <p className="mb-2 max-w-4xl px-1 text-xs text-[var(--color-muted)]">
              <span aria-hidden className="text-[var(--color-brand)]">
                ⚠{" "}
              </span>
              <span className="font-semibold text-white">{errorCount}</span> of these profiles{" "}
              {errorCount === 1 ? "has" : "have"} been flagged with a profile error and{" "}
              {errorCount === 1 ? "is" : "are"} left out of the bot until you fix{" "}
              {errorCount === 1 ? "it" : "them"}. Edit {errorCount === 1 ? "it" : "each one"} as the
              note says and save — a saved change clears the error.
            </p>
          )}
          {/* Said once for the retailer, like the shared-card line below it. Members were
              asking in the channel whether an edit had taken effect; this is that answer
              without anyone having to ask. */}
          {pendingCount > 0 && (
            <p className="mb-2 max-w-4xl px-1 text-xs text-[var(--color-muted)]">
              <span aria-hidden>⏳ </span>
              <span className="font-medium text-[var(--color-warn)]">{pendingCount}</span> of these
              profiles {pendingCount === 1 ? "is" : "are"} pending confirmation. Until{" "}
              {pendingCount === 1
                ? "it's confirmed, it still checks out"
                : "they're confirmed, they still check out"}{" "}
              with the previous details — the tag becomes a{" "}
              <span className="font-bold text-[var(--color-good)]">✓</span> once we&rsquo;ve
              confirmed the change.
            </p>
          )}
          {/* Said once for the retailer, like the two notes either side of it: the rows' flags
              mark which profiles, and this says what to do -- the part a member acts on. */}
          {flaggedCount > 0 && (
            <p className="mb-2 max-w-4xl px-1 text-xs text-[var(--color-muted)]">
              <span aria-hidden className="text-[var(--color-risk)]">
                ⚠{" "}
              </span>
              <span className="font-medium text-[var(--color-risk)]">{flaggedCount}</span> of these
              profiles {flaggedCount === 1 ? "has" : "have"} had checkouts fail since{" "}
              {flaggedCount === 1 ? "it was" : "they were"} last changed
              {highRiskCount > 0 &&
                (flaggedCount === 1
                  ? " — three times or more"
                  : highRiskCount === flaggedCount
                    ? " — all of them three times or more"
                    : ` — ${highRiskCount} of them three times or more`)}
              . Check the card, billing address and login on each, and save: a saved change clears
              the flag. Tap a flag for what failed.
            </p>
          )}
          {/* Said once for the retailer, not once per row. The rows' statuses mark which
              profiles; this says why it matters, which is the part a member acts on. */}
          {sharedCardCount > 0 && (
            <p className="mb-2 max-w-4xl px-1 text-xs text-[var(--color-muted)]">
              <span aria-hidden>⚠ </span>
              {sharedCardCount} of these profiles share a card with another {style.label} profile.
              Reusing a card number across profiles on one retailer can increase the chance that
              orders fail — tap a{" "}
              <span className="font-medium text-[var(--color-fg)]">Shared card</span> to see which.
            </p>
          )}
          {/* Scrolls past VISIBLE_ROWS rather than running the page long: a member with
              700 Walmart profiles would otherwise make every section below this one
              unreachable. */}
          <ul
            className={
              `${PANEL} divide-y divide-[var(--color-edge)] ` +
              (profiles.length > VISIBLE_ROWS
                ? "overflow-y-auto overscroll-contain"
                : "overflow-hidden")
            }
            style={
              profiles.length > VISIBLE_ROWS
                ? { maxHeight: `min(${VISIBLE_ROWS * ROW_REM}rem, ${VIEWPORT_SHARE})` }
                : undefined
            }
          >
            {profiles.map((profile) => (
              <ProfileRow
                key={profile.id}
                profile={
                  loading === profile.id ? { ...profile, name: `${profile.name}…` } : profile
                }
                onEdit={(id) => openOn(id, (detail) => ({ kind: "edit", profile: detail }))}
                onAddCard={
                  onAccount.get(profile.email)! < perLogin
                    ? (id) => openOn(id, (detail) => ({ kind: "copy", from: detail }))
                    : undefined
                }
                onBackup={backupIds.has(profile.id)}
                selected={selected.has(profile.id)}
                onSelect={(checked) =>
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (checked) next.add(profile.id);
                    else next.delete(profile.id);
                    return next;
                  })
                }
              />
            ))}
          </ul>
        </>
      )}

      {siteTakesRaffleLogins(siteKey) && (
        <RaffleLogins
          siteKey={siteKey}
          logins={raffleLogins}
          backupIds={raffleBackupIds}
          hasFullProfile={profiles.length > 0}
        />
      )}
    </section>
  );
}
