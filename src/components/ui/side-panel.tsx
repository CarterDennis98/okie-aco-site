"use client";

import {
  createContext,
  useActionState,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { keepFields } from "@/components/ui/keep-fields";
import {
  BUTTON_DANGER,
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
} from "@/components/ui/styles";

/**
 * A panel down the right-hand side of the page, for one row's details or one form: the whole
 * screen on a phone. A native modal <dialog>, so Esc, focus and the page behind it are the
 * browser's to manage.
 *
 * Mounted is open: render it to open it. Closing it with something typed asks first, in the
 * panel, unless it was closed by that form's own Cancel.
 */

/** Runs `then`, once the member has agreed to lose anything they've typed. */
type Leave = (then: () => void) => void;
type Panel = { leave: Leave; changed: () => void };
const PanelContext = createContext<Panel | null>(null);

/** For a button inside a panel that swaps what's in it. */
export function useLeavePanel(): Leave {
  return useContext(PanelContext)?.leave ?? ((then) => then());
}

/** For a change made by a button, which the panel can't see for itself the way it sees typing. */
export function usePanelChanged(): () => void {
  return useContext(PanelContext)?.changed ?? (() => {});
}

/** A button's height: 44px for a thumb, 40px from `sm` up. */
const TALL = "inline-flex min-h-11 items-center sm:min-h-10";
const FOOTER =
  "flex shrink-0 flex-wrap items-center gap-x-5 gap-y-3 border-t border-[var(--color-edge)] px-5 py-4 sm:px-6";

export function SidePanel({
  title,
  over,
  lead,
  onClose,
  children,
}: {
  title: string;
  /** Smaller, over the title: the set a product is in. */
  over?: string;
  /** Before the title: a retailer's logo. */
  lead?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const typed = useRef(false);
  const pressedOutside = useRef(false);
  const [asking, setAsking] = useState<{ then: () => void } | null>(null);

  // A layout effect, so its cleanup runs while the dialog is still on the page: close() is what
  // hands focus back to the row that opened it.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const leave: Leave = (then) => {
    if (typed.current) setAsking({ then });
    else then();
  };

  return (
    <dialog
      ref={dialog}
      aria-label={over ? `${over} ${title}` : title}
      onCancel={(event) => {
        // A file field's own Cancel arrives here too, and isn't about the panel.
        if (event.target !== dialog.current) return;
        event.preventDefault();
        leave(onClose);
      }}
      onInput={() => (typed.current = true)}
      // Both ends of the press have to be outside: dragging to select text in a field and
      // letting go over the page isn't a press on the page.
      onPointerDown={(event) => (pressedOutside.current = event.target === dialog.current)}
      onClick={(event) => {
        if (event.target === dialog.current && pressedOutside.current) leave(onClose);
      }}
      className="inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-[var(--color-edge)] bg-[var(--color-surface)] p-0 text-[var(--color-fg)] backdrop:bg-black/60 open:flex open:flex-col motion-safe:animate-slide-in sm:w-[35rem] sm:border-l"
    >
      <header className="flex shrink-0 items-center gap-3 px-5 py-4 sm:px-6">
        {lead}
        <div className="min-w-0 flex-1 break-words">
          {over && <p className="text-sm text-[var(--color-muted)]">{over}</p>}
          <h2 className="text-xl font-bold tracking-tight text-white">{title}</h2>
        </div>
        <button
          type="button"
          onClick={() => leave(onClose)}
          aria-label="Close"
          className="-mr-3 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-[var(--color-muted)] transition-colors hover:text-white"
        >
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            className="size-5"
          >
            <path d="M5 5l14 14M19 5L5 19" />
          </svg>
        </button>
      </header>

      <PanelContext value={{ leave, changed: () => (typed.current = true) }}>
        {children}
      </PanelContext>

      {asking && (
        <div
          role="alert"
          className={`${FOOTER} absolute inset-x-0 bottom-0 bg-[var(--color-surface)]`}
        >
          <span className="text-sm text-white">Discard your changes?</span>
          <button type="button" onClick={asking.then} className={`${BUTTON_DANGER} ${TALL}`}>
            Discard
          </button>
          <button
            type="button"
            autoFocus
            onClick={() => setAsking(null)}
            className={`${BUTTON_OUTLINE} ${TALL}`}
          >
            Keep editing
          </button>
        </div>
      )}
    </dialog>
  );
}

/** A panel's contents when they aren't a form: they scroll under its heading. */
export function PanelBody({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 sm:px-6">
      {children}
    </div>
  );
}

/** A panel with nothing to save, and one thing that can be undone, after asking. */
export function PanelUndo({ children, ...undo }: Remove & { children: ReactNode }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <PanelBody>{children}</PanelBody>
      {asking ? (
        <Removing {...undo} className={FOOTER} onKeep={() => setAsking(false)} />
      ) : (
        <div className={FOOTER}>
          <button
            type="button"
            onClick={() => setAsking(true)}
            className={`${BUTTON_OUTLINE} ${TALL}`}
          >
            {undo.label}
          </button>
        </div>
      )}
    </>
  );
}

