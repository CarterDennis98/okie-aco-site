import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminNav } from "@/components/admin-nav";
import { ShikariExport } from "@/components/export/shikari-export";
import { ValorExport } from "@/components/export/valor-export";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { SECTION_BAR, SECTION_TITLE, WIDE_PAGE } from "@/components/ui/styles";
import { getCatalog } from "@/db/queries/products";
import { getRaffles } from "@/db/queries/raffles";
import { SHIKARI_SITE, getShikariInstances, getShikariMembers } from "@/db/queries/shikari";
import { getValorOverview } from "@/db/queries/valor";
import { operatorId } from "@/lib/auth/admin-scope";
import { requireAdmin } from "@/lib/auth/guard";
import { MISC_LINE } from "@/lib/products/misc-line";
import { PKC_PRODUCTS_PATH, PKC_SITE } from "@/lib/products/pkc-input";
import { siteStyle } from "@/lib/sites";

/**
 * Quick exports: drop-day setup in one place.
 *
 * THE OPERATOR'S PAGE ALONE -- not every full admin's, and never a runner's. Everything here
 * loads the operator's own bots with the operator's own assignments; to anyone else the
 * route 404s, like the admin pages do for members, so it isn't there to probe.
 *
 * Shikari is the first: each instance's own backup goes in, the vault's profiles, logins,
 * mailboxes and drop picks are written into it in place, and the same file comes back out
 * after a review. The backup never leaves the browser -- see lib/shikari/sqlite.ts.
 *
 * Valor is the second, the same way: its two instances' backups take the Pokémon Center
 * profiles, split between them -- with their tasks built the default way or, while SKUs are
 * posted on Pokémon Center Products, from members' sign-ups -- and the second takes the Target
 * Miscellaneous line's picks, which Shikari runs too only on an instance set to -- see
 * lib/products/misc-line.ts.
 */
export const dynamic = "force-dynamic";

export const metadata = { robots: { index: false, follow: false } };

export default async function ExportPage() {
  const viewer = await requireAdmin();
  if (viewer.discordUserId !== operatorId()) notFound();

  const [members, saved, catalog, raffles, valor] = await Promise.all([
    getShikariMembers(viewer.discordUserId),
    getShikariInstances(),
    getCatalog(SHIKARI_SITE),
    getRaffles(SHIKARI_SITE, { includeClosed: true }),
    getValorOverview(viewer.discordUserId),
  ]);

  return (
    <>
      <SiteHeader signedIn wide />

      <main className={`mx-auto ${WIDE_PAGE} px-5 py-10 sm:py-14`}>
        {/* The operator's page alone (it 404s for anyone else), and the operator is a full
            admin, so every link is in the row. */}
        <AdminNav current="export" showImap showExport />

        <h1 className="mt-5 text-2xl font-bold tracking-tight text-white">Export</h1>
        <p className="mt-2 max-w-3xl text-sm text-[var(--color-muted)]">
          Quick exports for your own bots, built from what&rsquo;s on the site. Exporting never
          confirms a pending change — do that on the Admin page once the export is loaded.
        </p>

        <section className="mt-8">
          <h2 className={`${SECTION_TITLE} mb-1`}>
            <span aria-hidden className={SECTION_BAR} />
            Shikari
          </h2>
          <p className="mb-5 max-w-3xl text-sm text-[var(--color-muted)]">
            Add each instance&rsquo;s Shikari backup (the <code>.bak</code> file). It&rsquo;s read
            and rebuilt here in your browser — the file is never uploaded. Profiles, logins and
            mailboxes come from the vault, and products from{" "}
            <Link
              href="/dashboard/products"
              className="underline underline-offset-2 hover:text-[var(--color-fg)]"
            >
              {siteStyle(SHIKARI_SITE).label} Products
            </Link>{" "}
            ({catalog.length} listed
            {raffles.length > 0 &&
              `, and ${raffles.length} raffle${raffles.length === 1 ? "" : "s"}, each its own task group`}
            ).
          </p>
          <ShikariExport
            members={members}
            saved={saved}
            cap={siteStyle(SHIKARI_SITE).profileSoftCap ?? null}
            productCount={catalog.length}
          />
        </section>

        <section className="mt-12">
          <h2 className={`${SECTION_TITLE} mb-1`}>
            <span aria-hidden className={SECTION_BAR} />
            Valor
          </h2>
          <p className="mb-5 max-w-3xl text-sm text-[var(--color-muted)]">
            Add each Valor instance&rsquo;s backup (the setup <code>.zip</code> Valor exports).
            It&rsquo;s read and rebuilt here in your browser — the file is never uploaded, and it
            comes back as a zip to import into Valor. Pokémon Center profiles come from the vault,
            and their SKU sign-ups from{" "}
            <Link
              href={PKC_PRODUCTS_PATH}
              className="underline underline-offset-2 hover:text-[var(--color-fg)]"
            >
              {siteStyle(PKC_SITE).label} Products
            </Link>{" "}
            ({valor.skus.products.length === 0 ? "none" : valor.skus.products.length} posted); with
            &ldquo;Target tasks&rdquo; on, the second instance&rsquo;s Target tasks come from the{" "}
            {MISC_LINE} line on{" "}
            <Link
              href="/dashboard/products"
              className="underline underline-offset-2 hover:text-[var(--color-fg)]"
            >
              {siteStyle(SHIKARI_SITE).label} Products
            </Link>
            . Shikari runs that line too only on an instance with &ldquo;{MISC_LINE} tasks&rdquo;
            ticked.
          </p>
          <ValorExport overview={valor} />
        </section>
      </main>

      <SiteFooter wide />
    </>
  );
}
