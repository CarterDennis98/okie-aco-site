import { methodLabel, type PaymentMethod } from "@/lib/billing/methods";
import { siteKey } from "@/lib/sites";

/**
 * Who members pay, when it isn't the operator.
 *
 * Every bill carries a `payeeId`: the Discord id of the person its fees are owed to. The
 * operator is the default and needs no entry -- their bills point at the Discord payment
 * channel (DISCORD_PAYMENT_URL), exactly as every bill did before payees existed. Anyone
 * else a member can owe is listed here, with the handles to pay them at, which is what a
 * charge owed to them shows instead of that channel.
 *
 * Plain data, no "server-only": the charge page and the dashboard both render it, and
 * nothing here is secret -- handles are published to exactly the members who owe money.
 * It lives in code rather than the environment for the same reason: a changed handle is a
 * change to where people send money, and that belongs in the history.
 *
 * Kept in step with PAS_SITE_PAYEES in the bot (okie-aco-mirror/src/config.js), which
 * decides who each checkout's fees are owed to in the first place.
 */

export type PayeeHandle = { method: PaymentMethod; value: string };

export type Payee = {
  id: string;
  /** How members see them named, on the DM and on the charge. */
  name: string;
  /**
   * The retailers whose fees are owed to them -- the same list the bot splits bills by.
   * Read here to tell which of a member's checkouts a given bill actually covers.
   */
  sites: readonly string[];
  /** Where to pay them. Empty means ask them directly -- see payHint. */
  handles: readonly PayeeHandle[];
};

const PAYEES: readonly Payee[] = [
  {
    // Runs Stellar on Crunchyroll and Costco, his own Valor on Mattel, and every Menards
    // profile, so fees on all four are his -- Costco's since 2026-11-20, starting with its
    // first drop (11-19).
    id: "397045810996576266",
    name: "chess",
    sites: ["crunchyroll", "mattel", "menards", "costco"],
    handles: [
      { method: "venmo", value: "@TJ-Chess" },
      { method: "zelle", value: "(412) 512-8682" },
    ],
  },
  {
    // Runs Premium Bandai. No webhook reaches the bot from there, so /pas run never sees a
    // Bandai checkout: his fees are issued by hand from the charges page. See PasRun.adHoc.
    //
    // No handles yet -- a charge owed to him says to ask him directly (payHint) until they
    // are added here.
    id: "720050977444724868",
    name: "peacemaker",
    sites: ["premium-bandai"],
    handles: [],
  },
  {
    // Runs Alpine on Topps, so Topps fees are owed to CrispHeinz. No handles yet: a charge
    // says to ask on Discord (payHint) until they are added here.
    id: "1099014657127223417",
    name: "CrispHeinz",
    sites: ["topps"],
    handles: [],
  },
];

const BY_ID = new Map(PAYEES.map((payee) => [payee.id, payee]));

/** Every retailer somebody other than the operator is owed for. */
const CLAIMED_SITES = new Set(PAYEES.flatMap((payee) => payee.sites.map((s) => siteKey(s))));

/**
 * Who a fee on this retailer is owed to, when it isn't the operator; null when it is.
 *
 * The site's copy of the bot's `payees.forSite`: Crunchyroll, Mattel, Menards and Costco to
 * chess, Premium Bandai to peacemaker, Topps to CrispHeinz, everything else to whoever runs
 * billing. Keyed through siteKey, so Valor's "Mattel Creations" and Stellar's "Costco US" are
 * chess's too. Read by the
 * ad hoc fee, which has to reach the same answer /pas run would have -- a runner on Target
 * who issues one is not owed it, the operator is, exactly as for the rest of that night's
 * Target fees.
 */
export function payeeForSite(site: string | null | undefined): Payee | null {
  const key = siteKey(site);
  return PAYEES.find((payee) => payee.sites.some((s) => siteKey(s) === key)) ?? null;
}

/**
 * Whether a checkout on `site` is one a bill owed to `payeeId` covers, by retailer alone.
 *
 * A listed payee's bills cover their retailers; the operator's cover everything no one else
 * has claimed. Exact everywhere but a retailer in RUNNER_BILLED_SITES, where who ran the
 * checkout decides -- so a charge's breakdown asks billCoversCheckout instead.
 */
export function billCoversSite(payeeId: string, site: string | null): boolean {
  const key = siteKey(site);
  const payee = otherPayee(payeeId);
  if (payee) return payee.sites.some((s) => siteKey(s) === key);
  return !CLAIMED_SITES.has(key);
}

