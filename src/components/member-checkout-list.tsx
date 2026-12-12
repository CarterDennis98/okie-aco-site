import Image from "next/image";
import { FeedScroller } from "@/components/feed-scroller";
import { Status } from "@/components/ui/status";
import type { MemberCheckout } from "@/db/queries/member";
import { relativeTime } from "@/lib/format";
import type { OrderStatus } from "@/lib/orders/status";
import { siteStyle } from "@/lib/sites";

const TRACKING_LINK =
  "font-medium text-[var(--color-fg)] underline underline-offset-2 transition-colors hover:text-white";

/** "UPS ···6784", to the carrier's own page for it when there is one. */
function Tracking({ tracking }: { tracking: NonNullable<OrderStatus["tracking"]> }) {
  const title = tracking.title ?? undefined;
  return tracking.href ? (
    <a
      href={tracking.href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      className={TRACKING_LINK}
    >
      {tracking.text}
    </a>
  ) : (
    <span title={title}>{tracking.text}</span>
  );
}

/** When it's due and where it is, after the status word: "Arrives Thu, Dec 18 · UPS ···6784". */
function OrderDetail({ order }: { order: OrderStatus }) {
  if (!order.detail && !order.tracking) return null;
  return (
    <>
      {order.detail && <span>{order.detail}</span>}
      {order.detail && order.tracking && <span aria-hidden>·</span>}
      {order.tracking && <Tracking tracking={order.tracking} />}
    </>
  );
}

/**
 * The member's own checkouts. Unlike the public feed this is named and undelayed --
 * it's their data, so there is nothing to anonymize and no reason to withhold it.
 *
 * A Target or Pokémon Center order the retailer has emailed about says where it is (lib/orders):
 * on the right from `sm` up, and on a line of its own on a phone, where the right would squeeze
 * the product's name to nothing.
 *
 * Shares the public feed's scroll pane so both lists behave identically, including the
 * edge fades that signal there is more above or below.
 */
export function MemberCheckoutList({ checkouts }: { checkouts: MemberCheckout[] }) {
  if (checkouts.length === 0) {
    return (
      <p className="rounded-panel border border-[var(--color-edge)] bg-[var(--color-surface)] px-5 py-10 text-center text-sm text-[var(--color-muted)]">
        No checkouts on your profiles yet.
      </p>
    );
  }

  return (
    <FeedScroller className="max-h-[32rem] divide-y divide-[var(--color-edge)] overflow-y-auto overscroll-contain rounded-panel border border-[var(--color-edge)] bg-[var(--color-surface)]">
      {checkouts.map((checkout) => {
        const style = siteStyle(checkout.site);
        return (
          <li key={checkout.id} className="flex items-center gap-3.5 px-4 py-3 sm:px-5">
            {checkout.imageUrl ? (
              <Image
                src={checkout.imageUrl}
                alt=""
                width={44}
                height={44}
                className="size-11 shrink-0 rounded-control border border-[var(--color-edge)] bg-white object-contain"
              />
            ) : (
              <div
                aria-hidden
                className="size-11 shrink-0 rounded-control border border-[var(--color-edge)] bg-[var(--color-elevated)]"
              />
            )}

            <div className="min-w-0 flex-1">
              <p className="truncate text-sm leading-snug text-[var(--color-fg)]">
                <span className="font-semibold text-white">{checkout.quantity}×</span>{" "}
                {checkout.label}
              </p>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--color-muted)]">
                {checkout.site && (
                  <>
                    {checkout.siteLogo && (
                      <span
                        className={
                          "grid h-3.5 w-4 shrink-0 place-items-center overflow-hidden rounded-[2px] " +
                          (style.needsLightBacking ? "bg-white px-px" : "")
                        }
                      >
                        <Image
                          src={checkout.siteLogo}
                          alt=""
                          width={style.width}
                          height={style.height}
                          sizes="32px"
                          className="h-3 w-full object-contain"
                        />
                      </span>
                    )}
                    <span>{style.label}</span>
                    <span aria-hidden>·</span>
                  </>
                )}
                <time dateTime={checkout.occurredAt.toISOString()}>
                  {relativeTime(checkout.occurredAt)}
                </time>
                {checkout.profileName && (
                  <>
                    <span aria-hidden>·</span>
                    <span className="truncate">{checkout.profileName}</span>
                  </>
                )}
              </p>
              {checkout.order && (
                <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[var(--color-muted)] sm:hidden">
                  <Status tone={checkout.order.tone}>{checkout.order.label}</Status>
                  {(checkout.order.detail || checkout.order.tracking) && <span aria-hidden>·</span>}
                  <OrderDetail order={checkout.order} />
                </p>
              )}
            </div>

            {checkout.order && (
              <div className="hidden max-w-[16rem] shrink-0 flex-col items-end gap-1 text-right sm:flex">
                <Status tone={checkout.order.tone}>{checkout.order.label}</Status>
                {(checkout.order.detail || checkout.order.tracking) && (
                  <p className="flex flex-wrap items-center justify-end gap-x-1.5 text-xs text-[var(--color-muted)]">
                    <OrderDetail order={checkout.order} />
                  </p>
                )}
              </div>
            )}
          </li>
        );
      })}
    </FeedScroller>
  );
}
