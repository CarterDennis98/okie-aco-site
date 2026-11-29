"use client";

import { useState } from "react";
import { flagLabel, type FailureFlag } from "@/lib/vault/failure-flags";
import { StatusDot } from "@/components/ui/status";
import { FAILURE_CHIP, FAILURE_TONE, failureDetail } from "@/components/vault/failure-styles";

/**
 * A failed-checkout flag on a profile, which explains itself on tap -- no hover on a phone, the
 * reason profile-manager's HintChip exists. The title stays for a mouse. Its looks are in
 * failure-styles.ts, shared with the pages that only show it.
 */
export function FailureChip({ flag }: { flag: FailureFlag }) {
  const [open, setOpen] = useState(false);
  const detail = failureDetail(flag);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={detail}
        className={`${FAILURE_CHIP[flag.risk]} transition-colors hover:text-white`}
      >
        <StatusDot tone={FAILURE_TONE[flag.risk]} />
        {flagLabel(flag)}
      </button>
      {open && (
        <span className="basis-full text-xs leading-snug font-normal text-[var(--color-muted)] motion-safe:animate-fade-in">
          {detail}
        </span>
      )}
    </>
  );
}
