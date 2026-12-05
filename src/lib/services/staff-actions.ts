"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/db/client";
import { getStaffPayment } from "@/db/queries/staff";
import type { Viewer } from "@/lib/auth/guard";
import { requireServices } from "@/lib/auth/guard";
import { outcomeSentence, sendRecordedDm } from "@/lib/discord/dm";
import { siteUrl } from "@/lib/discord/webhook";
import { parseCents } from "@/lib/money";
import {
  cancelledDm,
  claimedDm,
  completedDm,
  deliveredSummary,
  releasedDm,
} from "@/lib/services/messages";
import { MAX_EMAILS_CEILING, MAX_UNIT_CENTS } from "@/lib/services/pricing";
import {
  accountsText,
  mergeAccounts,
  parseAccountLines,
  parseEmailList,
} from "@/lib/services/request-input";
import { hasConfirmedPaymentInfo, paymentLine, STAFF_PAYMENT_MISSING } from "@/lib/staff/payment";
import { decrypt, encrypt } from "@/lib/vault/crypto";
import { revealCredential, type RevealResult } from "@/lib/vault/reveal";

/**
 * The Services team's side: claiming a request, confirming payment, handing the work back, and
 * setting prices and specials.
 *
 * Who may do what:
 *   - anyone with the Services role claims an OPEN request, cancels one nobody has claimed, and
 *     edits prices and specials;
 *   - only whoever claimed it (or a full admin) releases it, marks it paid, saves work, closes
 *     it, or cancels it once it's claimed.
 *
 * Every status change is a conditional update on the status it expects, so two people pressing
 * Claim at once can't both have it -- the second update matches nothing and says so.
 */

export type StaffResult = { ok: true; message?: string } | { ok: false; error: string };

const TARGET_BINDING = { entity: "gen_request", field: "target_accounts" } as const;

const idInput = z.object({ id: z.uuid() }).strict();

function refresh(id: string) {
  revalidatePath("/dashboard/services");
  revalidatePath(`/dashboard/services/${id}`);
  revalidatePath("/dashboard/profiles");
}

/** Only whoever claimed it -- or a full admin -- works on a claimed request. */
function workerWhere(viewer: Viewer, id: string) {
  return viewer.isAdmin ? { id } : { id, claimedBy: viewer.discordUserId };
}

export async function claimGenRequest(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = idInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { id } = parsed.data;

  // The DM tells the member how to pay; with nothing to tell them, don't take it. Handles
  // pre-filled from the PAS payee list count only once their owner has saved them: what a
  // member is told to pay is something that person confirmed.
  const payment = await getStaffPayment(viewer.discordUserId);
  if (!payment || !hasConfirmedPaymentInfo(payment)) {
    return { ok: false, error: STAFF_PAYMENT_MISSING };
  }

  const now = new Date();
  const { count } = await prisma.genRequest.updateMany({
    where: { id, status: "OPEN" },
    data: { status: "CLAIMED", claimedBy: viewer.discordUserId, claimedAt: now },
  });
  if (count === 0) return { ok: false, error: "Someone else claimed it first, or it was withdrawn." };

  const request = await prisma.genRequest.findUniqueOrThrow({
    where: { id },
    select: { number: true, discordUserId: true, totalCents: true },
  });
  const outcome = await sendRecordedDm({
    recipientId: request.discordUserId,
    kind: "gen_claimed",
    entityId: id,
    content: claimedDm({
      number: request.number,
      claimerName: viewer.displayName,
      claimerId: viewer.discordUserId,
      totalCents: request.totalCents,
      paymentLine: paymentLine(payment),
      paymentNote: payment.note,
      url: siteUrl(`/dashboard/services/${id}`),
    }),
  });

  refresh(id);
  return { ok: true, message: `It's yours. ${outcomeSentence(outcome, "the member")}` };
}

