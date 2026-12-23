import { ProductsPage } from "@/components/products/products-page";
import { requireMember } from "@/lib/auth/guard";
import { PKC_SITE } from "@/lib/products/pkc-input";

/**
 * Pokémon Center Products: the SKUs posted for a drop, and which a member wants to be run for.
 * See ProductsPage.
 *
 * What's switched on here is what the Valor export builds from when the operator chooses "SKU
 * sign-ups" -- a task group per combination of SKUs signed up for (lib/valor/build.ts) -- so a
 * change made before the export is a change that counts. Only full admins post here.
 */
export const dynamic = "force-dynamic";

export default async function PokemonCenterProductsPage() {
  const viewer = await requireMember();
  return <ProductsPage site={PKC_SITE} viewer={viewer} />;
}
