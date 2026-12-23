import type { GenStatus } from "@/generated/prisma/enums";
import { money } from "@/lib/money";

/**
 * Where an account request is, in the words every list and page uses. The member whose request
 * it is reads what they owe where everyone else reads that it isn't paid.
 */
export function statusWord(
  request: { status: GenStatus; totalCents: number },
  mine = false,
): string {
  switch (request.status) {
    case "OPEN":
      return "Not claimed yet";
    case "CLAIMED":
      return mine ? `Pay ${money(request.totalCents)}` : "Not paid yet";
    case "PAID":
      return "Paid";
    case "COMPLETED":
      return "Done";
    case "CANCELLED":
      return "Cancelled";
  }
}
