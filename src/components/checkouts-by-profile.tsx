import Image from "next/image";
import { SiteLogo } from "@/components/site-logo";
import type { ProfileCheckouts } from "@/db/queries/drop-checkouts";
import { count, plural } from "@/lib/format";

/**
 * One drop's checkouts, under the profile each landed on.
 *
 * Deliberately has no "use client" of its own and no hooks: it renders inside the member
 * dashboard (a server component) AND inside the operator's charge row (a client one), and
 * the two must show the same thing. The only import from a `server-only` module is a TYPE,
 * which is erased at compile time -- a value import there would break the client build.
 *
 * PROFILE FIRST, product second. "Which of my profiles got what" is the question this
 * answers; a flat list of items already exists on the dashboard.
 */
export function CheckoutsByProfile({ profiles }: { profiles: ProfileCheckouts[] }) {
  if (profiles.length === 0) {
    return <p className="py-3 text-sm text-[var(--color-muted)]">No checkouts in this drop.</p>;
  }

  return (
    <ul className="flex flex-col gap-4">
      {profiles.map((profile) => (
        <li key={profile.profileName}>
          <p className="flex justify-between gap-3 text-xs">
            <span className="font-semibold text-white">{profile.profileName}</span>
            <span className="text-[var(--color-muted)]">
              {count(profile.unitCount)} {plural(profile.unitCount, "item")}
            </span>
          </p>

          <ul className="mt-1.5 flex flex-col gap-1.5">
            {profile.checkouts.map((checkout) => (
              <li key={checkout.id} className="flex items-center gap-2.5 text-xs">
                {checkout.imageUrl ? (
                  <Image
                    src={checkout.imageUrl}
                    alt=""
                    width={28}
                    height={28}
                    className="size-7 shrink-0 rounded-control bg-white object-contain"
                  />
                ) : (
                  <span
                    aria-hidden
                    className="size-7 shrink-0 rounded-control bg-[var(--color-elevated)]"
                  />
                )}
                <span className="min-w-0 flex-1">{checkout.label}</span>
                <span className="shrink-0 font-semibold text-white tabular-nums">
                  <span aria-hidden>×</span>
                  {checkout.quantity}
                </span>
                <span className="flex w-6 shrink-0 justify-center">
                  {checkout.site && (
                    <SiteLogo site={checkout.site} logo={checkout.siteLogo} height={16} />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
