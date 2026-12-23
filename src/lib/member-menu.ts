import { hasAdminArea, type AdminSites } from "@/lib/auth/admin-scope";
import { genKindsOf } from "@/lib/auth/staff";
import { plural } from "@/lib/format";

/**
 * What's in the signed-in menu, for each kind of viewer. Pure: member-header.tsx reads the
 * counts and member-menu.tsx draws it.
 *
 * A link here is a convenience, never a permission. Every page behind one guards itself.
 */

export type MenuLink = {
  href: string;
  label: string;
  /** Things on that page waiting for this person. */
  waiting: number;
  /** The count in words, for a screen reader: "3 payments to confirm". */
  waitingLabel: string | null;
};

export type MemberMenu = { main: MenuLink[]; admin: MenuLink[] };

export type MenuCounts = {
  /** Generation requests nobody has claimed, of the kinds they claim. */
  requests: number;
  /** Payments members marked sent. */
  payments: number;
  /** Profile changes to confirm. */
  changes: number;
};

type MenuViewer = {
  discordUserId: string;
  isAdmin: boolean;
  isServices: boolean;
  adminSites: AdminSites;
};

function link(href: string, label: string, waiting = 0, thing = ""): MenuLink {
  return {
    href,
    label,
    waiting,
    waitingLabel: waiting > 0 ? `${waiting} ${plural(waiting, thing)} to confirm` : null,
  };
}

export function memberMenu(
  viewer: MenuViewer,
  counts: MenuCounts,
  operator: string | null,
): MemberMenu {
  const main = [
    link("/dashboard", "Dashboard"),
    link("/dashboard/profiles", "Profiles"),
    link("/dashboard/products", "Products"),
    link("/dashboard/marketplace", "Marketplace"),
  ];
  // The generation queue: the Services team, peacemaker, or a full admin.
  if (genKindsOf(viewer).length > 0) {
    main.push({
      ...link("/dashboard/services", "Services", counts.requests),
      waitingLabel:
        counts.requests > 0
          ? `${counts.requests} ${plural(counts.requests, "request")} to claim`
          : null,
    });
  }

  const admin: MenuLink[] = [];
  if (hasAdminArea(viewer.adminSites)) {
    admin.push(
      link("/admin/charges", "Charges", counts.payments, "payment"),
      link("/admin/profiles", "Profiles", counts.changes, "change"),
    );
    // One serves every retailer its inbox is used on, so a runner has no share of them.
    if (viewer.isAdmin) admin.push(link("/admin/imap", "App passwords"));
    // Exports load the operator's own bots.
    if (operator !== null && viewer.discordUserId === operator) {
      admin.push(link("/admin/export", "Export"));
    }
  }
  return { main, admin };
}

/**
 * The link for the page being shown: the longest one it sits under, so a charge
 * (/dashboard/charges/…) is under Dashboard and a claim is under Marketplace.
 */
export function currentHref(menu: MemberMenu, pathname: string): string | null {
  const under = [...menu.main, ...menu.admin]
    .map((item) => item.href)
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`));
  return under.sort((a, b) => b.length - a.length)[0] ?? null;
}
