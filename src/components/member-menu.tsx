"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { COUNT_WARN, NAV_LINK, NAV_LINK_OFF, NAV_LINK_ON } from "@/components/ui/styles";
import { signOutOfSite } from "@/lib/auth/actions";
import { currentHref, type MemberMenu as Menu, type MenuLink } from "@/lib/member-menu";

type Account = {
  name: string;
  avatarUrl: string | null;
  isOg: boolean;
  /** The account actually signed in, when it stands in for this member's (lib/auth/stand-ins.ts). */
  signedInAs: string | null;
};

const total = (links: MenuLink[]) => links.reduce((sum, item) => sum + item.waiting, 0);

/** The signed-in menu: a row of links from `lg` up, one menu button below it. */
export function MemberMenu({ menu, account }: { menu: Menu; account: Account }) {
  const here = currentHref(menu, usePathname());
  const adminHere = menu.admin.some((item) => item.href === here);
  const waiting = total(menu.main) + total(menu.admin);

  return (
    <>
      <nav aria-label="Main" className="hidden flex-1 items-center gap-1 lg:flex">
        {menu.main.map((item) => (
          <MenuItem key={item.href} item={item} here={here} />
        ))}
        {menu.admin.length > 0 && (
          <Dropdown
            buttonClassName={`${NAV_LINK} ${adminHere ? NAV_LINK_ON : NAV_LINK_OFF} gap-2`}
            panelClassName={`${DROPDOWN_PANEL} left-0`}
            button={
              <>
                Admin
                <Waiting count={total(menu.admin)} label={`${total(menu.admin)} to confirm`} />
                <Chevron />
              </>
            }
          >
            {menu.admin.map((item) => (
              <MenuItem key={item.href} item={item} here={here} stacked />
            ))}
          </Dropdown>
        )}
      </nav>

      <Dropdown
        className="relative -mr-3 hidden lg:block"
        buttonClassName={`${NAV_LINK} ${NAV_LINK_OFF} gap-2`}
        panelClassName={`${DROPDOWN_PANEL} right-3`}
        button={
          <>
            <Avatar account={account} />
            <span className="max-w-40 truncate text-[var(--color-fg)]">{account.name}</span>
            <Chevron />
          </>
        }
      >
        <AccountLinks account={account} />
      </Dropdown>

      <Dropdown
        // Not positioned, so the panel hangs from the header itself and is as wide as the page.
        className="static -mr-2.5 ml-auto lg:hidden"
        buttonLabel={waiting > 0 ? `Menu, ${waiting} waiting for you` : "Menu"}
        buttonClassName="relative grid size-11 place-items-center rounded-control text-[var(--color-fg)]"
        panelClassName="inset-x-0 top-full max-h-[calc(100dvh-4.5rem)] overflow-y-auto border-b border-[var(--color-edge)] bg-[var(--color-ink)] px-2 py-3"
        button={
          <>
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-6 shrink-0"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
            {waiting > 0 && (
              <span
                aria-hidden
                className="absolute top-2 right-1.5 size-2.5 rounded-full bg-[var(--color-warn)]"
              />
            )}
          </>
        }
      >
        <nav aria-label="Main" className="flex flex-col">
          {menu.main.map((item) => (
            <MenuItem key={item.href} item={item} here={here} stacked />
          ))}
        </nav>
        {menu.admin.length > 0 && (
          <nav aria-label="Admin" className="mt-3 flex flex-col">
            <p aria-hidden className="px-3 py-1 text-xs text-[var(--color-muted)]">
              Admin
            </p>
            {menu.admin.map((item) => (
              <MenuItem key={item.href} item={item} here={here} stacked />
            ))}
          </nav>
        )}
        <div className="mt-3 flex flex-col">
          <p className="flex items-center gap-2 px-3 py-1 text-sm">
            <Avatar account={account} />
            {account.name}
          </p>
          <AccountLinks account={account} />
        </div>
      </Dropdown>
    </>
  );
}

const DROPDOWN_PANEL =
  "top-full mt-1 flex min-w-48 flex-col rounded-panel border border-[var(--color-edge)] bg-[var(--color-surface)] p-1.5";

/** A link in an open panel: 44px tall below `lg`, where it's touched. */
const STACKED =
  "flex min-h-11 items-center gap-2 rounded-control px-3 text-sm font-medium transition-colors lg:min-h-9";

/** The page you're on, filled: the row's underline would sit mid-list. */
const STACKED_ON = "bg-[var(--color-elevated)] text-white";
const STACKED_OFF =
  "text-[var(--color-muted)] hover:bg-[var(--color-elevated)] hover:text-[var(--color-fg)]";

function MenuItem({
  item,
  here,
  stacked = false,
}: {
  item: MenuLink;
  here: string | null;
  stacked?: boolean;
}) {
  const on = item.href === here;
  const look = stacked
    ? `${STACKED} ${on ? STACKED_ON : STACKED_OFF}`
    : `${NAV_LINK} gap-2 ${on ? NAV_LINK_ON : NAV_LINK_OFF}`;
  return (
    <Link href={item.href} aria-current={on ? "page" : undefined} className={look}>
      {item.label}
      <Waiting count={item.waiting} label={item.waitingLabel} />
    </Link>
  );
}

function Waiting({ count, label }: { count: number; label: string | null }) {
  if (count === 0) return null;
  return (
    <>
      <span aria-hidden title={label ?? undefined} className={COUNT_WARN}>
        {count > 99 ? "99+" : count}
      </span>
      <span className="sr-only">, {label}</span>
    </>
  );
}

function AccountLinks({ account }: { account: Account }) {
  return (
    <>
      {account.isOg && <p className="px-3 py-2 text-sm text-[var(--color-muted)]">OG member</p>}
      {/* Said, so nobody wonders why the name isn't the account they signed in with. */}
      {account.signedInAs && (
        <p className="px-3 py-2 text-sm text-[var(--color-muted)]">
          Signed in as {account.signedInAs}
        </p>
      )}
      <form action={signOutOfSite} className="flex flex-col">
        <button type="submit" className={`${STACKED} ${STACKED_OFF}`}>
          Sign out
        </button>
      </form>
    </>
  );
}

function Avatar({ account }: { account: Account }) {
  return account.avatarUrl ? (
    <Image
      src={account.avatarUrl}
      alt=""
      width={28}
      height={28}
      className="size-7 shrink-0 rounded-full"
    />
  ) : (
    <span
      aria-hidden
      className="grid size-7 shrink-0 place-items-center rounded-full bg-[var(--color-elevated)] text-sm font-bold text-[var(--color-fg)]"
    >
      {account.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function Chevron() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/**
 * A button and the panel it opens. Closes on Escape, on a press or a Tab outside it, and on
 * following a link in it. Plain links in a panel, so it's a disclosure and not an ARIA menu.
 */
function Dropdown({
  button,
  buttonLabel,
  buttonClassName,
  panelClassName,
  className = "relative",
  children,
}: {
  button: ReactNode;
  buttonLabel?: string;
  buttonClassName: string;
  panelClassName: string;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPress = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", onPress);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPress);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div
      ref={root}
      className={className}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !root.current?.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={buttonLabel}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((was) => !was)}
        className={buttonClassName}
      >
        {button}
      </button>
      {open && (
        <div
          id={panelId}
          onClick={(event) => {
            if ((event.target as Element).closest("a")) setOpen(false);
          }}
          className={`absolute z-10 ${panelClassName}`}
        >
          {children}
        </div>
      )}
    </div>
  );
}
