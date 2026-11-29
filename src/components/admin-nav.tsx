import Link from "next/link";
import { COUNT_WARN, NAV_LINK, NAV_LINK_OFF, NAV_LINK_ON } from "@/components/ui/styles";

export type AdminPage = "charges" | "profiles" | "imap" | "export";

/**
 * The row of links across the top of every admin page.
 *
 * Each page used to hand-roll its own row and leave itself out of it, so there was no "you
 * are here" -- and the rows had drifted (Export called the profiles page "Admin"). One row
 * now, in one order, with the current page in it: white, `aria-current`, and the small red
 * indicator from the style guide.
 *
 * The amber counts mirror the dashboard's: whichever admin page you're on, the others tell
 * you if they need you. A page passes the counts it already has; the current page's own
 * count is never shown, since the page itself is the list.
 */
export function AdminNav({
  current,
  showImap,
  showExport,
  pendingCharges = 0,
  pendingChanges = 0,
}: {
  current: AdminPage;
  /** Full admins only: mailboxes serve every retailer, so a runner has no slice of them. */
  showImap: boolean;
  /** The operator only: quick exports load the operator's own bots. */
  showExport: boolean;
  /** Payments members marked sent, waiting on confirmation. */
  pendingCharges?: number;
  /** Profile edits waiting to be confirmed. */
  pendingChanges?: number;
}) {
  const items: {
    page: AdminPage | null;
    href: string;
    label: string;
    count?: number;
    countLabel?: string;
  }[] = [
    {
      page: "charges",
      href: "/admin/charges",
      label: "Charges",
      count: pendingCharges,
      countLabel: `${pendingCharges} awaiting confirmation`,
    },
    {
      page: "profiles",
      href: "/admin/profiles",
      label: "Profiles",
      count: pendingChanges,
      countLabel: `${pendingChanges} profile change${pendingChanges === 1 ? "" : "s"} pending confirmation`,
    },
    // The catalog's controls live on the member SKUs page; every export is built from it.
    { page: null, href: "/dashboard/products", label: "SKUs" },
  ];
  if (showImap) items.push({ page: "imap", href: "/admin/imap", label: "IMAP" });
  if (showExport) items.push({ page: "export", href: "/admin/export", label: "Export" });

  return (
    // -mx-3 lines the first label up with the page's left edge: each link carries its own
    // padding so the whole box is the target.
    <nav aria-label="Admin" className="-mx-3 flex flex-wrap items-center gap-1">
      <Link href="/dashboard" className={`${NAV_LINK} ${NAV_LINK_OFF}`}>
        ← Dashboard
      </Link>
      {items.map((item) => {
        const here = item.page === current;
        const count = here ? 0 : (item.count ?? 0);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={here ? "page" : undefined}
            className={`${NAV_LINK} ${here ? NAV_LINK_ON : NAV_LINK_OFF}`}
          >
            {item.label}
            {count > 0 && (
              <>
                <span aria-hidden className={`${COUNT_WARN} absolute -top-0.5 -right-0.5`}>
                  {count > 99 ? "99+" : count}
                </span>
                {/* Announced as words: "3" beside "Charges" means nothing read aloud. */}
                <span className="sr-only">, {item.countLabel}</span>
              </>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