/** Handing a claimed request back to the queue, before any money has moved. */
export async function releaseGenRequest(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = idInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { id } = parsed.data;

  const before = await prisma.genRequest.findFirst({
    where: { ...workerWhere(viewer, id), status: "CLAIMED" },
    select: { number: true, discordUserId: true, claimedBy: true },
  });
  if (!before) {
    return { ok: false, error: "Only a claimed request that hasn't been paid can go back to the queue." };
  }
  const { count } = await prisma.genRequest.updateMany({
    where: { id, status: "CLAIMED", claimedBy: before.claimedBy },
    data: { status: "OPEN", claimedBy: null, claimedAt: null },
  });
  if (count === 0) return { ok: false, error: "It changed in the meantime. Reload the page." };

  const claimer = await prisma.discordMember.findUnique({
    where: { discordUserId: before.claimedBy ?? "" },
    select: { username: true, globalName: true },
  });
  const outcome = await sendRecordedDm({
    recipientId: before.discordUserId,
    kind: "gen_released",
    entityId: id,
    content: releasedDm({
      number: before.number,
      claimerName: claimer ? (claimer.globalName ?? claimer.username) : viewer.displayName,
      url: siteUrl(`/dashboard/services/${id}`),
    }),
  });

  refresh(id);
  return { ok: true, message: `Back in the queue. ${outcomeSentence(outcome, "the member")}` };
}

/** "The money arrived" -- the member sees it on their request, and work can start. */
export async function markGenPaid(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = idInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { id } = parsed.data;

  const { count } = await prisma.genRequest.updateMany({
    where: { ...workerWhere(viewer, id), status: "CLAIMED" },
    data: { status: "PAID", paidAt: new Date(), paidMarkedBy: viewer.discordUserId },
  });
  if (count === 0) return { ok: false, error: "Only a request you claimed, and haven't marked paid, can be." };
  refresh(id);
  return { ok: true };
}

const workInput = z
  .object({
    id: z.uuid(),
    hmeEmails: z.string().max(400_000).default(""),
    targetAccounts: z.string().max(600_000).default(""),
    /** append: add these to what's saved. replace: these are the whole list. */
    targetMode: z.enum(["append", "replace"]),
    pkcDone: z.boolean(),
  })
  .strict();

/**
 * Saving the work so far: the HMEs made, the Target logins, and whether the Pokémon Center
 * sign-ups are done. Only once paid -- the member was told work starts then -- and as often as
 * needed before it's closed.
 */
export async function saveGenWork(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = workInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page and try again." };
  const { id, targetMode, pkcDone } = parsed.data;

  const request = await prisma.genRequest.findFirst({
    where: { ...workerWhere(viewer, id), status: "PAID" },
    select: {
      emailSource: true,
      wantsTarget: true,
      wantsPkc: true,
      targetAccountsEnc: true,
      pkcDoneAt: true,
    },
  });
  if (!request) {
    return { ok: false, error: "Work is saved on a request you claimed, once it's marked paid." };
  }

  const hmes = parseEmailList(parsed.data.hmeEmails);
  if (hmes.invalid.length > 0) {
    return { ok: false, error: `Not an email address: ${hmes.invalid.slice(0, 3).join(", ")}` };
  }
  if (request.emailSource !== "HME" && hmes.emails.length > 0) {
    return { ok: false, error: "This request uses the member's own emails, so there are no HMEs to save." };
  }

  const added = parseAccountLines(parsed.data.targetAccounts);
  if (added.invalid.length > 0) {
    const lines = added.invalid.slice(0, 5).map((bad) => `line ${bad.line} (${bad.text})`);
    return { ok: false, error: `Not email:password — ${lines.join(", ")}` };
  }
  if (!request.wantsTarget && added.accounts.length > 0) {
    return { ok: false, error: "This request didn't ask for Target accounts." };
  }

  let accounts = added.accounts;
  if (targetMode === "append" && request.targetAccountsEnc) {
    let saved: string;
    try {
      saved = decrypt(request.targetAccountsEnc, TARGET_BINDING);
    } catch {
      return { ok: false, error: "The saved logins couldn't be decrypted. Use Replace and paste them all again." };
    }
    accounts = mergeAccounts(parseAccountLines(saved).accounts, added.accounts);
  }
  const keepTargets = targetMode === "append" && added.accounts.length === 0;

  await prisma.genRequest.update({
    where: { id },
    data: {
      hmeEmails: hmes.emails.length ? hmes.emails.join("\n") : null,
      hmeDelivered: hmes.emails.length,
      ...(keepTargets
        ? {}
        : {
            targetAccountsEnc: accounts.length ? encrypt(accountsText(accounts), TARGET_BINDING) : null,
            targetDelivered: accounts.length,
          }),
      pkcDoneAt: request.wantsPkc && pkcDone ? (request.pkcDoneAt ?? new Date()) : null,
    },
  });

  refresh(id);
  const counts = [
    request.emailSource === "HME" ? `${hmes.emails.length} HMEs` : null,
    request.wantsTarget
      ? `${keepTargets ? "Target logins unchanged" : `${accounts.length} Target logins`}`
      : null,
  ].filter(Boolean);
  return { ok: true, message: `Saved${counts.length ? ` — ${counts.join(", ")}` : ""}.` };
}

