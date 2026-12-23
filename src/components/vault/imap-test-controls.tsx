"use client";

import { useActionState } from "react";
import { Status, StatusDot } from "@/components/ui/status";
import { BUTTON_OUTLINE_SM, STATUS, STATUS_TEXT, type Tone } from "@/components/ui/styles";
import { sweepEmailCredentials } from "@/lib/vault/admin-actions";
import type { ImapTestOutcome } from "@/lib/vault/imap-test";
import type { SweepResult } from "@/lib/vault/admin-actions";

/**
 * The operator's half of the app-password checker.
 *
 * Two controls, deliberately separate. `TestMailbox` answers "is THIS one broken" from the
 * row you are already looking at; `SweepMailboxes` answers "whose codes are going to fail
 * tonight", which is the question at 8pm on drop night and is not answerable by clicking
 * sixty buttons.
 *
 * Neither decrypts anything into the page. The password exists only inside the IMAP login
 * on the server -- unlike a reveal, there is nothing here to audit, because nothing comes
 * back but a verdict.
 */

/**
 * The result, as a dot and a word -- the style guide's status (components/ui/status.tsx).
 *
 * THREE STATES, NOT TWO. A green dot and a red one are the credential passing or failing,
 * but a cooldown and an unreachable mail server are neither -- they get a grey dot and muted
 * text, because a red mark beside "Unreachable" reads as "your password is wrong" and sends
 * somebody off to regenerate a credential that was fine. `verdict` carries that from the
 * server rather than being guessed from `ok`. A failure's word keeps the body colour beside
 * its red dot: red text is too dark to read at this size (globals.css).
 *
 * The full sentence moves to `title` and `aria-label`: it is what you want ONCE, and
 * rendering it inline pushed every control on the row sideways as results came in.
 */
function TestResult({ state }: { state: ImapTestOutcome }) {
  const tone: Tone = !state.verdict ? "neutral" : state.ok ? "good" : "brand";

  // The status classes rather than <Status>, so the live region and its label stay on the
  // element that holds the word.
  return (
    <span
      role="status"
      title={state.message}
      aria-label={state.message}
      className={`${STATUS} ${STATUS_TEXT[tone]}`}
    >
      <StatusDot tone={tone} />
      {state.label}
    </span>
  );
}

/**
 * A fixed slot for the result, so nothing moves.
 *
 * Rendered whether or not there is a result: appearing from nothing is what made the row
 * reflow, and reserving the width means the button beside it never shifts under the cursor.
 * It sits BEFORE the button and right-aligns into it, so the button itself stays flush with
 * the controls above it and the label grows leftwards into space that was already spoken for.
 */
const RESULT_SLOT = "inline-flex min-w-[5.5rem] items-center justify-end";

/** The slot on a phone, where the row has no width to spare: hung under the button instead. */
const RESULT_BELOW = "max-sm:absolute max-sm:top-full max-sm:right-0 max-sm:mt-0.5";

/**
 * OUTLINED, never tinted: a tool, so the style guide's 4px outline (BUTTON_OUTLINE_SM).
 *
 * The first version wore a brand tint, and `--color-brand` is #e30613 -- so a button whose
 * whole job is "check this" read as an error before it had been pressed. Red in this palette
 * means brand or danger; it belongs on a failed result's dot, not on the affordance beside it.
 *
 * `min-h-11` collapsing to `sm:min-h-0`, for a thumb. It used to copy the metrics of the reveal
 * button beside it on /admin/imap so the two matched heights; that one is plain text now, and
 * the row centres them instead.
 *
 * Never changes width: "Checking…" is wider than "Test", and a button that grows the instant
 * it is pressed moves out from under the pointer. Both labels share one grid cell with the
 * idle one hidden (see TestButton), so it is always as wide as the longer label -- in
 * whichever font the device has, where a fixed width had to guess.
 */
const TEST_BUTTON = `${BUTTON_OUTLINE_SM} inline-grid min-h-11 shrink-0 place-items-center sm:min-h-0`;

/**
 * The cell both of TestButton's labels sit in. The hidden one (`invisible`) still holds its
 * width but drops out of the button's accessible name.
 */
const LABEL_CELL = "col-start-1 row-start-1";

/**
 * Check one mailbox against its mail server.
 *
 * One component for both surfaces, with the action passed in -- the member's page hands it
 * `testOwnEmailCredential` and the operator's hands it `testEmailCredentialForAdmin`. Server
 * actions cross the boundary as props; `RevealAppPassword` beside it does the same thing.
 */
export function TestButton({
  email,
  action,
  resultBelow = false,
}: {
  email: string;
  action: (form: FormData) => Promise<ImapTestOutcome>;
  /** On a phone, the result goes under the button. The row leaves about 20px for it. */
  resultBelow?: boolean;
}) {
  const [state, formAction, pending] = useActionState(
    async (_previous: ImapTestOutcome | null, formData: FormData) => action(formData),
    null,
  );

  return (
    <form action={formAction} className="relative flex items-center justify-end gap-2">
      <input type="hidden" name="email" value={email} />
      <span className={`${RESULT_SLOT} ${resultBelow ? RESULT_BELOW : ""}`}>
        {state && !pending && <TestResult state={state} />}
      </span>
      <button type="submit" disabled={pending} className={TEST_BUTTON}>
        <span className={`${LABEL_CELL} ${pending ? "invisible" : ""}`}>Test</span>
        <span className={`${LABEL_CELL} ${pending ? "" : "invisible"}`}>Checking…</span>
      </button>
    </form>
  );
}

/**
 * Check every mailbox on file, or one member's.
 *
 * SLOW ON PURPOSE -- the action pauses between mailboxes, so a full sweep of sixty takes
 * the better part of a minute. Saying so up front is the difference between "it's working"
 * and "it's hung".
 */
export function SweepMailboxes({
  discordUserId,
  total,
}: {
  discordUserId?: string;
  total: number;
}) {
  const [state, formAction, pending] = useActionState(
    async (_previous: SweepResult | null, formData: FormData) => sweepEmailCredentials(formData),
    null,
  );

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {discordUserId && <input type="hidden" name="discordUserId" value={discordUserId} />}
      <button
        type="submit"
        disabled={pending}
        className={`${BUTTON_OUTLINE_SM} inline-flex min-h-11 items-center sm:min-h-0`}
      >
        {pending ? "Checking…" : `Test all ${total}`}
      </button>

      {pending && (
        <span className="text-xs text-[var(--color-muted)]">
          One at a time, with a pause between each — this takes a while on purpose, so the providers
          don&rsquo;t start throttling us before the drop.
        </span>
      )}

      {state && !pending && (
        <span role="status" className="text-xs text-[var(--color-muted)]">
          {!state.ok ? (
            state.error
          ) : (
            <>
              {/* Dot and word, the same as one row's result, so the colour is never the only
                  signal. */}
              <Status tone="good">{state.passed} working</Status>
              {state.failed.length > 0 && (
                <>
                  {" · "}
                  <Status tone="warn">{state.failed.length} failing</Status>
                  {`: ${state.failed.slice(0, 5).join(", ")}`}
                  {state.failed.length > 5 && ` and ${state.failed.length - 5} more`}
                </>
              )}
              {/* Counted apart from the failures: a mail server we couldn't reach says
                  nothing about the password, and listing it as broken would send the
                  operator chasing a member whose credential is fine. */}
              {state.unreachable > 0 && ` · ${state.unreachable} unreachable`}
              {state.skipped > 0 && ` · ${state.skipped} checked too recently`}
            </>
          )}
        </span>
      )}
    </form>
  );
}
