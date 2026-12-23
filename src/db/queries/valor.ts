import "server-only";

import { prisma } from "@/db/client";
import { getSkusForProfiles } from "@/db/queries/products";
import { siteStyle } from "@/lib/sites";
import { groupBySkus } from "@/lib/valor/sku-groups";
import { VALOR_PKC_SITE, VALOR_POSITIONS, splitPkc, type ValorPosition } from "@/lib/valor/split";
import { NO_OPEN_ERROR } from "@/lib/vault/profile-errors";

/** Pokémon Center's SKU sign-ups, as a Valor export would build them (sku-groups.ts). */
export type ValorSkus = {
  /** The SKUs posted, in page order. None: building from sign-ups isn't offered. */
  products: { sku: string; name: string }[];
  /** The "ACO - <SKUs>" groups, in build order, with each instance's profiles in each. */
  groups: { skus: string[]; profiles: Record<ValorPosition, number> }[];
};

/**
 * For the Export page, which picks a proxy list per group. Split between the instances by the
 * same rule the export splits by (valor/split.ts). The operator's only -- the page checks before
 * calling. Nothing here decrypts.
 */
export async function getValorSkus(operatorId: string): Promise<ValorSkus> {
  const profiles = await prisma.vaultProfile.findMany({
    where: {
      siteKey: VALOR_PKC_SITE,
      active: true,
      // As the build reads them: none flagged with an error (lib/vault/profile-errors.ts).
      ...NO_OPEN_ERROR,
      account: { assigneeId: operatorId },
      // The operator's own are kept in Valor by hand, and left out.
      NOT: { discordUserId: operatorId },
    },
    select: { id: true, name: true, discordUserId: true },
  });
  const split = splitPkc(profiles, siteStyle(VALOR_PKC_SITE).profileSoftCap);
  const placed = VALOR_POSITIONS.flatMap((position) =>
    [...split[position].main, ...split[position].backup].map((p) => ({ ...p, position })),
  );
  const { skus, catalog } = await getSkusForProfiles(VALOR_PKC_SITE, placed);
  const { groups } = groupBySkus(
    placed.map((p) => ({ item: p, skus: skus.get(p.id) ?? [] })),
    catalog.map((p) => p.sku),
  );
  const on = (members: { position: ValorPosition }[], position: ValorPosition) =>
    members.filter((p) => p.position === position).length;

  return {
    products: catalog.map((p) => ({ sku: p.sku, name: p.name })),
    groups: groups.map((g) => ({
      skus: g.skus,
      profiles: { 1: on(g.members, 1), 2: on(g.members, 2) },
    })),
  };
}
