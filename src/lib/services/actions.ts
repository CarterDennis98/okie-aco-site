"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { getGenPricing, getGenSpecials } from "@/db/queries/services";
import { VaultEntity } from "@/generated/prisma/enums";
import { requireMember } from "@/lib/auth/guard";
import { postWebhook, siteUrl } from "@/lib/discord/webhook";
import { money } from "@/lib/money";
import { newRequestPost } from "@/lib/services/messages";
import { quote } from "@/lib/services/pricing";
import { parseGenRequest } from "@/lib/services/request-input";
import { decrypt } from "@/lib/vault/crypto";

/**
 * A member's side of generation services: asking, withdrawing an unclaimed request, and
 * collecting what was made.
 *
 * Every write is the signed-in member's own -- the id comes from the guard, never the request.
 * The price is worked out HERE, from the prices and specials as they stand, never taken from the
 * form; the form's total only has to agree with it, so a price changed while the page sat open
 * is shown to the member again rather than charged behind their back.
 */

export type SubmitResult =
  | { ok: true; id: string; number: number }
  | { ok: false; error: string; totalCents?: number };

/** One member can't fill the queue: a few waiting at a time is plenty. */
const MAX_OPEN_PER_MEMBER = 5;

const submitInput = z
  .object({
    source: z.enum(["HME", "OWN"]),
    count: z.string().max(10).default(""),
    // 750 addresses at 254 characters is under 200k; the cap is a guard, not the rule.
    ownEmails: z.string().max(200_000).default(""),
    target: z.boolean(),
    pkc: z.boolean(),
    note: z.string().max(2_000).default(""),
    /** What the form showed. Must match what the server works out. */
    expectedTotalCents: z.number().int().nonnegative(),
  })
  .strict();

export async function submitGenRequest(raw: unknown): Promise<SubmitResult> {
  const viewer = await requireMember();
  const parsed = submitInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't send. Reload the page and try again." };

  const [prices, specials] = await Promise.all([getGenPricing(), getGenSpecials(true)]);
  const checked = parseGenRequest(parsed.data, prices);
  if (!checked.ok) return { ok: false, error: checked.error };
  const input = checked.value;

  const priced = quote(
    { source: input.source, emailCount: input.emailCount, target: input.target, pkc: input.pkc },
    prices,
    specials,
  );
  if (priced.lines.length === 0) return { ok: false, error: "Pick at least one service." };
  if (priced.totalCents !== parsed.data.expectedTotalCents) {
    return {
      ok: false,
      error: `The price changed while this page was open — it's ${money(priced.totalCents)} now. Check it and send again.`,
      totalCents: priced.totalCents,
    };
  }

  const waiting = await prisma.genRequest.count({
    where: { discordUserId: viewer.discordUserId, status: "OPEN" },
  });
  if (waiting >= MAX_OPEN_PER_MEMBER) {
    return {
      ok: false,
      error: `You have ${waiting} requests waiting to be claimed. Wait for one to be picked up, or cancel one.`,
    };
  }

  const line = (key: "hme" | "target" | "pkc") => priced.lines.find((l) => l.key === key);
  const request = await prisma.genRequest.create({
    data: {
      discordUserId: viewer.discordUserId,
      emailSource: input.source,
      emailCount: input.emailCount,
      ownEmails: input.ownEmails ? input.ownEmails.join("\n") : null,
      wantsTarget: input.target,
      wantsPkc: input.pkc,
      note: input.note,
      // The unit prices quoted, kept even for a service not asked for, so the page can say
      // what each one cost at the time.
      hmeUnitCents: line("hme")?.unitCents ?? prices.hmeCents,
      targetUnitCents: line("target")?.unitCents ?? prices.targetCents,
      pkcUnitCents: line("pkc")?.unitCents ?? prices.pkcCents,
      subtotalCents: priced.subtotalCents,
      discountCents: priced.special?.discountCents ?? 0,
      totalCents: priced.totalCents,
      specialName: priced.special?.name ?? null,
    },
    select: { id: true, number: true },
  });

  // #aco-notifications: the Services team works from it, and peace can see it, which is fine.
  await postWebhook(
    process.env.DISCORD_PAYMENT_WEBHOOK_URL,
    {
      content: newRequestPost({
        number: request.number,
        memberName: viewer.displayName,
        asked: {
          emailSource: input.source,
          emailCount: input.emailCount,
          wantsTarget: input.target,
          wantsPkc: input.pkc,
        },
        totalCents: priced.totalCents,
        specialName: priced.special?.name ?? null,
        url: siteUrl(`/dashboard/services/${request.id}`),
      }),
    },
    "services: new request",
  );

  revalidatePath("/dashboard/profiles");
  revalidatePath("/dashboard/services");
  return { ok: true, id: request.id, number: request.number };
}

const idInput = z.object({ id: z.uuid() }).strict();

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

/** Withdrawing a request nobody has claimed yet. Once someone has, it's theirs to sort out. */
export async function cancelMyGenRequest(raw: unknown): Promise<ActionResult> {
  const viewer = await requireMember();
  const parsed = idInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };

  const { count } = await prisma.genRequest.updateMany({
    where: { id: parsed.data.id, discordUserId: viewer.discordUserId, status: "OPEN" },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancelledBy: viewer.discordUserId,
      cancelReason: "Withdrawn by the member before anyone claimed it.",
    },
  });
  if (count === 0) {
    return {
      ok: false,
      error: "It's already been claimed, so it can't be withdrawn here — DM whoever claimed it.",
    };
  }
  revalidatePath("/dashboard/profiles");
  revalidatePath(`/dashboard/services/${parsed.data.id}`);
  return { ok: true };
}

export type ResultsReveal =
  | { ok: true; hmeEmails: string; targetAccounts: string }
  | { ok: false; error: string };

/**
 * What was made, for the member once it's done -- or for whoever is making it, any time. The
 * Target logins are decrypted here and nowhere else, and the reveal is logged first, like an app
 * password's (reveal.ts).
 */
export async function revealGenResults(raw: unknown): Promise<ResultsReveal> {
  const viewer = await requireMember();
  const parsed = idInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };

  const worker = viewer.isAdmin
    ? { id: parsed.data.id }
    : { id: parsed.data.id, claimedBy: viewer.discordUserId };
  const row = await prisma.genRequest.findFirst({
    where: viewer.isServices
      ? { OR: [{ id: parsed.data.id, discordUserId: viewer.discordUserId, status: "COMPLETED" }, worker] }
      : { id: parsed.data.id, discordUserId: viewer.discordUserId, status: "COMPLETED" },
    select: { id: true, discordUserId: true, hmeEmails: true, targetAccountsEnc: true },
  });
  if (!row) return { ok: false, error: "Nothing to show for that request yet." };

  let targetAccounts = "";
  if (row.targetAccountsEnc) {
    await prisma.vaultReveal.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        ownerDiscordId: row.discordUserId,
        entity: VaultEntity.GEN_REQUEST,
        entityId: row.id,
        field: "target_accounts",
        onBehalf: viewer.discordUserId !== row.discordUserId,
      },
    });
    try {
      targetAccounts = decrypt(row.targetAccountsEnc, { entity: "gen_request", field: "target_accounts" });
    } catch {
      return { ok: false, error: "The saved Target logins couldn't be decrypted. Ask the team to re-enter them." };
    }
  }
  return { ok: true, hmeEmails: row.hmeEmails ?? "", targetAccounts };
}
