import { z } from "zod";
import { methodLabel } from "@/lib/billing/methods";
import { otherPayee } from "@/lib/billing/payees";

/**
 * A team member's own payment info: where a member pays them for a generation request they
 * claimed, or for a Marketplace win they listed. Each keeps their own on the site (Carter,
 * 2026-12-03), so a new staffer needs no deploy -- see StaffPayment in the schema.
 *
 * Plain data, no "server-only": the settings form validates with the same rules the action
 * enforces, and the request and claim pages render the line.
 */

/**
 * The methods a team member can list. The PAS list (billing/methods.ts) minus cash, which
 * nobody pays a stranger on Discord with; "other" carries anything else -- Apple Pay, a
 * crypto address -- in its own words.
 */
export const STAFF_METHODS = [
  { value: "venmo", label: "Venmo" },
  { value: "cashapp", label: "Cash App" },
  { value: "paypal", label: "PayPal" },
  { value: "zelle", label: "Zelle" },
  { value: "other", label: "Other" },
] as const;

export type StaffMethod = (typeof STAFF_METHODS)[number]["value"];

export type StaffHandle = { method: StaffMethod; value: string };

export type StaffPaymentInfo = {
  handles: StaffHandle[];
  /** "Friends & family only". */
  note: string | null;
  /** True when this came from payees.ts because they haven't saved their own yet. */
  fallback?: boolean;
};

/** Enough for every app anyone uses; a guard against a runaway form, not a real limit. */
export const MAX_HANDLES = 6;
export const MAX_HANDLE_LENGTH = 80;
export const MAX_NOTE_LENGTH = 200;

const METHOD_VALUES = STAFF_METHODS.map((m) => m.value) as [StaffMethod, ...StaffMethod[]];

const handleSchema = z.object({
  method: z.enum(METHOD_VALUES),
  value: z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().min(1, "Fill in each handle, or remove it.").max(MAX_HANDLE_LENGTH)),
});

export const staffPaymentInput = z
  .object({
    // At least one: a member who owes this person money is sent exactly this.
    handles: z
      .array(handleSchema)
      .min(1, "Add at least one way to pay you.")
      .max(MAX_HANDLES, `At most ${MAX_HANDLES} handles.`),
    note: z
      .string()
      .max(MAX_NOTE_LENGTH)
      .transform((v) => v.replace(/\s+/g, " ").trim() || null)
      .nullable()
      .default(null),
  })
  .strict();

/**
 * Handles as stored, tolerantly: a JSON column takes anything, so an entry that doesn't parse
 * is dropped rather than crashing a page that only wanted to show the rest.
 */
export function parseStoredHandles(json: unknown): StaffHandle[] {
  if (!Array.isArray(json)) return [];
  const handles: StaffHandle[] = [];
  for (const entry of json) {
    const parsed = handleSchema.safeParse(entry);
    if (parsed.success) handles.push(parsed.data);
  }
  return handles.slice(0, MAX_HANDLES);
}

const LABELS = new Map<string, string>(STAFF_METHODS.map((m) => [m.value, m.label]));

/** "Venmo", "Cash App" -- falls back to the PAS list's wording for anything older. */
export function staffMethodLabel(method: string): string {
  return LABELS.get(method) ?? methodLabel(method);
}

/** "Venmo @okie · Zelle (405) 555-0100" -- one line of how to pay them. */
export function paymentLine(info: Pick<StaffPaymentInfo, "handles">): string {
  return info.handles
    .map((h) => (h.method === "other" ? h.value : `${staffMethodLabel(h.method)} ${h.value}`))
    .join(" · ");
}

/** Why a team member can't claim yet. Said the same on every page and in every action. */
export const STAFF_PAYMENT_MISSING =
  "Save how members pay you, at the top of the Services or Marketplace page, first — the member is DMed it.";

/**
 * Whether this person can be claimed against: handles they saved themselves. Handles only
 * pre-filled from the PAS payee list don't count until they've checked and saved them.
 */
export function hasConfirmedPaymentInfo(info: StaffPaymentInfo | null | undefined): boolean {
  return Boolean(info && info.handles.length > 0 && !info.fallback);
}

/** Whether a member could actually pay them from this: at least one handle. */
export function hasPaymentInfo(info: StaffPaymentInfo | null | undefined): boolean {
  return Boolean(info && info.handles.length > 0);
}

/**
 * What a team member with no saved row starts from: their PAS payee handles, where they have
 * some (chess's Venmo and Zelle), so the people already paid through the site aren't asked to
 * type them again. Null for anyone else. Methods the staff list doesn't offer (cash) are dropped.
 */
export function fallbackPaymentInfo(discordUserId: string): StaffPaymentInfo | null {
  const payee = otherPayee(discordUserId);
  if (!payee) return null;
  const handles = payee.handles
    .filter((h) => LABELS.has(h.method))
    .map((h) => ({ method: h.method as StaffMethod, value: h.value }));
  return handles.length > 0 ? { handles, note: null, fallback: true } : null;
}