/** Closing a request: everything asked for is in, and the member is told to come and get it. */
export async function completeGenRequest(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = idInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { id } = parsed.data;

  const request = await prisma.genRequest.findFirst({
    where: { ...workerWhere(viewer, id), status: "PAID" },
    select: {
      number: true,
      discordUserId: true,
      claimedBy: true,
      emailSource: true,
      emailCount: true,
      wantsTarget: true,
      wantsPkc: true,
      hmeDelivered: true,
      targetDelivered: true,
      pkcDoneAt: true,
    },
  });
  if (!request) return { ok: false, error: "Only a paid request you claimed can be closed." };

  const missing: string[] = [];
  if (request.emailSource === "HME" && request.hmeDelivered === 0) missing.push("the HMEs");
  if (request.wantsTarget && request.targetDelivered === 0) missing.push("the Target logins");
  if (request.wantsPkc && !request.pkcDoneAt) missing.push("the Pokémon Center sign-ups ticked off");
  if (missing.length > 0) {
    return { ok: false, error: `Save ${missing.join(" and ")} before closing it.` };
  }

  const { count } = await prisma.genRequest.updateMany({
    where: { id, status: "PAID" },
    data: { status: "COMPLETED", completedAt: new Date() },
  });
  if (count === 0) return { ok: false, error: "It changed in the meantime. Reload the page." };

  const outcome = await sendRecordedDm({
    recipientId: request.discordUserId,
    kind: "gen_completed",
    entityId: id,
    content: completedDm({
      number: request.number,
      delivered: deliveredSummary({
        hmeDelivered: request.emailSource === "HME" ? request.hmeDelivered : 0,
        targetDelivered: request.wantsTarget ? request.targetDelivered : 0,
        pkcDone: request.wantsPkc,
        emailCount: request.emailCount,
      }),
      claimerId: request.claimedBy ?? viewer.discordUserId,
      url: siteUrl(`/dashboard/services/${id}`),
    }),
  });

  refresh(id);
  return { ok: true, message: `Closed. ${outcomeSentence(outcome, "the member")}` };
}

const cancelInput = z.object({ id: z.uuid(), reason: z.string().max(300).default("") }).strict();

/**
 * Cancelling. Anyone on the team can cancel a request nobody has claimed (a duplicate, a test);
 * once claimed, only whoever has it -- money may have changed hands, and they're the one to say.
 */
export async function cancelGenRequest(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = cancelInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };
  const { id } = parsed.data;
  const reason = parsed.data.reason.replace(/\s+/g, " ").trim() || null;

  const { count } = await prisma.genRequest.updateMany({
    where: {
      OR: [
        { id, status: "OPEN" },
        { ...workerWhere(viewer, id), status: { in: ["CLAIMED", "PAID"] } },
      ],
    },
    data: {
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancelledBy: viewer.discordUserId,
      cancelReason: reason,
    },
  });
  if (count === 0) {
    return { ok: false, error: "Only an open request, or one you claimed, can be cancelled — and not once it's done." };
  }

  const request = await prisma.genRequest.findUniqueOrThrow({
    where: { id },
    select: { number: true, discordUserId: true },
  });
  const outcome = await sendRecordedDm({
    recipientId: request.discordUserId,
    kind: "gen_cancelled",
    entityId: id,
    content: cancelledDm({
      number: request.number,
      byName: viewer.displayName,
      byId: viewer.discordUserId,
      reason,
      url: siteUrl(`/dashboard/services/${id}`),
    }),
  });

  refresh(id);
  return { ok: true, message: `Cancelled. ${outcomeSentence(outcome, "the member")}` };
}

