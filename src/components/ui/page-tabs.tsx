import Link from "next/link";
import type { ReactNode } from "react";
import { COUNT_WARN, PAGE_TITLE } from "@/components/ui/styles";

export type PageTab = {
  href: string;
  label: string;
  current: boolean;
  /** How many things under it need the member. Zero shows nothing. */
  waiting?: number;
};

/**
 * A page's tabs, standing in for its title, with the page's main button at the end of the row.
 *
 * Links, not buttons: the tab is in the address. On a phone the row scrolls sideways, and the
 * button is left to the page to place, where it has room.
 *
 * Someone with only one tab has nothing to switch between, so they get the page's title.
 */
export function PageTabs({
  title,
  tabs,
  action,
}: {
  /** The page's name. Only a screen reader hears it where there are tabs: they say it. */
  title: string;
  tabs: PageTab[];
  action?: ReactNode;
}) {
  if (tabs.length === 1) {
    return (
      <div className="flex items-center justify-between gap-6 sm:min-h-[3.0625rem]">
        <h1 className={PAGE_TITLE}>{title}</h1>
        {action && <div className="hidden sm:block">{action}</div>}
      </div>
    );
  }
  return (
    // As tall as it is with a button, so the tabs don't move between one that has it and one
    // that doesn't.
    <div className="flex items-end justify-between gap-6 border-b border-[var(--color-edge)] sm:min-h-[3.0625rem]">
      <h1 className="sr-only">{title}</h1>
      <nav
        aria-label={title}
        className="-mx-5 -mb-px flex gap-5 overflow-x-auto px-5 [scrollbar-width:none] sm:mx-0 sm:gap-8 sm:px-0"
      >
        {tabs.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={tab.current ? "page" : undefined}
            className={
              "relative flex h-12 shrink-0 items-center gap-2 text-base font-bold tracking-tight whitespace-nowrap transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 sm:text-xl " +
              (tab.current
                ? "text-white after:bg-[var(--color-brand)]"
                : "text-[var(--color-muted)] hover:text-[var(--color-fg)]")
            }
          >
            {tab.label}
            {!!tab.waiting && <span className={COUNT_WARN}>{tab.waiting}</span>}
          </Link>
        ))}
      </nav>
      {action && <div className="hidden pb-2 sm:block">{action}</div>}
    </div>
  );
}
