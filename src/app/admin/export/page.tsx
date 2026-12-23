import { notFound } from "next/navigation";
import { ExportPage } from "@/components/export/export-page";
import { MemberHeader } from "@/components/member-header";
import { SiteFooter } from "@/components/site-shell";
import { MEMBER_PAGE } from "@/components/ui/styles";
import { getShikariInstances, getShikariMembers } from "@/db/queries/shikari";
import { getValorSkus } from "@/db/queries/valor";
import { operatorId } from "@/lib/auth/admin-scope";
import { requireAdmin } from "@/lib/auth/guard";

/**
 * Quick exports: drop-day setup in one place. Each Shikari and Valor instance's own backup goes
 * in, the vault's profiles, logins, app passwords and drop picks are written into it, and the
 * same file comes back out. The backup never leaves the browser -- see lib/shikari/sqlite.ts.
 *
 * THE OPERATOR'S PAGE ALONE -- not every full admin's, and never a runner's. Everything here
 * loads the operator's own bots with the operator's own assignments; to anyone else the
 * route 404s, like the admin pages do for members, so it isn't there to probe.
 */
export const dynamic = "force-dynamic";

export const metadata = { robots: { index: false, follow: false } };

export default async function AdminExportPage() {
  const viewer = await requireAdmin();
  if (viewer.discordUserId !== operatorId()) notFound();

  const [members, saved, skus] = await Promise.all([
    getShikariMembers(viewer.discordUserId),
    getShikariInstances(),
    getValorSkus(viewer.discordUserId),
  ]);

  return (
    <>
      <MemberHeader viewer={viewer} />
      <main className={MEMBER_PAGE}>
        <ExportPage members={members} saved={saved} skus={skus} />
      </main>
      <SiteFooter />
    </>
  );
}
