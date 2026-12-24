import "server-only";

import { prisma } from "@/db/client";
import {
  defaultInstanceConfig,
  readInstanceConfig,
  type ShikariInstanceConfig,
} from "@/lib/shikari/config";

/**
 * Reads for the Shikari export page. The operator's only -- the page checks before calling.
 *
 * Nothing here decrypts; the export's secrets come from lib/shikari/payload.ts, once the
 * operator asks for a build, and are audited there.
 */

export const SHIKARI_SITE = "target";

/**
 * How Shikari is set up, as the last export left it, or as a fresh one is.
 *
 * The first row: while there were several instances (until 2026-12-24) each had one, and the
 * first was the main bot's, which is the one still running.
 */
export async function getShikariConfig(): Promise<ShikariInstanceConfig> {
  const row = await prisma.shikariInstance.findFirst({ orderBy: { position: "asc" } });
  return row ? readInstanceConfig(row.config) : defaultInstanceConfig();
}
