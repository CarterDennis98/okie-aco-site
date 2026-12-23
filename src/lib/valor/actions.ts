"use server";

import { z } from "zod";
import { operatorId } from "@/lib/auth/admin-scope";
import { requireAdmin } from "@/lib/auth/guard";
import { buildValorPayload, type ValorPayloadResult } from "@/lib/valor/payload";

/**
 * The Valor export's one server step: what the vault says each asked-for instance should
 * hold. THE OPERATOR ONLY, as the Shikari export is (shikari/actions.ts) -- checked here,
 * where the secrets are, since a Server Action is a public POST endpoint.
 *
 * Nothing about the instances is saved: who runs where is a fixed rule (valor/split.ts), so
 * there is no setup to keep between drops. The choices -- whether the second instance runs
 * the Miscellaneous line's Target side, and whether the Pokémon Center tasks are built from
 * SKU sign-ups -- come with each request.
 */

const request = z
  .object({
    instances: z
      .array(z.union([z.literal(1), z.literal(2)]))
      .min(1)
      .max(2)
      .refine((list) => new Set(list).size === list.length, "Each instance once."),
    /** The second instance's "Miscellaneous tasks" box. A page from before it existed means on. */
    misc: z.boolean().default(true),
    /** How the Pokémon Center tasks are built. A page from before the choice means default. */
    pkc: z.enum(["default", "skus"]).default("default"),
  })
  .strict();

export async function prepareValorExport(raw: unknown): Promise<ValorPayloadResult> {
  const viewer = await requireAdmin();
  if (viewer.discordUserId !== operatorId()) {
    return { ok: false, error: "Only the operator exports to Valor." };
  }
  const parsed = request.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: "That request didn't come through. Reload the page and try again." };
  }
  try {
    return await buildValorPayload(
      viewer.discordUserId,
      parsed.data.instances,
      parsed.data.misc,
      parsed.data.pkc,
    );
  } catch (error) {
    // The message only, like every other action here: a vault error is written never to carry
    // plaintext, and the full error object can.
    console.error(
      "valor: building the export failed",
      error instanceof Error ? error.message : "unknown",
    );
    return {
      ok: false,
      error: "The saved profiles couldn't be read, so nothing was exported. Try again.",
    };
  }
}
