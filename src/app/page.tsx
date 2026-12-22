import { DiscordMark } from "@/components/discord-mark";
import { MemberPhotos } from "@/components/member-photos";
import { RecentDrops } from "@/components/recent-drops";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { SupportedSites } from "@/components/supported-sites";
import { PAGE_WIDTH } from "@/components/ui/styles";
import { getCheckoutTotals, getRecentDrops } from "@/db/queries/public";
import { currentViewer } from "@/lib/auth/guard";
import { count } from "@/lib/format";

/**
 * Rendered per request, not ISR.
 *
 * ISR would prerender this page during `next build` -- which happens inside the Docker
 * build, where there is no database and must not be one. Giving CI a tunnel into Cloud
 * SQL just to produce an image is a far worse trade than a few indexed queries per
 * request on a site serving a 66-person Discord.
 *
 * If traffic ever makes that untrue, the upgrade is `cacheComponents: true` plus
 * `"use cache"` on the query functions, which caches the data without making the route
 * a build-time artifact. Deliberately not done now: it changes rendering semantics
 * app-wide.
 */
export const dynamic = "force-dynamic";

const DISCORD_INVITE = process.env.DISCORD_INVITE_URL ?? "#";

function Total({ label, value }: { label: string; value: number }) {
  return (
    // column-reverse puts the figure on top while the markup keeps dt before dd.
    <div className="flex flex-col-reverse">
      <dt className="text-sm text-[var(--color-muted)]">{label}</dt>
      <dd className="text-3xl font-bold tracking-tight text-white">{count(value)}</dd>
    </div>
  );
}

export default async function HomePage() {
  const [totals, drops, viewer] = await Promise.all([
    getCheckoutTotals(),
    getRecentDrops(),
    // Only decides between "Sign in" and "Dashboard". Costs nothing for a signed-out
    // visitor -- with no session cookie this never reaches the database.
    currentViewer(),
  ]);

  return (
    <>
      <SiteHeader signedIn={viewer !== null} />

      <main className={`mx-auto ${PAGE_WIDTH} px-5`}>
        <section className="flex flex-col gap-10 py-10 lg:flex-row lg:items-center lg:gap-16 lg:py-12">
          <div className="flex-1">
            <h1 className="text-4xl leading-[1.05] font-bold tracking-tight text-balance text-white sm:text-5xl xl:text-6xl">
              Automated checkout for <span className="whitespace-nowrap">high-demand</span>{" "}
              collectibles
            </h1>
            <p className="mt-5 text-lg text-pretty text-[var(--color-muted)]">
              We check out trading cards and other items that sell out in seconds. You pay the
              retailer directly, plus a small fee to us per item.
            </p>
            {!viewer && (
              <a
                href={DISCORD_INVITE}
                className="mt-8 inline-flex items-center gap-2.5 rounded-control bg-[var(--color-brand)] px-6 py-3 font-semibold text-[var(--color-on-brand)] transition-colors hover:bg-[var(--color-brand-dark)]"
              >
                <DiscordMark />
                Join the Discord server
              </a>
            )}
            <dl className="mt-10 flex flex-wrap gap-x-8 gap-y-4 sm:gap-x-14">
              <Total label="Checkouts" value={totals.checkouts} />
              <Total label="Items" value={totals.items} />
              <Total label="Members" value={totals.members} />
            </dl>
          </div>

          {/* Photos rather than quotes. The Testimonial table is left in place -- nothing is
              deleted, so text quotes can come back without rebuilding anything. */}
          <div className="lg:flex-1 lg:empty:hidden">
            <MemberPhotos />
          </div>
        </section>

        <SupportedSites />
        <RecentDrops drops={drops} />
      </main>

      <SiteFooter />
    </>
  );
}
