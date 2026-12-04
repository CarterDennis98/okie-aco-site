"use client";

import { useEffect, useState } from "react";
import { countdownText } from "@/lib/marketplace/deadline";

/**
 * A listing's "claim and pay by", as one line that counts down live: "Claim and pay within
 * 14h 05m 09s", amber in its last hour, "Closed" once it passes. The exact date and time is
 * its tooltip (worded on the server, in Central, as the rest of the site says it).
 *
 * The first render uses the server's clock, so the server's HTML and the hydrated page agree;
 * after that it's the browser's, ticking on the second so every card on the page moves together.
 */
export function DeadlineCountdown({ deadlineIso, nowIso, label }: { deadlineIso: string; nowIso: string; label: string }) {
  const [now, setNow] = useState(() => Date.parse(nowIso));
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    const tick = () => setNow(Date.now());
    const align = setTimeout(() => {
      tick();
      interval = setInterval(tick, 1000);
    }, 1000 - (Date.now() % 1000));
    return () => {
      clearTimeout(align);
      clearInterval(interval);
    };
  }, []);

  const left = Date.parse(deadlineIso) - now;
  const text = countdownText(left);
  return (
    <p className={`text-xs tabular-nums ${text && left < 3_600_000 ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}>
      <time dateTime={deadlineIso} title={`Claim and pay by ${label}`}>
        {text ? `Claim and pay within ${text}` : "Closed"}
      </time>
    </p>
  );
}
