import Image from "next/image";
import { CheckForUpdates, StopTracking } from "@/components/dashboard/order-tracking";
import { SiteLogo } from "@/components/site-logo";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { SECTION_TITLE } from "@/components/ui/styles";
import type { MemberCheckout } from "@/db/queries/member";
import type { OrderTrackingSummary } from "@/db/queries/order-tracking";
import { count, shortDate } from "@/lib/format";

/**
 * The member's checkouts, newest first, each with where its order is when the retailer has
 * emailed about it (lib/orders), and the controls over reading those emails.
 */
export function CheckoutList({
  checkouts,
  hasOlder,
  tracking,
}: {
  checkouts: MemberCheckout[];
  hasOlder: boolean;
  tracking: OrderTrackingSummary;
}) {
  return (
    // #orders: where the order-update DMs link to. scroll-mt clears the sticky header.
    <section id="orders" className="scroll-mt-24">
      <div className="mb-2 flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className={SECTION_TITLE}>Checkouts</h2>
        {tracking.relevant && (
          <CheckForUpdates on={tracking.on} following={tracking.following > 0} />
        )}
      </div>
      {checkouts.length === 0 ? (
        <p className="py-3 text-sm text-[var(--color-muted)]">No checkouts yet.</p>
      ) : (
        <ShowMoreList
          rows={checkouts.map((checkout) => (
            <Checkout key={checkout.id} checkout={checkout} />
          ))}
          first={6}
          step={20}
          label="Show more checkouts"
          beside={tracking.relevant && tracking.on ? <StopTracking /> : null}
          end={
            hasOlder && (
              <p className="mt-3 text-sm text-[var(--color-muted)]">
                These are your latest {count(checkouts.length)} checkouts. Older ones aren&rsquo;t
                listed.
              </p>
            )
          }
        />
      )}
    </section>
  );
}

function Checkout({ checkout }: { checkout: MemberCheckout }) {
  return (
    // The state sits under the name on a phone, and in a column of its own from `sm` up.
    <li className="grid min-h-16 grid-cols-[3rem_minmax(0,1fr)_1.75rem_2rem] items-center gap-x-3.5 py-2 sm:grid-cols-[3rem_minmax(0,1fr)_1.75rem_2rem_8.5rem]">
      {checkout.imageUrl ? (
        <Image
          src={checkout.imageUrl}
          alt=""
          width={48}
          height={48}
          className="row-span-2 size-12 rounded-control bg-white object-contain sm:row-span-1"
        />
      ) : (
        <span
          aria-hidden
          className="row-span-2 size-12 rounded-control bg-[var(--color-elevated)] sm:row-span-1"
        />
      )}
      <span className="min-w-0">
        <span className="line-clamp-2 text-sm">{checkout.label}</span>
        {checkout.profileName && (
          <span className="block truncate text-xs text-[var(--color-muted)]">
            {checkout.profileName}
          </span>
        )}
      </span>
      <span className="row-span-2 text-right text-sm font-semibold text-white tabular-nums sm:row-span-1">
        <span aria-hidden>×</span>
        {checkout.quantity}
      </span>
      <span className="row-span-2 flex justify-center sm:row-span-1">
        {checkout.site && <SiteLogo site={checkout.site} logo={checkout.siteLogo} height={20} />}
      </span>
      <span className="col-start-2 text-xs sm:col-start-auto sm:text-right">
        <OrderState checkout={checkout} />
      </span>
    </li>
  );
}

/** Where the order is, linked to the carrier once it's shipped; otherwise the day it was placed. */
function OrderState({ checkout }: { checkout: MemberCheckout }) {
  const { order } = checkout;
  if (!order) {
    return (
      <span className="text-[var(--color-muted)]">Ordered {shortDate(checkout.occurredAt)}</span>
    );
  }
  const title = order.title ?? undefined;
  if (order.href) {
    return (
      <a
        href={order.href}
        target="_blank"
        rel="noopener noreferrer"
        title={title}
        className="font-medium text-[var(--color-fg)] underline underline-offset-2 transition-colors hover:text-white"
      >
        {order.text}
      </a>
    );
  }
  return (
    <span
      title={title}
      className={order.late ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}
    >
      {order.text}
    </span>
  );
}
