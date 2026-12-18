"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { getGenPricing, getGenSpecials } from "@/db/queries/services";
import { VaultEntity } from "@/generated/prisma/enums";
import { requireMember } from "@/lib/auth/guard";
import { BANDAI_GEN_ID, genKindsOf } from "@/lib/auth/staff";
import { sendRecordedDm } from "@/lib/discord/dm";
import { postWebhook, siteUrl } from "@/lib/discord/webhook";
import { money } from "@/lib/money";
import { bandaiRequestDm, newRequestPost } from "@/lib/services/messages";
import { bandaiQuote, quote } from "@/lib/services/pricing";
import { parseBandaiRequest, parseGenRequest } from "@/lib/services/request-input";
import { saveEmailCredential } from "@/lib/vault/actions";
import { decrypt } from "@/lib/vault/crypto";

/**
 * A member's side of generation services: asking -- the Services team for HMEs, Target accounts
 * and Pokémon Center sign-ups, or peacemaker for Premium Bandai accounts -- withdrawing an
 * unclaimed request, and collecting what was made.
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
    /**
     * Where the new accounts' verification codes arrive: one of the member's saved app
     * passwords, or a new one to save. Optional here only so a form left open from before it
     * asked gets told what's missing, rather than "reload the page".
     */
    mailbox: z
      .discriminatedUnion("kind", [
        z.object({ kind: z.literal("saved"), email: z.string().max(320) }).strict(),
        z.object({ kind: z.literal("new"), email: z.string().max(320), appPassword: z.string().max(200) }).strict(),
      ])
      .optional(),
  })
  .strict();

type MailboxChoice = z.infer<typeof submitInput>["mailbox"];

/**
 * The inbox a request's codes are read from, checked: a saved one must be the member's own; a
 * new one is saved through the vault's own action -- the same check on who serves the mail, the
 * same encryption and change log -- and is on their Email app passwords from then on.
 */
