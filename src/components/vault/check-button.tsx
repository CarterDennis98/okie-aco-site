"use client";

import { useActionState } from "react";
import { StatusDot } from "@/components/ui/status";
import { BUTTON_OUTLINE_SM, STATUS, STATUS_TEXT, type Tone } from "@/components/ui/styles";
import { testOwnEmailCredential } from "@/lib/vault/actions";
import type { ImapTestOutcome } from "@/lib/vault/imap-test";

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
 * The full sentence moves to the tooltip and `aria-label`: it is what you want ONCE, and
 * rendering it inline pushed every control on the row sideways as results came in.
 */
function CheckResult({ state }: { state: ImapTestOutcome }) {
  const tone: Tone = !state.verdict ? "neutral" : state.ok ? "good" : "brand";

  // The status classes rather than <Status>, so the live region and its label stay on the
  // element that holds the word.
  return (
    <span
      role="status"
      data-tip={state.message}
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
 * On a phone the row leaves about 20px for it, so there it hangs under the button.
 */
const RESULT_SLOT =
  "inline-flex min-w-[5.5rem] items-center justify-end max-sm:absolute max-sm:top-full max-sm:right-0 max-sm:mt-0.5";

/**
 * OUTLINED, never tinted: a tool, so the style guide's 4px outline (BUTTON_OUTLINE_SM).
 *
 * The first version wore a brand tint, and `--color-brand` is #e30613 -- so a button whose
 * whole job is "check this" read as an error before it had been pressed. Red in this palette
 * means brand or danger; it belongs on a failed result's dot, not on the affordance beside it.
 *
 * Never changes width: "Checking…" is wider than "Check", and a button that grows the instant
 * it is pressed moves out from under the pointer. Both labels share one grid cell with the
 * idle one hidden (see CheckButton), so it is always as wide as the longer label -- in
 * whichever font the device has, where a fixed width had to guess.
 */
const CHECK_BUTTON = `${BUTTON_OUTLINE_SM} inline-grid min-h-11 shrink-0 place-items-center sm:min-h-0`;

/**
 * The cell both of CheckButton's labels sit in. The hidden one (`invisible`) still holds its
 * width but drops out of the button's accessible name.
 */
const LABEL_CELL = "col-start-1 row-start-1";

/**
 * Check one of the member's own app passwords against its mail server. Nothing is decrypted into
 * the page: only whether it signed in comes back.
 */
export function CheckButton({ email }: { email: string }) {
  const [state, formAction, pending] = useActionState(
    async (_previous: ImapTestOutcome | null, formData: FormData) =>
      testOwnEmailCredential(formData),
    null,
  );

  return (
    <form action={formAction} className="relative flex items-center justify-end gap-2">
      <input type="hidden" name="email" value={email} />
      <span className={RESULT_SLOT}>{state && !pending && <CheckResult state={state} />}</span>
      <button type="submit" disabled={pending} className={CHECK_BUTTON}>
        <span className={`${LABEL_CELL} ${pending ? "invisible" : ""}`}>Check</span>
        <span className={`${LABEL_CELL} ${pending ? "" : "invisible"}`}>Checking…</span>
      </button>
    </form>
  );
}
