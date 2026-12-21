"use client";

import { useState } from "react";
import Image from "next/image";
import type { VaultLoginSummary, VaultProfileSummary } from "@/db/queries/vault";
import type { AddressBook } from "@/lib/vault/address-book";
import { siteStyle, siteUsesProfiles } from "@/lib/sites";
import { FlaggedProfiles } from "@/components/vault/flagged-profiles";
import { LoginManager } from "@/components/vault/login-manager";
import { ProfileManager } from "@/components/vault/profile-manager";
import { StatusDot } from "@/components/ui/status";
import { FILTER, FILTER_GROUP, FILTER_OFF, FILTER_ON } from "@/components/ui/styles";

/** The Flagged tab's key among the retailer keys. No retailer key starts with an underscore. */
const FLAGGED = "_flagged";

/**
 * One retailer at a time.
 *
 * Rendering every site stacked meant a member with profiles on three retailers scrolled
 * past a hundred rows to reach the third. The chips pick one; the rest stay mounted-free
 * rather than hidden, so a 700-row site costs nothing until it's selected.
 *
 * Client-side rather than a URL param: switching retailers is a view preference, not a
 * place, and a round trip to re-render a list the browser already has would be slower
 * for no benefit. The selection resets on reload, which is fine -- there is no wrong
 * retailer to land on.
 *
 * A LOGIN-ONLY retailer gets LoginManager instead of ProfileManager -- a login there holds
 * an email and a password and no card or address at all, so the profile list would be five
 * empty columns. See `usesProfiles` in sites.ts; no retailer is login-only today.
 *
 * Everywhere else a login with no profile behind it is one WAITING TO BE FINISHED -- every
 * Costco login saved before Costco took full profiles -- and ProfileManager lists those
 * above the profiles. The chip counts both: a member whose only Costco row is a login to
 * finish should land on Costco, not on an empty Target tab. Unless it is RAFFLE-ONLY, on
 * Target: ProfileManager lists those below the profiles, and the chip counts them too.
 *
 * FLAGGED, first in the row whenever anything is: every profile with failed checkouts
 * counting against it, across retailers (FlaggedProfiles). Its dot is orange, or red when any
 * of them is high risk. It doesn't open by default -- a member with one flag among 700
 * profiles still lands on their retailer -- but it sits where the eye starts.
 *
 * The chips are filters, so they look like the style guide's filters: a quiet panel holding
 * them, and the selected one in a solid neutral fill with a semibold name and a short red
 * underline. They used to be pills tinted in each retailer's colour, which made a filter look
 * like a status chip; the logo still says which retailer is which.
 */
export function SiteSwitcher({
  siteKeys,
  profilesBySite,
  loginsBySite,
  nextNames,
  renumbered,
  logos,
  addressBook,
}: {
  siteKeys: string[];
  profilesBySite: Record<string, VaultProfileSummary[]>;
  loginsBySite: Record<string, VaultLoginSummary[]>;
  nextNames: Record<string, string>;
  /** Each position's name after a reorder, per retailer. See getProfileNaming. */
  renumbered: Record<string, string[]>;
  logos: Record<string, string | null>;
  /** The member's saved addresses and cards, for the profile form's pickers. */
  addressBook: AddressBook;
}) {
  // What a chip counts, and what "most" means when picking which one opens. On a login-only
  // retailer the logins are the rows; elsewhere they are the ones still to be finished.
  const countFor = (key: string) =>
    (siteUsesProfiles(key) ? (profilesBySite[key]?.length ?? 0) : 0) +
    (loginsBySite[key]?.length ?? 0);

  // Open the retailer they actually use, not whichever sorts first. Every self-serve
  // retailer is listed now, including ones they have nothing on, so keying off position
  // would greet a Target-only member with an empty Pokémon Center tab. Ties break on the
  // existing order, and a member with nothing anywhere still lands somewhere valid.
  const [active, setActive] = useState(() => {
    let best = siteKeys[0] ?? "";
    let most = -1;
    for (const key of siteKeys) {
      const count = countFor(key);
      if (count > most) {
        most = count;
        best = key;
      }
    }
    return best;
  });

  if (siteKeys.length === 0) return null;

  const flagged = siteKeys.flatMap((key) => profilesBySite[key] ?? []).filter((p) => p.failures);
  const anyHigh = flagged.some((p) => p.failures?.risk === "high");
  const onFlagged = active === FLAGGED;

  return (
    <section className="mt-10">
      <div role="group" aria-label="Retailer" className={FILTER_GROUP}>
        {/* Kept while it is open even once it empties, so fixing the last one doesn't yank
            the member to another tab mid-read: they see the all-clear instead. */}
        {(flagged.length > 0 || onFlagged) && (
          <button
            type="button"
            onClick={() => setActive(FLAGGED)}
            aria-pressed={onFlagged}
            className={`${FILTER} ${onFlagged ? FILTER_ON : FILTER_OFF}`}
          >
            {flagged.length > 0 && <StatusDot tone={anyHigh ? "brand" : "risk"} />}
            Flagged{" "}
            <span className="text-xs font-normal text-[var(--color-muted)] tabular-nums">
              {flagged.length}
            </span>
          </button>
        )}
        {siteKeys.map((key) => {
          const style = siteStyle(key);
          const count = countFor(key);
          const isActive = key === active;
          const logo = logos[key];

          return (
            <button
              key={key}
              type="button"
              onClick={() => setActive(key)}
              aria-pressed={isActive}
              className={`${FILTER} ${isActive ? FILTER_ON : FILTER_OFF}`}
            >
              {logo ? (
                <Image
                  src={logo}
                  alt=""
                  width={20}
                  height={20}
                  className="size-5 rounded-full object-contain"
                  style={
                    style.needsLightBacking ? { backgroundColor: "#fff", padding: 1 } : undefined
                  }
                />
              ) : (
                <span
                  aria-hidden
                  className="size-5 rounded-full"
                  style={{ backgroundColor: style.tint }}
                />
              )}
              {/* The space keeps the accessible name "Target 3" rather than "Target3". */}
              {style.label}{" "}
              <span className="text-xs font-normal text-[var(--color-muted)] tabular-nums">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {onFlagged ? (
        <FlaggedProfiles
          profiles={flagged}
          profilesBySite={profilesBySite}
          logos={logos}
          addressBook={addressBook}
        />
      ) : siteUsesProfiles(active) ? (
        <ProfileManager
          key={active}
          siteKey={active}
          siteLogo={logos[active] ?? null}
          profiles={profilesBySite[active] ?? []}
          unfinished={(loginsBySite[active] ?? []).filter((l) => !l.raffleOnly)}
          raffleLogins={(loginsBySite[active] ?? []).filter((l) => l.raffleOnly)}
          nextName={nextNames[active] ?? ""}
          renumbered={renumbered[active] ?? []}
          addressBook={addressBook}
        />
      ) : (
        <LoginManager
          key={active}
          siteKey={active}
          siteLogo={logos[active] ?? null}
          logins={loginsBySite[active] ?? []}
        />
      )}
    </section>
  );
}