async function requestMailbox(
  choice: MailboxChoice,
  memberId: string,
): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  if (!choice) {
    return { ok: false, error: "Pick the inbox the verification codes arrive in, or add a new one." };
  }
  const email = choice.email.trim().toLowerCase();
  if (choice.kind === "saved") {
    const saved = await prisma.emailCredential.findFirst({
      where: { email, discordUserId: memberId },
      select: { email: true },
    });
    return saved
      ? { ok: true, email: saved.email }
      : { ok: false, error: "That inbox isn't one of your saved ones any more. Pick another, or add it as a new one." };
  }
  const form = new FormData();
  form.set("email", email);
  form.set("appPassword", choice.appPassword);
  const saved = await saveEmailCredential(form);
  return saved.ok ? { ok: true, email } : { ok: false, error: saved.error };
}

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

  const tooMany = await tooManyWaiting(viewer.discordUserId);
  if (tooMany) return { ok: false, error: tooMany };

  // Last of the checks, since adding a new inbox saves it: nothing above can refuse the request
  // after an app password has already been stored for it.
  const mailbox = await requestMailbox(parsed.data.mailbox, viewer.discordUserId);
  if (!mailbox.ok) return { ok: false, error: mailbox.error };

  const line = (key: "hme" | "target" | "pkc") => priced.lines.find((l) => l.key === key);
  const request = await prisma.genRequest.create({
    data: {
      discordUserId: viewer.discordUserId,
      kind: "SERVICES",
      emailSource: input.source,
      emailCount: input.emailCount,
      ownEmails: input.ownEmails ? input.ownEmails.join("\n") : null,
      wantsTarget: input.target,
      wantsPkc: input.pkc,
      note: input.note,
      mailboxEmail: mailbox.email,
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
          kind: "SERVICES",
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

/** Requests of either kind count: it's one queue a member could fill. */
async function tooManyWaiting(memberId: string): Promise<string | null> {
  const waiting = await prisma.genRequest.count({
    where: { discordUserId: memberId, status: "OPEN" },
  });
  return waiting >= MAX_OPEN_PER_MEMBER
    ? `You have ${waiting} requests waiting to be claimed. Wait for one to be picked up, or cancel one.`
    : null;
}

const bandaiInput = z
  .object({
    count: z.string().max(10).default(""),
    note: z.string().max(2_000).default(""),
    /** What the form showed. Must match what the server works out. */
    expectedTotalCents: z.number().int().nonnegative(),
  })
  .strict();

/**
 * Asking peacemaker for Premium Bandai accounts. Only a count and a note: he brings the email
 * accounts, so there's no inbox to pick and no list to paste. Priced here, from the fixed
 * prices (pricing.ts BANDAI_PRICES); no specials. He's DMed rather than #aco-notifications
 * posted, since nobody else can take it.
 */
export async function submitBandaiRequest(raw: unknown): Promise<SubmitResult> {
  const viewer = await requireMember();
  const parsed = bandaiInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't send. Reload the page and try again." };

  const checked = parseBandaiRequest(parsed.data);
  if (!checked.ok) return { ok: false, error: checked.error };
  const { count, note } = checked.value;

  const priced = bandaiQuote(count);
  if (priced.totalCents !== parsed.data.expectedTotalCents) {
    return {
      ok: false,
      error: `The price changed while this page was open — it's ${money(priced.totalCents)} now. Check it and send again.`,
      totalCents: priced.totalCents,
    };
  }

  const tooMany = await tooManyWaiting(viewer.discordUserId);
  if (tooMany) return { ok: false, error: tooMany };

  const request = await prisma.genRequest.create({
    data: {
      discordUserId: viewer.discordUserId,
      kind: "BANDAI",
      emailSource: null,
      emailCount: count,
      ownEmails: null,
      wantsTarget: false,
      wantsPkc: false,
      note,
      mailboxEmail: null,
      hmeUnitCents: 0,
      targetUnitCents: 0,
      pkcUnitCents: 0,
      bandaiUnitCents: priced.unitCents,
      subtotalCents: priced.totalCents,
      discountCents: 0,
      totalCents: priced.totalCents,
      specialName: null,
    },
    select: { id: true, number: true },
  });

  // Recorded like every DM, so the request's page can say whether he got it.
  await sendRecordedDm({
    recipientId: BANDAI_GEN_ID,
    kind: "gen_bandai_new",
    entityId: request.id,
    content: bandaiRequestDm({
      number: request.number,
      memberName: viewer.displayName,
      memberId: viewer.discordUserId,
      count,
      totalCents: priced.totalCents,
      note,
      url: siteUrl(`/dashboard/services/${request.id}`),
    }),
  });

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
  | { ok: true; hmeEmails: string; targetAccounts: string; bandaiEmails: string; bandaiLogins: string }
  | { ok: false; error: string };

/** The encrypted lists a request can hold, by the field each is bound to (crypto.ts). */
const SEALED = [
  { column: "targetAccountsEnc", field: "target_accounts", what: "Target logins" },
  { column: "bandaiEmailsEnc", field: "bandai_emails", what: "email accounts" },
  { column: "bandaiLoginsEnc", field: "bandai_logins", what: "Premium Bandai logins" },
] as const;

/**
 * What was made, for the member once it's done -- or for whoever is making it, any time. The
 * Target logins, and a Bandai request's email accounts and logins, are decrypted here and
 * nowhere else, and each reveal is logged first, like an app password's (reveal.ts).
 */
export async function revealGenResults(raw: unknown): Promise<ResultsReveal> {
  const viewer = await requireMember();
  const parsed = idInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };

  // Whoever is working it: its claimer, or a full admin -- and only on the kinds they work, so
  // a claim can't reach across them.
  const kinds = genKindsOf(viewer);
  const worker = {
    id: parsed.data.id,
    kind: { in: kinds },
    ...(viewer.isAdmin ? {} : { claimedBy: viewer.discordUserId }),
  };
  const own = { id: parsed.data.id, discordUserId: viewer.discordUserId, status: "COMPLETED" as const };
  const row = await prisma.genRequest.findFirst({
    where: kinds.length > 0 ? { OR: [own, worker] } : own,
    select: {
      id: true,
      discordUserId: true,
      hmeEmails: true,
      targetAccountsEnc: true,
      bandaiEmailsEnc: true,
      bandaiLoginsEnc: true,
    },
  });
  if (!row) return { ok: false, error: "Nothing to show for that request yet." };

  const opened = { target_accounts: "", bandai_emails: "", bandai_logins: "" };
  for (const { column, field, what } of SEALED) {
    const envelope = row[column];
    if (!envelope) continue;
    await prisma.vaultReveal.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        ownerDiscordId: row.discordUserId,
        entity: VaultEntity.GEN_REQUEST,
        entityId: row.id,
        field,
        onBehalf: viewer.discordUserId !== row.discordUserId,
      },
    });
    try {
      opened[field] = decrypt(envelope, { entity: "gen_request", field });
    } catch {
      return { ok: false, error: `The saved ${what} couldn't be decrypted. Ask whoever made them to re-enter them.` };
    }
  }
  return {
    ok: true,
    hmeEmails: row.hmeEmails ?? "",
    targetAccounts: opened.target_accounts,
    bandaiEmails: opened.bandai_emails,
    bandaiLogins: opened.bandai_logins,
  };
}
