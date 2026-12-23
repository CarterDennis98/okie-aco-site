"use client";

import { useEffect, useRef } from "react";

/**
 * The site's one tooltip, mounted once in the root layout.
 *
 * Give any element `data-tip="…"` and it says that when pointed at, or when it's reached with the
 * keyboard. Text cut short (`truncate`, `line-clamp-*`) needs nothing: pointing at it shows all of
 * it, and only while it's really cut. Never `title`, which is the browser's own box; the linter
 * says so.
 *
 * One listener rather than a wrapper around each element, so it costs a long table nothing and a
 * server component can use it. A popover, so it shows above an open side panel too.
 *
 * Touch has no hover, so nothing here may be the only place something needed is said.
 */

const SHOW_AFTER_MS = 350;
/** Going from one straight to the next doesn't wait again. */
const STILL_LOOKING_MS = 400;
/** From what it describes, and from the edge of the window. */
const GAP = 6;
const EDGE = 8;

const CUT_SHORT = '[class*="truncate"], [class*="line-clamp-"]';
const TYPED_IN = "input, textarea, select";

export function Tooltips() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = ref.current!;
    let on: HTMLElement | null = null;
    let described: HTMLElement | null = null;
    let timer: number | undefined;
    let hiddenAt = -Infinity;

    const hide = () => {
      clearTimeout(timer);
      described?.removeAttribute("aria-describedby");
      described = null;
      if (!box.matches(":popover-open")) return;
      box.hidePopover();
      box.textContent = "";
      hiddenAt = performance.now();
    };
    const show = (element: HTMLElement, text: string) => {
      if (!element.isConnected) return;
      box.textContent = text;
      box.showPopover();
      place(box, element);
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const found = tipAt(event.clientX, event.clientY);
      // The same one: it's showing, on its way, or was put away by a press.
      if ((found?.element ?? null) === on) return;
      hide();
      on = found?.element ?? null;
      if (!found) return;
      const wait = performance.now() - hiddenAt < STILL_LOOKING_MS ? 0 : SHOW_AFTER_MS;
      timer = window.setTimeout(() => show(found.element, found.text), wait);
    };
    const onFocus = ({ target }: FocusEvent) => {
      if (!(target instanceof HTMLElement) || !target.matches(":focus-visible")) return;
      // A field's would sit on its own label while it's being filled in.
      if (target.matches(TYPED_IN)) return;
      const text = tipOf(target);
      if (!text) return;
      hide();
      show(target, text);
      // Read out after its name, unless that's what its name says.
      const said = target.getAttribute("aria-label") === text || !target.dataset.tip;
      if (!said && !target.hasAttribute("aria-describedby")) {
        target.setAttribute("aria-describedby", box.id);
        described = target;
      }
    };
    /** What was under the pointer has moved, so the next move looks again. */
    const forget = () => {
      hide();
      on = null;
    };

    const listening = new AbortController();
    const { signal } = listening;
    document.addEventListener("pointermove", onMove, { signal, passive: true });
    document.addEventListener("pointerdown", hide, { signal, capture: true });
    document.addEventListener("keydown", hide, { signal, capture: true });
    document.addEventListener("focusin", onFocus, { signal });
    document.addEventListener("focusout", hide, { signal });
    document.addEventListener("scroll", forget, { signal, capture: true, passive: true });
    document.documentElement.addEventListener("pointerleave", forget, { signal });
    window.addEventListener("blur", forget, { signal });
    return () => {
      listening.abort();
      hide();
    };
  }, []);

  return (
    <div
      ref={ref}
      id="tooltip"
      role="tooltip"
      popover="manual"
      className="pointer-events-none fixed inset-auto m-0 w-max max-w-[min(20rem,calc(100vw-1rem))] rounded-control border border-[var(--color-edge-strong)] bg-[var(--color-elevated)] px-2.5 py-1.5 text-xs leading-normal font-medium [overflow-wrap:anywhere] whitespace-pre-line text-white empty:hidden motion-safe:animate-fade-in"
    />
  );
}

/** What an element has to say: its own tip, or its text while that's cut short. */
function tipOf(element: HTMLElement): string | null {
  if (element.dataset.tip) return element.dataset.tip;
  if (!element.matches(CUT_SHORT)) return null;
  const cut =
    element.scrollWidth > element.clientWidth + 1 ||
    element.scrollHeight > element.clientHeight + 1;
  return cut ? element.innerText.trim() : null;
}

/**
 * What's being pointed at. A row's button covers the whole row, so this looks through it to what's
 * underneath, but no further than the row: the rows behind a sticky header stay out of it.
 */
function tipAt(x: number, y: number): { element: HTMLElement; text: string } | null {
  const under = document.elementsFromPoint(x, y).filter((e) => e instanceof HTMLElement);
  const top = under[0];
  if (!top) return null;
  const within = getComputedStyle(top).position === "static" ? top.offsetParent : top;

  let cutShort: { element: HTMLElement; text: string } | null = null;
  for (const element of under) {
    if (within && !within.contains(element) && !element.contains(top)) continue;
    // A row's button counts as pointed at anywhere on the row, but its name isn't there.
    const box = element.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
    const text = tipOf(element);
    if (!text) continue;
    if (element.dataset.tip) return { element, text };
    cutShort ??= { element, text };
  }
  return cutShort;
}

/** Centred over its words, or under them where there's no room above. */
function place(box: HTMLElement, element: HTMLElement) {
  const around = element.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(element);
  // A column can be far wider than what's in it. An image or a field has no words: all of it.
  const words = range.getBoundingClientRect();
  const left = words.width ? Math.max(words.left, around.left) : around.left;
  const right = words.width ? Math.min(words.right, around.right) : around.right;

  const { width, height } = box.getBoundingClientRect();
  const furthest = document.documentElement.clientWidth - width - EDGE;
  const above = around.top - height - GAP;
  box.style.left = `${Math.max(EDGE, Math.min((left + right - width) / 2, furthest))}px`;
  box.style.top = `${above >= EDGE ? above : around.bottom + GAP}px`;
}
