"use client";

import { useEffect, useState } from "react";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { loadProfileHistory } from "@/lib/vault/activity-actions";
import {
  ACTIVITY_SINCE,
  type ActivityEvent,
  type ActivityKind,
  type ProfileActivity,
  type ProfileHistory as History,
} from "@/lib/vault/profile-activity";

/**
 * What a profile has done since failure tracking began: the Checkouts column counts what went
 * through, and its panel lists everything, fetched when it's opened. See
 * lib/vault/profile-activity.ts for what is counted, and how.
 *
 * Dates are Central, like the drops: when a member reads "8:02 PM" it should be the time the
 * drop said.
 */

const ZONE = "America/Chicago";

/** "Nov 1" -- where the counts start, said wherever a count is. */
const ACTIVITY_SINCE_LABEL = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: ZONE,
}).format(ACTIVITY_SINCE);

const WHEN = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: ZONE,
});

const KIND: Record<ActivityKind, { label: string; tone: string }> = {
  "checked-out": { label: "Checked out", tone: "text-[var(--color-good)]" },
  cancelled: { label: "Cancelled", tone: "text-[var(--color-warn)]" },
  failed: { label: "Failed", tone: "text-[var(--color-warn)]" },
};

/** How many events show before "Show more". */
const FIRST = 10;

function Event({ event }: { event: ActivityEvent }) {
  const kind = KIND[event.kind];
  return (
    <li className="flex items-baseline gap-4 border-b border-[var(--color-edge)] py-2.5 text-sm">
      <span className="min-w-0 flex-1 break-words">
        {event.product && (
          <span className="block text-white">
            {event.quantity && event.quantity > 1 ? `${event.quantity} ` : ""}
            {event.product}
          </span>
        )}
        <span className="flex flex-wrap gap-x-3 text-xs text-[var(--color-muted)]">
          <span className={kind.tone}>{event.reason ?? kind.label}</span>
          {event.orderId && <span>Order {event.orderId}</span>}
        </span>
      </span>
      <time
        dateTime={event.at.toISOString()}
        className="shrink-0 text-xs text-[var(--color-muted)] tabular-nums"
      >
        {WHEN.format(event.at)}
      </time>
    </li>
  );
}

/** One profile's record since ACTIVITY_SINCE, then what happened, newest first. */
export function ProfileHistory({
  profileId,
  activity,
}: {
  profileId: string;
  activity: ProfileActivity;
}) {
  // undefined while loading; null when the profile has gone (removed in another tab).
  const [history, setHistory] = useState<History | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    loadProfileHistory(profileId).then(
      (result) => current && setHistory(result),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [profileId]);

  const events = history?.events ?? [];
  return (
    <>
      <p className="flex flex-wrap gap-x-4 text-sm text-[var(--color-muted)]">
        <span>{activity.checkedOut} checked out</span>
        {activity.cancelled > 0 && <span>{activity.cancelled} cancelled</span>}
        {activity.failed > 0 && <span>{activity.failed} failed</span>}
        <span>since {ACTIVITY_SINCE_LABEL}</span>
      </p>
      {failed ? (
        <p role="alert" className="mt-2 text-sm text-[var(--color-warn)]">
          Couldn&rsquo;t load the history. Close this profile and try again.
        </p>
      ) : history === undefined ? (
        <p className="mt-2 text-sm text-[var(--color-muted)]">Loading…</p>
      ) : (
        <ShowMoreList
          rows={events.map((event) => (
            <Event key={event.id} event={event} />
          ))}
          first={FIRST}
          step={events.length}
          label="Show more"
        />
      )}
    </>
  );
}