/**
 * Retailers where WHO RAN a checkout decides who its fee is owed to, not the retailer: one from
 * a runner's channel (RUNNER_CHANNELS) is theirs, and one from the operator's own bots is the
 * operator's. From 2026-12-05, when chess and CrispHeinz started running Pokémon Center drops
 * on their own Valors. The site's copy of PAS_RUNNER_BILLED_SITES in the bot
 * (okie-aco-mirror/src/config.js), which is what actually bills them.
 */
const RUNNER_BILLED_SITES: ReadonlySet<string> = new Set(["pokemon-center"]);

/**
 * Whose bot posts into each source channel, where it isn't the operator's -- by the channel a
 * checkout arrived on (`checkouts.discord_channel_id`). The bot stamps the same fact on each
 * mirrored post as its Runner field, which is what it bills by, so the two agree as long as
 * this matches `runner` in its VENDORS (okie-aco-mirror/src/events/messageCreate.js), whose
 * channel ids are SOURCE_CHANNELS_BOT_CHECKOUTS in its config.js.
 */
const RUNNER_CHANNELS: Readonly<Record<string, string>> = {
  "1552094259942002728": "397045810996576266", // chess's Stellar (Crunchyroll, Costco)
  "1554260403209637899": "1099014657127223417", // CrispHeinz's Alpine (Topps)
  "1554271999847698482": "397045810996576266", // chess's own Valor
  "1557772671293591583": "1099014657127223417", // CrispHeinz's own Valor
  "1566492672007479456": "1099014657127223417", // CrispHeinz's Makebot (Topps US and UK)
  "1568017350265933994": "397045810996576266", // chess's Hayha (Menards)
};

/** A checkout as a charge's breakdown reads it: its retailer, and the channel it came in on. */
export type BilledCheckout = { site: string | null; discordChannelId: string };

/**
 * Who a fee on this checkout is owed to, when it isn't the operator; null when it is.
 *
 * The retailer decides (payeeForSite), except on a retailer in RUNNER_BILLED_SITES, where a
 * checkout from a listed payee's own channel is theirs -- chess's Valor on Pokémon Center bills
 * chess. The site's copy of the bot's `payees.forCheckout`.
 */
export function payeeForCheckout(checkout: BilledCheckout): Payee | null {
  if (RUNNER_BILLED_SITES.has(siteKey(checkout.site))) {
    // Own keys only: a plain object inherits "constructor" and friends.
    const runner = Object.hasOwn(RUNNER_CHANNELS, checkout.discordChannelId)
      ? RUNNER_CHANNELS[checkout.discordChannelId]
      : null;
    const payee = otherPayee(runner);
    if (payee) return payee;
  }
  return payeeForSite(checkout.site);
}

/**
 * Whether a bill owed to `payeeId` covers this checkout.
 *
 * Mirrors how the bot splits a run, so a charge's breakdown shows the orders that bill was
 * actually for -- not the member's Target checkouts on chess's Crunchyroll charge, not his
 * Crunchyroll ones on the operator's, and on Pokémon Center only the orders that bill's
 * person's bot placed.
 */
export function billCoversCheckout(payeeId: string, checkout: BilledCheckout): boolean {
  const owedTo = payeeForCheckout(checkout);
  return otherPayee(payeeId) ? owedTo?.id === payeeId : owedTo === null;
}

/**
 * The person a charge is owed to, when it isn't the operator; null when it is.
 *
 * Null rather than an operator entry because the operator has never needed one: their
 * charges already have a way to be paid, and a second description of it here would be one
 * more thing to keep in step with the Discord channel.
 */
export function otherPayee(payeeId: string | null | undefined): Payee | null {
  return payeeId ? (BY_ID.get(payeeId) ?? null) : null;
}

/** "Cash App $okie · Venmo @okie" -- one line of how to pay them. */
export function handlesLine(payee: Payee): string {
  return payee.handles.map((h) => `${methodLabel(h.method)} ${h.value}`).join(" · ");
}

/** What to tell a member when a payee has listed no handles yet. */
export function payHint(payee: Payee): string {
  return payee.handles.length > 0
    ? handlesLine(payee)
    : `Message ${payee.name} on Discord for how to pay.`;
}

/**
 * The name to show an admin for who a charge is owed to.
 *
 * "you" for the viewer's own, the listed name for anyone else here, and "Okie ACO" for the
 * operator seen by somebody else -- which a runner who is not a payee meets when they issue a
 * fee by hand: a Target fee is the operator's whoever issues it. See issueAdHocFee.
 */
export function payeeLabel(payeeId: string, viewerId: string): string {
  if (payeeId === viewerId) return "you";
  return otherPayee(payeeId)?.name ?? "Okie ACO";
}
