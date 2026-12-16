import { SkuPage } from "@/components/products/sku-page";
import { requireMember } from "@/lib/auth/guard";
import { TOPPS_SITE } from "@/lib/products/topps-input";

/**
 * Topps Products: what's being run for a drop, and which of it a member wants to be run for.
 * See SkuPage.
 *
 * Topps's runners post here as well as full admins: CrispHeinz decides what he runs. What's
 * switched on narrows the files on the admin Profiles page -- the profiles, the logins and the
 * app passwords of who signed up, and nobody else's (filesBySignup, lib/products/sku-lists.ts).
 */
export const dynamic = "force-dynamic";

export default async function ToppsProductsPage() {
  const viewer = await requireMember();
  return <SkuPage site={TOPPS_SITE} viewer={viewer} />;
}
