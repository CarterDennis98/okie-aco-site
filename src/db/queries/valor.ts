import "server-only";

import { prisma } from "@/db/client";
import { getSetsInLine, getSkusForProfiles } from "@/db/queries/products";
import { MISC_LINE } from "@/lib/products/misc-line";
import { siteStyle } from "@/lib/sites";
import { groupBySkus } from "@/lib/valor/sku-groups";
import {
  VALOR_PKC_SITE,
  VALOR_POSITIONS,
  VALOR_TARGET_SITE,
  splitPkc,
  type ValorPosition,
} from "@/lib/valor/split";
import { NO_OPEN_ERROR } from "@/lib/vault/profile-errors";

/**
 * Counts for the Export page's Valor section: who each instance would run, by the same rule
 * the export splits by (valor/split.ts), and the groups SKU sign-ups would make. The
 * operator's only -- the page checks before calling. Nothing here decrypts.
 */

export type ValorOverview = {
  instances: { position: 1 | 2; main: number; backup: number }[];
  /** The operator's own active Pokémon Center profiles: kept in Valor by hand, left out. */
  own: number;
  /** Target profiles that picked from the Miscellaneous line, on the second instance. */
  misc: { profiles: number; members: number; products: number };
  /** Pokémon Center Products' sign-ups, as the export would build them (sku-groups.ts). */
  skus: {
    /** The SKUs posted, in page order. None: building from sign-ups isn't offered. */
    products: { sku: string; name: string }[];
    /** The "ACO - <SKUs>" groups, in build order, with each instance's profiles in each. */
    groups: { skus: string[]; profiles: Record<ValorPosition, number> }[];
    /** Profiles each instance runs that are signed up for nothing, so would get no task. */
    idle: Record<ValorPosition, number>;
  };
};

export async function getValorOverview(operatorId: string): Promise<ValorOverview> {
  const [pkc, own, target, miscSets] = await Promise.all([
    prisma.vaultProfile.findMany({
      where: {
        siteKey: VALOR_PKC_SITE,
        active: true,
        // As the build reads them: none flagged with an error (lib/vault/profile-errors.ts).
        ...NO_OPEN_ERROR,
        account: { assigneeId: operatorId },
        NOT: { discordUserId: operatorId },
      },
      select: { id: true, name: true, discordUserId: true },
    }),
    prisma.vaultProfile.count({
      where: { siteKey: VALOR_PKC_SITE, active: true, discordUserId: operatorId },
    }),
    prisma.vaultProfile.findMany({
      where: {
        siteKey: VALOR_TARGET_SITE,
        active: true,
        ...NO_OPEN_ERROR,
        account: { assigneeId: operatorId },
      },
      select: { id: true, discordUserId: true },
    }),
    getSetsInLine(VALOR_TARGET_SITE, MISC_LINE),
  ]);
  const split = splitPkc(pkc, siteStyle(VALOR_PKC_SITE).profileSoftCap);
  const placed = VALOR_POSITIONS.flatMap((position) =>
    [...split[position].main, ...split[position].backup].map((p) => ({ ...p, position })),
  );
  const [{ skus, catalog }, signUps] = await Promise.all([
    getSkusForProfiles(VALOR_TARGET_SITE, target),
    getSkusForProfiles(VALOR_PKC_SITE, placed),
  ]);
  const inLine = new Set(catalog.filter((p) => miscSets.has(p.setName)).map((p) => p.sku));
  const pickers = target.filter((p) => (skus.get(p.id) ?? []).some((sku) => inLine.has(sku)));

  const combos = groupBySkus(
    placed.map((p) => ({ item: p, skus: signUps.skus.get(p.id) ?? [] })),
    signUps.catalog.map((p) => p.sku),
  );
  const perInstance = (list: { position: ValorPosition }[]): Record<ValorPosition, number> => ({
    1: list.filter((p) => p.position === 1).length,
    2: list.filter((p) => p.position === 2).length,
  });

  return {
    instances: ([1, 2] as const).map((position) => ({
      position,
      main: split[position].main.length,
      backup: split[position].backup.length,
    })),
    own,
    misc: {
      profiles: pickers.length,
      members: new Set(pickers.map((p) => p.discordUserId)).size,
      products: inLine.size,
    },
    skus: {
      products: signUps.catalog.map((p) => ({ sku: p.sku, name: p.name })),
      groups: combos.groups.map((g) => ({ skus: g.skus, profiles: perInstance(g.members) })),
      idle: perInstance(combos.idle),
    },
  };
}
