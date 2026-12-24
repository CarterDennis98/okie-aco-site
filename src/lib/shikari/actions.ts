"use server";

import { prisma } from "@/db/client";
import type { Prisma } from "@/generated/prisma/client";
import { operatorId } from "@/lib/auth/admin-scope";
import { requireAdmin } from "@/lib/auth/guard";
import { shikariInstanceConfig } from "@/lib/shikari/config";
import { buildShikariPayload, type PayloadResult } from "@/lib/shikari/payload";

/** The one row Shikari's setup is kept in. */
const POSITION = 1;

/**
 * The Shikari export's one server step: save how it is set up, and hand back what the vault
 * says it should hold.
 *
 * THE OPERATOR ONLY -- the first ADMIN_DISCORD_IDS entry, not every full admin. Shikari is
 * the operator's bot, loaded with the operator's assignments, so this is the operator's tool
 * the way ACO credit is. Checked here, where the secrets are, and not only by
 * the page that shows the button: a Server Action is a public POST endpoint.
 */
export async function prepareShikariExport(raw: unknown): Promise<PayloadResult> {
  const viewer = await requireAdmin();
  if (viewer.discordUserId !== operatorId()) {
    return { ok: false, error: "Only the operator exports to Shikari." };
  }

  const parsed = shikariInstanceConfig.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "That setup didn't come through. Reload the page and try again." };
  }
  const saved = {
    config: parsed.data as Prisma.InputJsonValue,
    updatedBy: viewer.discordUserId,
  };

  // Saved first: the choices are worth keeping for next time even if this build is refused.
  // Any other row is an instance's from when there were several.
  await prisma.$transaction([
    prisma.shikariInstance.deleteMany({ where: { position: { not: POSITION } } }),
    prisma.shikariInstance.upsert({
      where: { position: POSITION },
      create: { position: POSITION, ...saved },
      update: saved,
    }),
  ]);

  try {
    return await buildShikariPayload(viewer.discordUserId, parsed.data);
  } catch (error) {
    // The message only, like every other action here: a vault error is written never to carry
    // plaintext, and the full error object can.
    console.error(
      "shikari: building the export failed",
      error instanceof Error ? error.message : "unknown",
    );
    return {
      ok: false,
      error: "The saved profiles couldn't be read, so nothing was exported. Try again.",
    };
  }
}
