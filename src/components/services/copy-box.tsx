"use client";

import { useId, useState } from "react";
import { BUTTON_QUIET, FIELD, LABEL } from "@/components/ui/styles";

/** A list to take away: to read, copy, or save as a file. */
export function CopyBox({
  label,
  text,
  filename,
}: {
  label: string;
  text: string;
  filename: string;
}) {
  const id = useId();
  const [copied, setCopied] = useState(false);

  function copy() {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  function download() {
    const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Taller than the label's line to press, without making the row taller.
  const quiet = `${BUTTON_QUIET} -my-3 min-h-11 px-1 sm:-my-1 sm:min-h-0`;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        <div className="flex gap-3">
          <button type="button" onClick={copy} className={quiet}>
            {copied ? "Copied" : "Copy"}
          </button>
          <button type="button" onClick={download} className={quiet}>
            Download
          </button>
        </div>
      </div>
      <textarea
        id={id}
        readOnly
        rows={10}
        value={text}
        spellCheck={false}
        className={`${FIELD} w-full font-mono`}
      />
    </div>
  );
}
