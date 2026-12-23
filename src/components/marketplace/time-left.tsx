"use client";

import { useEffect, useState } from "react";
import { isDue, timeLeft } from "@/lib/marketplace/deadline";
import { raffleTimeLabel } from "@/lib/raffles/time";

/**
 * How long is left to claim and pay, kept current: "14h left", amber in its last hour, "Closed"
 * once it has passed. The date and time is its tooltip.
 *
 * The first render uses the server's clock, so its HTML and the hydrated page agree.
 */
export function TimeLeft({ deadline, now: rendered }: { deadline: Date; now: Date }) {
  const [now, setNow] = useState(rendered);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 20_000);
    return () => clearInterval(timer);
  }, []);

  const left = timeLeft(deadline, now);
  return (
    <time
      dateTime={deadline.toISOString()}
      data-tip={`Claim and pay by ${raffleTimeLabel(deadline)}`}
      className={`whitespace-nowrap tabular-nums ${left && isDue(deadline, now) ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
    >
      {left ? `${left} left` : "Closed"}
    </time>
  );
}