type Result = { ok: true } | { ok: false; error: string };
type Remove = {
  label: string;
  /** While it's going: "Removing…" unless the label is another word. */
  pending?: string;
  question: string;
  action: () => Promise<Result>;
  onDone: () => void;
};

/**
 * A form with its buttons under it: pinned to the foot of a side panel, where the fields scroll
 * above them, or simply below them anywhere else.
 *
 * A refusal is said beside the button that was pressed, and what was typed stays (keepFields).
 */
export function PanelForm<R extends Result>({
  action,
  onDone,
  submit,
  submitting = "Saving…",
  onCancel,
  cancelLabel = "Cancel",
  remove,
  children,
}: {
  action: (form: FormData) => Promise<R>;
  /** Told of every save that went through. Closing the form is its job. */
  onDone?: (result: Extract<R, { ok: true }>) => void;
  submit: string;
  submitting?: string;
  onCancel?: () => void;
  /** "Back", where it only goes back a step. */
  cancelLabel?: string;
  /** What the form is editing can be removed, after asking. */
  remove?: Remove;
  children: ReactNode;
}) {
  const inPanel = useContext(PanelContext) !== null;
  const [removing, setRemoving] = useState(false);
  const [state, formAction, pending] = useActionState(
    async (_previous: R | null, form: FormData) => {
      const result = await action(form);
      if (result.ok) onDone?.(result as Extract<R, { ok: true }>);
      return result;
    },
    null,
  );

  return (
    <form
      action={formAction}
      onSubmit={keepFields(formAction)}
      className={inPanel ? "flex min-h-0 flex-1 flex-col" : "flex flex-col gap-4"}
    >
      {inPanel ? <PanelBody>{children}</PanelBody> : children}

      {removing && remove ? (
        <Removing {...remove} className={FOOTER} onKeep={() => setRemoving(false)} />
      ) : (
        <div className={inPanel ? FOOTER : "flex flex-wrap items-center gap-x-5 gap-y-3"}>
          {state && !state.ok && (
            <p role="alert" className="basis-full text-sm text-[var(--color-warn)]">
              {state.error}
            </p>
          )}
          <button type="submit" disabled={pending} className={`${BUTTON_PRIMARY} ${TALL}`}>
            {pending ? submitting : submit}
          </button>
          {onCancel && (
            <button type="button" onClick={onCancel} className={`${BUTTON_QUIET} ${TALL}`}>
              {cancelLabel}
            </button>
          )}
          {remove && (
            <button
              type="button"
              onClick={() => setRemoving(true)}
              className={`${BUTTON_QUIET} ${TALL} ml-auto`}
            >
              {remove.label}
            </button>
          )}
        </div>
      )}
    </form>
  );
}

function Removing({
  label,
  pending = "Removing…",
  question,
  action,
  onDone,
  onKeep,
  className,
}: Remove & { onKeep: () => void; className: string }) {
  const [error, setError] = useState<string | null>(null);
  const [removing, start] = useTransition();

  return (
    <div role="alert" className={className}>
      <p className="basis-full text-sm break-words text-white">{error ?? question}</p>
      <button
        type="button"
        disabled={removing}
        onClick={() =>
          start(async () => {
            const result = await action().catch(() => ({
              ok: false as const,
              error: "That didn't go through. Check your connection.",
            }));
            if (result.ok) onDone();
            else setError(result.error);
          })
        }
        className={`${BUTTON_DANGER} ${TALL}`}
      >
        {removing ? pending : label}
      </button>
      <button type="button" autoFocus onClick={onKeep} className={`${BUTTON_OUTLINE} ${TALL}`}>
        Keep it
      </button>
    </div>
  );
}
