/**
 * The Profiles page's tabs and views, as links. Its tab, and the retailer shown on it, live in
 * the address, so a link can open the part it means and Back returns to it. Pure.
 */

export const PROFILE_TABS = ["profiles", "address-book", "app-passwords", "requests"] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];

/** `?site=` for the profiles that need something from their owner, whatever the retailer. */
export const NEEDS_FIXING = "needs-fixing";

const PAGE = "/dashboard/profiles";

export function profilesHref({ tab, site }: { tab?: ProfileTab; site?: string } = {}): string {
  const query = new URLSearchParams();
  if (tab && tab !== "profiles") query.set("tab", tab);
  if (site) query.set("site", site);
  const text = query.toString();
  return text ? `${PAGE}?${text}` : PAGE;
}

/** The tab an address asks for, or the first one. */
export function tabFrom(param: string | string[] | undefined): ProfileTab {
  return PROFILE_TABS.find((tab) => tab === param) ?? "profiles";
}

/** Where the page's old sections went: a link from before the tabs still opens the right one. */
const OLD_SECTIONS: Record<string, ProfileTab> = {
  "#address-book": "address-book",
  "#email-app-passwords": "app-passwords",
  "#generation-services": "requests",
  "#premium-bandai": "requests",
};

export function movedSection(hash: string): string | null {
  const tab = OLD_SECTIONS[hash];
  return tab ? profilesHref({ tab }) : null;
}
