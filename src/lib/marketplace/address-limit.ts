/**
 * Raffle wins and addresses: retailers usually ship only WINS_PER_ADDRESS of a raffle's orders
 * to one address and cancel the rest. A buyer about to put more than that on one address --
 * counting their earlier claims on the same raffle -- is warned, and goes on only once they've
 * said they understand. A warning, not a rule: whether those wins are honored is the seller's
 * call, and the seller is told.
 *
 * Pure, so the claim dialog can warn as the buyer picks and the server can check again.
 */

/** Orders of one raffle a retailer usually ships to one address. */
export const WINS_PER_ADDRESS = 2;

/** One product's listings this close in deadline are taken for the same raffle's wins. */
export const SAME_RAFFLE_MS = 3 * 86_400_000;

export type ShipAddress = {
  shipLine1: string;
  shipLine2: string | null;
  shipCity: string;
  shipState: string;
  shipPostalCode: string;
};

/** Where a win ships: a key that two spellings of one address share, and the address to name. */
export type ShipTo = { key: string; line: string };

/** USPS's abbreviations, so "123 Main Street" and "123 Main St" are one address. */
const ABBREVIATIONS: Record<string, string> = {
  street: "st",
  str: "st",
  avenue: "ave",
  av: "ave",
  road: "rd",
  drive: "dr",
  lane: "ln",
  court: "ct",
  boulevard: "blvd",
  place: "pl",
  circle: "cir",
  terrace: "ter",
  parkway: "pkwy",
  highway: "hwy",
  trail: "trl",
  square: "sq",
  north: "n",
  south: "s",
  east: "e",
  west: "w",
  northeast: "ne",
  northwest: "nw",
  southeast: "se",
  southwest: "sw",
};

/** Words that only say a unit follows: "Apt 4", "Unit 4", "Suite 4" and "#4" all leave "4". */
const UNIT_WORDS = new Set(["apt", "apartment", "unit", "ste", "suite", "rm", "room"]);

export function shipTo(address: ShipAddress): ShipTo {
  // Line 2 joins line 1, so a unit typed on either line counts the same.
  const words = `${address.shipLine1} ${address.shipLine2 ?? ""}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word !== "" && !UNIT_WORDS.has(word))
    .map((word) => ABBREVIATIONS[word] ?? word);
  // The first five digits: a ZIP+4 is the same address.
  const zip = address.shipPostalCode.replace(/\D/g, "").slice(0, 5) || address.shipPostalCode.trim().toLowerCase();
  const street = [address.shipLine1, address.shipLine2].map((part) => part?.trim()).filter(Boolean).join(" ");
  return { key: `${words.join(" ")}|${zip}`, line: `${street}, ${address.shipCity.trim()}, ${address.shipState.trim()}` };
}

/** A listing's product and deadline, or a claimed win's: enough to say two are one raffle's. */
export type RaffleRef = { siteKey: string; sku: string | null; name: string; deadline: Date };

export function sameRaffle(a: RaffleRef, b: RaffleRef): boolean {
  if (a.siteKey !== b.siteKey) return false;
  if (Math.abs(a.deadline.getTime() - b.deadline.getTime()) > SAME_RAFFLE_MS) return false;
  // Two SKUs are two products, whatever they're called; without both, the names decide.
  if (a.sku && b.sku) return a.sku.trim().toLowerCase() === b.sku.trim().toLowerCase();
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

/** An address a claim would put past the limit: this claim's wins there, and earlier ones. */
export type Crowded = ShipTo & { wins: number; earlier: number };

/** The addresses `wins` -- one entry per win -- would put past the limit, earlier claims counted. */
export function crowdedAddresses(wins: ShipTo[], earlier: ShipTo[]): Crowded[] {
  const here = new Map<string, Crowded>();
  for (const win of wins) {
    const entry = here.get(win.key) ?? { ...win, wins: 0, earlier: 0 };
    entry.wins += 1;
    here.set(win.key, entry);
  }
  // Only the addresses this claim uses: earlier wins elsewhere don't change anything here.
  for (const before of earlier) {
    const entry = here.get(before.key);
    if (entry) entry.earlier += 1;
  }
  return [...here.values()].filter((entry) => entry.wins + entry.earlier > WINS_PER_ADDRESS);
}

/** "3 wins would ship to 1 Main St, Tulsa, OK, counting 1 you already claimed." */
export function crowdedSentence(entry: Crowded): string {
  const earlier = entry.earlier > 0 ? `, counting ${entry.earlier} you already claimed` : "";
  return `${entry.wins + entry.earlier} wins would ship to ${entry.line}${earlier}.`;
}

/** On the claim, for both sides: which wins went past the limit, and that the buyer was told. */
export function crowdedEvent(entry: Crowded): string {
  return (
    `${entry.wins + entry.earlier} wins to ${entry.line}, past ${WINS_PER_ADDRESS} per address. ` +
    "The buyer was told the extra ones are likely to be cancelled."
  );
}

/**
 * The same, when the buyer's edit to a profile or address moved the wins there (claim-refresh.ts):
 * they were saving that, not the claim, so nobody asked them first.
 */
export function crowdedEditEvent(entry: Crowded): string {
  return (
    `${entry.wins + entry.earlier} wins to ${entry.line}, past ${WINS_PER_ADDRESS} per address, after the buyer ` +
    "edited where they ship. The extra ones are likely to be cancelled."
  );
}

/** The most wins any one of them puts on an address, for the seller's heads-up; null for none. */
export function mostOnOneAddress(crowded: Crowded[]): number | null {
  return crowded.length > 0 ? Math.max(...crowded.map((entry) => entry.wins + entry.earlier)) : null;
}

/** What going past the limit risks, as the buyer is told it. */
export const ADDRESS_LIMIT_RISK =
  `Raffle wins are usually limited to ${WINS_PER_ADDRESS} per address. Any past that are likely to be ` +
  "cancelled, and it's up to the seller whether to honor them.";