// ---------------------------------------------------------------------------
// Prices and specials
// ---------------------------------------------------------------------------

const pricingInput = z
  .object({
    hme: z.string().max(12),
    target: z.string().max(12),
    pkc: z.string().max(12),
    maxEmails: z.string().max(6),
  })
  .strict();

export async function saveGenPricing(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = pricingInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };

  const cents = {
    hmeCents: parseCents(parsed.data.hme),
    targetCents: parseCents(parsed.data.target),
    pkcCents: parseCents(parsed.data.pkc),
  };
  for (const [key, value] of Object.entries(cents)) {
    if (value === null || value > MAX_UNIT_CENTS) {
      const name = key === "hmeCents" ? "HME" : key === "targetCents" ? "Target account" : "PKC sign-up";
      return { ok: false, error: `The ${name} price should be a dollar amount, like 0.50.` };
    }
  }
  const maxEmails = Number(parsed.data.maxEmails.trim());
  if (!Number.isInteger(maxEmails) || maxEmails < 1 || maxEmails > MAX_EMAILS_CEILING) {
    return { ok: false, error: `The email cap should be a whole number from 1 to ${MAX_EMAILS_CEILING}.` };
  }

  const data = {
    hmeCents: cents.hmeCents!,
    targetCents: cents.targetCents!,
    pkcCents: cents.pkcCents!,
    maxEmails,
    updatedBy: viewer.discordUserId,
  };
  const before = await prisma.genPricing.findUnique({ where: { id: 1 } });
  await prisma.$transaction([
    prisma.genPricing.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data }),
    prisma.adminAudit.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        action: "gen_pricing.update",
        entity: "gen_pricing",
        entityId: "1",
        before: before
          ? { hmeCents: before.hmeCents, targetCents: before.targetCents, pkcCents: before.pkcCents, maxEmails: before.maxEmails }
          : undefined,
        after: { hmeCents: data.hmeCents, targetCents: data.targetCents, pkcCents: data.pkcCents, maxEmails },
      },
    }),
  ]);

  revalidatePath("/dashboard/services");
  revalidatePath("/dashboard/profiles");
  return { ok: true, message: "Prices saved. Requests already sent keep the price they were quoted." };
}

const specialInput = z
  .object({
    id: z.uuid().nullable(),
    name: z.string().max(60),
    requiresHme: z.boolean(),
    requiresTarget: z.boolean(),
    requiresPkc: z.boolean(),
    minEmails: z.string().max(6),
    kind: z.enum(["BUNDLE_PRICE", "PERCENT_OFF", "AMOUNT_OFF"]),
    value: z.string().max(12),
    active: z.boolean(),
  })
  .strict();

