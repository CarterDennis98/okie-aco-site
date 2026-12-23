"use client";

import { useRef } from "react";
import { profileCount } from "@/lib/vault/profile-status";
import { BUTTON_OUTLINE, BUTTON_OUTLINE_SM, BUTTON_PRIMARY, PANEL } from "@/components/ui/styles";

/**
 * One retailer's profiles as an AYCD file.
 *
 * A step before the download rather than a bare link: the file holds every full card number and
 * security code on this retailer, in plain text, and that is worth one sentence before it lands
 * in someone's Downloads folder.
 */
export function ExportProfiles({ siteKey, count }: { siteKey: string; count: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const tall = "inline-flex min-h-11 items-center sm:min-h-10";

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
      >
        Export to AYCD
      </button>
      <dialog
        ref={dialog}
        aria-label="Export to AYCD"
        className={`${PANEL} m-auto w-[min(26rem,calc(100vw-2rem))] p-5 text-[var(--color-fg)] backdrop:bg-black/60 sm:p-6`}
      >
        <h2 className="text-xl font-bold tracking-tight text-white">Export to AYCD</h2>
        <p className="mt-2 text-sm">
          The file has your full card numbers and security codes, so keep it private.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a
            href={`/api/vault/export?site=${encodeURIComponent(siteKey)}`}
            // A plain anchor, not a Link: this is a file, not a page.
            download
            onClick={() => dialog.current?.close()}
            className={`${BUTTON_PRIMARY} ${tall}`}
          >
            Download {profileCount(count)}
          </a>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className={`${BUTTON_OUTLINE} ${tall}`}
          >
            Cancel
          </button>
        </div>
      </dialog>
    </>
  );
}
