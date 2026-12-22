import Link from "next/link";
import { Logo } from "@/components/brand";
import { MemberMenu } from "@/components/member-menu";
import { PAGE_WIDTH } from "@/components/ui/styles";
import { getPendingConfirmationCount } from "@/db/queries/admin-charges";
import { getPendingChangeCount } from "@/db/queries/admin-vault";
import { getOpenGenCount } from "@/db/queries/services";
import { hasAdminArea, operatorId, vaultScopeFor } from "@/lib/auth/admin-scope";
import { chargeScopeOf, type Viewer } from "@/lib/auth/guard";
import { claimableKindsOf } from "@/lib/auth/staff";
import { memberMenu } from "@/lib/member-menu";

/**
 * The header on every signed-in page, member and admin alike: the one menu, with what's
 * waiting for this person beside each link.
 *
 * `viewer` is what the page's own guard returned. This guards nothing.
 */
export async function MemberHeader({ viewer }: { viewer: Viewer }) {
  const showAdmin = hasAdminArea(viewer.adminSites);
  const [requests, payments, changes] = await Promise.all([
    // Zero, unqueried, for anyone who claims none.
    getOpenGenCount(claimableKindsOf(viewer)),
    // Each counts only what this admin handles: the charges owed to them, and the changes
    // waiting on their own bot.
    showAdmin ? getPendingConfirmationCount(chargeScopeOf(viewer)) : 0,
    showAdmin ? getPendingChangeCount(vaultScopeFor(viewer).scope) : 0,
  ]);

  return (
    <header className="sticky top-0 z-20 border-b border-[var(--color-edge)] bg-[var(--color-ink)]">
      <div className={`mx-auto flex ${PAGE_WIDTH} items-center gap-4 px-5 py-3`}>
        <Link href="/" aria-label="Okie ACO home" className="rounded-control">
          <Logo height={44} />
        </Link>
        <MemberMenu
          menu={memberMenu(viewer, { requests, payments, changes }, operatorId())}
          account={{
            name: viewer.displayName,
            avatarUrl: viewer.avatarUrl,
            isOg: viewer.isOg,
            signedInAs: viewer.signedInAs?.displayName ?? null,
          }}
        />
      </div>
    </header>
  );
}
