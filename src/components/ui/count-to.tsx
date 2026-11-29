"use client";

import { useEffect, useRef, useState } from "react";
import { count } from "@/lib/format";

const DURATION_MS = 650;

/** Fast at first, settling into the final figure -- the CSS curve's counterpart. */
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/**
 * A whole number that counts to its new value when it changes -- the stats panel's
 * "Last 30 days" → "All time", 312 → 4,180 -- instead of snapping, so the eye can follow
 * which way it moved and by roughly how much.
 *
 * The first render is the real value: the server's HTML, a no-JS visitor and the first
 * paint all show the same figure, and nothing counts up from zero on load. Only a CHANGE
 * animates. With reduced motion on it lands on the new value in a single frame.
 *
 * Every state update happens inside the animation frame, never in the effect's own body, so
 * a change costs one extra render per frame and no cascade.
 */
export function CountTo({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  // What's on screen right now, so a change mid-count starts from there rather than jumping.
  const onScreen = useRef(value);

  useEffect(() => {
    const from = onScreen.current;
    if (from === value) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    let frame = 0;

    const tick = (now: number) => {
      const progress = reduce ? 1 : Math.min(1, (now - start) / DURATION_MS);
      const next = Math.round(from + (value - from) * easeOutCubic(progress));
      onScreen.current = next;
      setShown(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return count(shown);
}