export async function saveGenSpecial(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = specialInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That didn't save. Reload the page." };
  const input = parsed.data;

  const name = input.name.replace(/\s+/g, " ").trim();
  if (!name) return { ok: false, error: "Give the special a name members will see, like “Max bundle”." };
  if (!input.requiresHme && !input.requiresTarget && !input.requiresPkc) {
    return { ok: false, error: "Pick at least one service the special needs." };
  }
  const minEmails = Number(input.minEmails.trim());
  if (!Number.isInteger(minEmails) || minEmails < 1 || minEmails > MAX_EMAILS_CEILING) {
    return { ok: false, error: "The minimum should be a whole number of emails, 1 or more." };
  }

  let value: number | null;
  if (input.kind === "PERCENT_OFF") {
    const percent = Number(input.value.replace(/%/g, "").trim());
    value = Number.isInteger(percent) && percent >= 1 && percent <= 100 ? percent : null;
    if (value === null) return { ok: false, error: "The percent off should be a whole number from 1 to 100." };
  } else {
    value = parseCents(input.value);
    if (value === null || value < 1 || value > 1_000_000) {
      return { ok: false, error: "The amount should be in dollars, like 700 or 49.99." };
    }
  }

  const data = {
    name,
    requiresHme: input.requiresHme,
    requiresTarget: input.requiresTarget,
    requiresPkc: input.requiresPkc,
    minEmails,
    kind: input.kind,
    value,
    active: input.active,
  };

  if (input.id) {
    const before = await prisma.genSpecial.findUnique({ where: { id: input.id } });
    if (!before) return { ok: false, error: "That special was deleted. Reload the page." };
    await prisma.$transaction([
      prisma.genSpecial.update({ where: { id: input.id }, data }),
      prisma.adminAudit.create({
        data: {
          actorDiscordId: viewer.discordUserId,
          action: "gen_special.update",
          entity: "gen_special",
          entityId: input.id,
          before: { ...before, createdAt: before.createdAt.toISOString(), updatedAt: before.updatedAt.toISOString() },
          after: data,
        },
      }),
    ]);
  } else {
    const created = await prisma.genSpecial.create({ data: { ...data, createdBy: viewer.discordUserId } });
    await prisma.adminAudit.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        action: "gen_special.create",
        entity: "gen_special",
        entityId: created.id,
        after: data,
      },
    });
  }

  revalidatePath("/dashboard/services");
  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

export async function deleteGenSpecial(raw: unknown): Promise<StaffResult> {
  const viewer = await requireServices();
  const parsed = idInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Reload the page and try again." };

  const before = await prisma.genSpecial.findUnique({ where: { id: parsed.data.id } });
  if (!before) return { ok: true };
  await prisma.$transaction([
    prisma.genSpecial.delete({ where: { id: parsed.data.id } }),
    prisma.adminAudit.create({
      data: {
        actorDiscordId: viewer.discordUserId,
        action: "gen_special.delete",
        entity: "gen_special",
        entityId: parsed.data.id,
        before: { ...before, createdAt: before.createdAt.toISOString(), updatedAt: before.updatedAt.toISOString() },
      },
    }),
  ]);
  revalidatePath("/dashboard/services");
  revalidatePath("/dashboard/profiles");
  return { ok: true };
}

/**
 * The requester's IMAP app password, for whoever is working their request -- the codes for the
 * accounts being made land in that inbox. Only the claimer (or a full admin), only while it's
 * claimed or paid, and only the requester's own mailboxes -- just the one they picked for this
 * request, where it has one (requests from before the form asked have none, and keep every
 * inbox). `requestId` is bound by the page; the address arrives from the reveal control. Logged
 * in vault_reveals before it's decrypted.
 */
export async function revealGenMailboxPassword(requestId: string, form: FormData): Promise<RevealResult> {
  const viewer = await requireServices();
  const email = String(form.get("email") ?? "")
    .trim()
    .toLowerCase();
  if (!z.uuid().safeParse(requestId).success || !email) return { ok: false, error: "Missing address." };

  const request = await prisma.genRequest.findFirst({
    where: { ...workerWhere(viewer, requestId), status: { in: ["CLAIMED", "PAID"] } },
    select: { discordUserId: true, mailboxEmail: true },
  });
  if (!request) return { ok: false, error: "Only whoever is working this request can see its passwords." };

  const credential = await prisma.emailCredential.findFirst({
    where: { discordUserId: request.discordUserId, OR: [{ email }, { aliases: { some: { email } } }] },
    select: { id: true, email: true, appPasswordEnc: true, discordUserId: true },
  });
  // Compared once resolved, so an address forwarding into the picked inbox opens it too.
  if (credential && request.mailboxEmail && credential.email !== request.mailboxEmail) {
    return { ok: false, error: "That isn't the inbox picked for this request." };
  }
  return revealCredential(credential, viewer.discordUserId);
}
