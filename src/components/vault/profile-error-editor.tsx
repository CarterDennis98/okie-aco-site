"use client";

import {
  createContext,
  startTransition,
  useContext,
  useEffect,
  useId,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { BUTTON_PRIMARY_SM, BUTTON_QUIET, FIELD_SM, PANEL } from "@/components/ui/styles";
import { count, plural } from "@/lib/format";
import { saveProfileErrors, type SaveErrorsResult } from "@/lib/vault/profile-error-actions";
import { NOTE_MAX, cleanNote } from "@/lib/vault/profile-errors";

/**
 * Profile errors on the admin Profiles table: a "Profile error" box on each row, a note under
 * every flagged one, and ONE Save for the table -- so flagging fifteen of a member's profiles
 * is fifteen ticks and one DM, not fifteen DMs. Nothing is written until Save; the bar that
 * holds it appears with the first change and stays in view while you scroll.
 *
 * The table itself stays a server component: the rows' cells come in as children, and only the
 * pieces that read the unsaved state are client components, all under one ProfileErrorsEditor.
 * The rules -- who, what clears one, what the DM says -- are in lib/vault/profile-errors.ts.
 */

/** A profile's open error as the page was drawn: its note, who flagged it, and when. */
export type SavedError = { note: string | null; by: string; when: string };

type Row = { flagged: boolean; note: string };

type Editor = {
  saved: Record<string, SavedError | null>;
  row: (profileId: string) => Row;
  set: (profileId: string, row: Row) => void;
  /** Profiles ticked in this draft that had no error: the ones a shared note can go on. */
  fresh: string[];
  sameNote: (note: string) => void;
  pending: boolean;
};

const EditorContext = createContext<Editor | null>(null);

function useEditor(): Editor {
  const editor = useContext(EditorContext);
  if (!editor) throw new Error("Profile error controls must sit inside ProfileErrorsEditor.");
  return editor;
}

/**
 * "Use this note on all": a text action at the note's 12px, which BUTTON_QUIET's 14px would
 * outsize -- written out rather than appended to it (components/ui/styles.ts).
 */
const SHARE_NOTE =
  "inline-flex min-h-11 items-center rounded-control font-medium text-[var(--color-fg)] underline underline-offset-2 transition-colors hover:text-white disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0";

/** The two rows of a flagged profile, read as one: a faint red wash and a bar down the edge. */
const FLAGGED_ROW =
  "bg-[var(--color-brand)]/[0.07] [&>td:first-child]:shadow-[inset_3px_0_0_var(--color-brand)]";

/** What the draft changes, against the errors the page was drawn with. */
function changesOf(saved: Record<string, SavedError | null>, draft: Record<string, Row>) {
  const flag: string[] = [];
  const renote: string[] = [];
  const clear: string[] = [];
  for (const [id, row] of Object.entries(draft)) {
    const was = saved[id] ?? null;
    if (row.flagged && !was) flag.push(id);
    else if (row.flagged && was && cleanNote(row.note) !== was.note) renote.push(id);
    else if (!row.flagged && was) clear.push(id);
  }
  return { flag, renote, clear };
}

export function ProfileErrorsEditor({
  siteKey,
  memberId,
  memberName,
  saved,
  names,
  children,
}: {
  siteKey: string;
  memberId: string;
  /** Who the DM goes to, as the bar names them. */
  memberName: string;
  /** Every profile on the table, with its open error or null. */
  saved: Record<string, SavedError | null>;
  /** Profile names, for the bar's summary of what Save will do. */
  names: Record<string, string>;
  children: ReactNode;
}) {
  // Only the rows touched since the last save; every other row reads as the page drew it.
  const [draft, setDraft] = useState<Record<string, Row>>({});
  const [result, setResult] = useState<SaveErrorsResult | null>(null);
  const [pending, startSaving] = useTransition();

  const row = (id: string): Row =>
    draft[id] ?? { flagged: Boolean(saved[id]), note: saved[id]?.note ?? "" };
  const set = (id: string, next: Row) => {
    setResult(null);
    setDraft((current) => ({ ...current, [id]: next }));
  };
  const { flag, renote, clear } = changesOf(saved, draft);
  const fresh = flag;
  const sameNote = (note: string) => {
    setResult(null);
    setDraft((current) => {
      const next = { ...current };
      for (const id of fresh) next[id] = { flagged: true, note };
      return next;
    });
  };
  const dirty = flag.length + renote.length + clear.length > 0;

  // A reload or a closed tab would lose the ticks without a word. (A link to another member
  // is a client navigation, which this can't catch; the bar being in view is the guard there.)
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = () => {
    const edits = [...flag, ...renote, ...clear].map((id) => ({
      profileId: id,
      flagged: draft[id].flagged,
      note: draft[id].note,
    }));
    startSaving(async () => {
      const saved = await saveProfileErrors({ siteKey, memberId, edits });
      // After the await, so its own transition: lands with the page's re-render.
      startTransition(() => {
        setResult(saved);
        if (saved.ok) setDraft({});
      });
    });
  };

  const told = [...flag, ...renote];
  const listed = (ids: string[]) => ids.map((id) => names[id] ?? "a profile").join(", ");

  return (
    <EditorContext value={{ saved, row, set, fresh, sameNote, pending }}>
      {children}

      {(dirty || result) && (
        <div
          className={
            `${PANEL} mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 ` +
            (dirty ? "sticky bottom-4 z-10 shadow-[0_8px_24px_rgb(0_0_0/0.45)]" : "")
          }
        >
          {dirty ? (
            <>
              {/* At least 16rem, so on a phone the buttons wrap below rather than squeezing
                  this into a column a word wide. */}
              <div className="min-w-[16rem] flex-1 text-sm">
                <p className="text-[var(--color-fg)]">
                  {[
                    flag.length > 0 && `Flag ${listed(flag)}`,
                    renote.length > 0 && `New note on ${listed(renote)}`,
                    clear.length > 0 && `Clear ${listed(clear)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                  {told.length > 0
                    ? `Saving sends ${memberName} one DM listing the ${count(told.length)} ${plural(told.length, "profile")} and ${told.length === 1 ? "its note" : "their notes"}. Flagged profiles are left out of every export until they edit them.`
                    : `Nothing is sent for a clear: ${plural(clear.length, "it goes", "they go")} back into the exports.`}
                </p>
              </div>
              <div className="ml-auto flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => {
                    setDraft({});
                    setResult(null);
                  }}
                  disabled={pending}
                  className={`${BUTTON_QUIET} inline-flex min-h-11 items-center px-1 sm:min-h-0`}
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={save}
                  disabled={pending}
                  className={`${BUTTON_PRIMARY_SM} inline-flex min-h-11 items-center sm:min-h-0`}
                >
                  {pending ? "Saving…" : told.length > 0 ? "Save and send DM" : "Save"}
                </button>
              </div>
              {result && !result.ok && (
                <p role="alert" className="basis-full text-xs text-[var(--color-warn)]">
                  {result.error}
                </p>
              )}
            </>
          ) : result?.ok ? (
            <p role="status" className="text-sm text-[var(--color-fg)]">
              {savedSentence(result)}
              {result.told && <span className="text-[var(--color-muted)]"> {result.told}</span>}
            </p>
          ) : result ? (
            <p role="alert" className="text-sm text-[var(--color-warn)]">
              {result.error}
            </p>
          ) : null}
        </div>
      )}
    </EditorContext>
  );
}

/** "Saved: 2 flagged, 1 cleared." */
function savedSentence(result: Extract<SaveErrorsResult, { ok: true }>): string {
  const parts = [
    result.flagged > 0 && `${count(result.flagged)} flagged`,
    result.renoted > 0 && `${count(result.renoted)} re-noted`,
    result.cleared > 0 && `${count(result.cleared)} cleared`,
  ].filter(Boolean);
  return parts.length > 0 ? `Saved: ${parts.join(", ")}.` : "Nothing had changed.";
}

/**
 * A profile row that takes the flagged wash while it's flagged, saved or not. Its cells are the
 * server's; this only adds the class. It drops its bottom edge then, so it and its note row
 * below read as one.
 */
export function ProfileErrorRow({
  profileId,
  className = "",
  children,
}: {
  profileId: string;
  className?: string;
  children: ReactNode;
}) {
  const editor = useEditor();
  const shown = editor.row(profileId).flagged || Boolean(editor.saved[profileId]);
  return <tr className={`${className} ${shown ? `${FLAGGED_ROW} border-b-0` : ""}`}>{children}</tr>;
}

/** The "Profile error" box, under the profile's name. */
export function ProfileErrorFlag({ profileId, name }: { profileId: string; name: string }) {
  const editor = useEditor();
  const row = editor.row(profileId);
  return (
    <label className="mt-1.5 flex min-h-11 w-fit cursor-pointer items-center gap-2 text-xs font-medium text-[var(--color-muted)] hover:text-[var(--color-fg)] sm:min-h-0">
      <input
        type="checkbox"
        checked={row.flagged}
        disabled={editor.pending}
        onChange={(event) =>
          editor.set(profileId, { ...row, flagged: event.currentTarget.checked })
        }
        aria-label={`Profile error on ${name}`}
        className="size-4 shrink-0 accent-[var(--color-brand)]"
      />
      Profile error
    </label>
  );
}

/**
 * The row under a flagged profile, across the whole table: its note for the member, who flagged
 * it and when, or -- unticked but saved -- what Save will do. Nothing at all for the rest.
 */
export function ProfileErrorNote({
  profileId,
  name,
  colSpan,
}: {
  profileId: string;
  name: string;
  colSpan: number;
}) {
  const editor = useEditor();
  const id = useId();
  const row = editor.row(profileId);
  const was = editor.saved[profileId] ?? null;
  if (!row.flagged && !was) return null;

  // Offered on a newly flagged row with a note, while another newly flagged row says otherwise.
  const others = editor.fresh.filter((other) => other !== profileId);
  const shareable =
    editor.fresh.includes(profileId) &&
    row.note.trim() !== "" &&
    others.some((other) => editor.row(other).note !== row.note);

  return (
    <tr className={FLAGGED_ROW}>
      <td colSpan={colSpan} className="px-3 pt-0 pb-3">
        {row.flagged ? (
          // Held to the table's left, and pinned there while the table scrolls sideways: the
          // row spans every column, so on a narrow screen most of it is outside the panel.
          <div className="sticky left-3 flex max-w-[min(42rem,calc(100vw-5rem))] flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <label htmlFor={id} className="text-xs font-medium text-[var(--color-muted)]">
                Note for the member
              </label>
              <input
                id={id}
                type="text"
                value={row.note}
                maxLength={NOTE_MAX}
                disabled={editor.pending}
                onChange={(event) =>
                  editor.set(profileId, { flagged: true, note: event.currentTarget.value })
                }
                placeholder="Optional — what's wrong, and what to change"
                aria-label={`Note for the member on ${name}`}
                className={`${FIELD_SM} min-w-[12rem] flex-1`}
              />
            </div>
            {(shareable || was) && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--color-muted)]">
                {shareable && (
                  <button
                    type="button"
                    onClick={() => editor.sameNote(row.note)}
                    disabled={editor.pending}
                    className={SHARE_NOTE}
                  >
                    Use this note on all {others.length + 1} newly flagged
                  </button>
                )}
                {was && (
                  <span>
                    Flagged by {was.by} {was.when}. Out of every export until the member edits it.
                  </span>
                )}
              </p>
            )}
          </div>
        ) : (
          <p className="sticky left-3 max-w-[min(42rem,calc(100vw-5rem))] text-xs text-[var(--color-muted)]">
            Clears when you save
            {was?.note ? ` (it said “${was.note}”)` : ""}. The member isn&rsquo;t messaged about a
            clear.
          </p>
        )}
      </td>
    </tr>
  );
}
