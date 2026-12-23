"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { SiteLogo } from "@/components/site-logo";
import { Chevron } from "@/components/ui/chevron";
import { Fact, Facts } from "@/components/ui/facts";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { PanelBody, SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  LIST_HEAD,
  LIST_LINE,
  LIST_PAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  PAGE_TITLE,
  SECTION_TITLE,
} from "@/components/ui/styles";
import { SearchFilter } from "@/components/ui/url-filters";
import { MessageLine, OFFLINE, useRun } from "@/components/ui/use-run";
import { RevealAppPassword } from "@/components/vault/reveal-app-password";
import { count, plural } from "@/lib/format";
import {
  revealAllAppPasswordsForAdmin,
  revealAppPasswordForAdmin,
  sweepEmailCredentials,
  testEmailCredentialForAdmin,
  type RevealAllResult,
} from "@/lib/vault/admin-actions";

/**
 * Every app password on file, and the addresses that need one: everybody's, or one member's.
 *
 * No password is here until it's asked for. Each read is an audited action, and clears itself
 * off the screen after a minute. Checking one signs in on the server and brings back only
 * whether it worked.
 */

export type Address = { email: string; siteKeys: string[] };

export type Box = {
  id: string;
  email: string;
  memberId: string;
  member: string;
  /** "imap.gmail.com:993" */
  server: string | null;
  /** The mail server's own words, when the last check didn't get in. */
  error: string | null;
  /** "5 hours ago", said by the server. */
  checked: string | null;
  /** "5 hours ago", when the bot doesn't have this one yet. */
  changed: string | null;
  covers: Address[];
};

export type MissingRow = { memberId: string; member: string; addresses: Address[] };

type Logos = Record<string, string | null>;

const COLUMNS =
  "lg:grid lg:grid-cols-[minmax(14rem,1.6fr)_minmax(8rem,1fr)_minmax(12rem,1.4fr)_minmax(12rem,1.2fr)_1rem] lg:gap-x-6";
const COLUMNS_OF_ONE =
  "lg:grid lg:grid-cols-[minmax(14rem,1.6fr)_minmax(12rem,1.4fr)_minmax(12rem,1.2fr)_1rem] lg:gap-x-6";
const MISSING_COLUMNS =
  "lg:grid lg:grid-cols-[minmax(10rem,1fr)_minmax(16rem,2.4fr)_minmax(12rem,1.4fr)_1rem] lg:gap-x-6";
const HEAD = `hidden h-11 ${LIST_HEAD}`;
const ROW = `${LIST_ROW} min-h-[4.5rem] py-2 lg:min-h-13 lg:py-1`;
const TALL = "inline-flex min-h-11 items-center sm:min-h-10";

/** Addresses listed in a panel before "Show more". */
const ADDRESSES_FIRST = 8;
/** Addresses named on a member's row; the rest are counted. */
const NAMED = 3;
/** Matches RevealAppPassword. A password left on a switched tab is the realistic leak. */
const HIDE_AFTER_MS = 60_000;

const memberPage = (id: string) => `/admin/imap?member=${encodeURIComponent(id)}`;

export function AppPasswordsView({
  tabs,
  boxes,
  missing,
  searched,
  logos,
  download,
}: {
  tabs: PageTab[];
  boxes: Box[];
  /** On the Missing tab, who has addresses with no app password. Null on the other. */
  missing: MissingRow[] | null;
  searched: boolean;
  logos: Logos;
  /** The file of all of them. */
  download: string;
}) {
  const check = useCheckAll();
  const none = missing === null && boxes.length === 0 && !searched;
  const actions = !missing && !none && (
    <div className="flex gap-2">
      <Download href={download} />
      {check.button}
    </div>
  );

  return (
    <>
      <PageTabs title="App passwords" tabs={tabs} action={actions} />
      {actions && <div className="mt-5 sm:hidden">{actions}</div>}
      {check.message}
      {none ? (
        <Empty>No app passwords yet</Empty>
      ) : (
        <>
          <div className="mt-5">
            <SearchFilter
              // Each tab searches its own list.
              key={missing ? "missing" : "saved"}
              label="Search email or member"
              className="sm:w-72"
            />
          </div>
          {(missing ?? boxes).length === 0 ? (
            <p role="status" className="py-14 text-center text-sm text-[var(--color-muted)]">
              {missing ? "No members match" : "No app passwords match"}
            </p>
          ) : missing ? (
            <MissingTable rows={missing} logos={logos} />
          ) : (
            <Boxes boxes={boxes} logos={logos} />
          )}
        </>
      )}
    </>
  );
}

export function MemberAppPasswords({
  member,
  boxes,
  missing,
  logos,
  download,
}: {
  member: { id: string; name: string; username: string | null };
  boxes: Box[];
  missing: Address[];
  logos: Logos;
  download: string;
}) {
  const check = useCheckAll(member.id);
  const [shown, setShown] = useState<RevealAllResult | "loading" | null>(null);
  // Read by the press, not by the panel opening: each read is on record.
  const show = async () => {
    setShown("loading");
    const form = new FormData();
    form.set("discordUserId", member.id);
    const result = await revealAllAppPasswordsForAdmin(form).catch(() => OFFLINE);
    // Closed before they arrived: they stay hidden.
    setShown((now) => (now === "loading" ? result : now));
  };
  // With one, its own panel has both.
  const several = boxes.length > 1;

  return (
    <>
      <Link
        href="/admin/imap"
        className="-ml-1 inline-flex min-h-11 items-center px-1 text-sm text-[var(--color-muted)] transition-colors hover:text-white sm:min-h-0"
      >
        ← App passwords
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-4 sm:mt-3">
        <h1 className={`${PAGE_TITLE} break-words`}>{member.name}</h1>
        {member.username && (
          <span className="text-sm text-[var(--color-muted)]">@{member.username}</span>
        )}
        <div className="flex w-full flex-wrap gap-2 empty:hidden sm:ml-auto sm:w-auto">
          {several && (
            <button type="button" onClick={show} className={`${BUTTON_OUTLINE} ${TALL}`}>
              Show passwords
            </button>
          )}
          {boxes.length > 0 && <Download href={download} />}
          {several && check.button}
        </div>
      </div>
      {check.message}

      {boxes.length > 0 ? (
        <Boxes boxes={boxes} logos={logos} ofOne />
      ) : (
        <Empty>No app passwords yet</Empty>
      )}
      {missing.length > 0 && (
        <section className={boxes.length > 0 ? "mt-12" : ""}>
          <h2 className={SECTION_TITLE}>Needs an app password</h2>
          <Addresses panel addresses={missing} logos={logos} />
        </section>
      )}
      {shown && (
        <Shown
          title={`${member.name}’s app passwords`}
          result={shown}
          onClose={() => setShown(null)}
        />
      )}
    </>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="py-20 text-center text-xl font-bold tracking-tight text-white">
      {children}
    </p>
  );
}

function Download({ href }: { href: string }) {
  return (
    // A file, not another page.
    <a href={href} download className={`${BUTTON_OUTLINE} ${TALL}`}>
      Download
    </a>
  );
}

/** Checks every one on file, or one member's: slowly, so no mail provider starts refusing us. */
function useCheckAll(memberId?: string): { button: ReactNode; message: ReactNode } {
  const { pending, message, run } = useRun();
  return {
    button: (
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          run(async () => {
            const form = new FormData();
            if (memberId) form.set("discordUserId", memberId);
            const result = await sweepEmailCredentials(form);
            return result.ok ? { ok: true, message: outcome(result) } : result;
          })
        }
        className={`${BUTTON_PRIMARY} ${TALL}`}
      >
        {pending ? "Checking…" : "Check all"}
      </button>
    ),
    message: pending ? (
      <p role="status" className="mt-5 text-sm">
        Checking them one at a time. This can take a few minutes.
      </p>
    ) : (
      message && (
        <div className="mt-5">
          <MessageLine message={message} />
        </div>
      )
    ),
  };
}

/** "38 work. 2 didn’t: a@x.com, b@x.com. 1 couldn’t be reached, so try it again later." */
function outcome({
  passed,
  failed,
  unreachable,
  skipped,
}: {
  passed: number;
  failed: string[];
  unreachable: number;
  skipped: number;
}): string {
  const named = failed.slice(0, 5).join(", ");
  const rest = failed.length - 5;
  return [
    passed > 0 && `${count(passed)} ${plural(passed, "works", "work")}.`,
    failed.length > 0 &&
      `${count(failed.length)} didn’t work: ${named}${rest > 0 ? ` and ${rest} more` : ""}.`,
    // Says nothing about the password, so it isn't counted with the ones that failed.
    unreachable > 0 &&
      `${count(unreachable)} ${plural(unreachable, "mail server", "mail servers")} couldn’t be reached. Check again later.`,
    skipped > 0 && `${count(skipped)} ${plural(skipped, "was", "were")} checked a moment ago.`,
  ]
    .filter(Boolean)
    .join(" ");
}

function Boxes({ boxes, logos, ofOne = false }: { boxes: Box[]; logos: Logos; ofOne?: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = boxes.find((box) => box.id === openId);
  const columns = ofOne ? COLUMNS_OF_ONE : COLUMNS;
  return (
    <section className={ofOne ? "mt-5" : undefined}>
      <ShowMoreList
        head={
          <div aria-hidden className={`${HEAD} ${columns}`}>
            <span>Email</span>
            {!ofOne && <span>Member</span>}
            <span>Reads codes for</span>
            <span>Last check</span>
          </div>
        }
        first={25}
        step={50}
        label="Show more"
        rows={boxes.map((box) => (
          <li
            key={box.id}
            className={`${ROW} ${box.id === openId ? LIST_ROW_ON : LIST_ROW_OFF} ${columns}`}
          >
            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setOpenId(box.id)}
                className="max-w-full text-left font-semibold [overflow-wrap:anywhere] text-white after:absolute after:inset-0"
              >
                {box.email}
              </button>
              <p className="text-xs text-[var(--color-muted)] lg:hidden">
                {!ofOne && box.member}
                {box.error && (
                  <span className="block text-[var(--color-warn)]">{lastCheck(box)}</span>
                )}
              </p>
            </div>
            {!ofOne && <span className="hidden min-w-0 break-words lg:block">{box.member}</span>}
            <span className="hidden lg:block">
              <Retailers addresses={box.covers} logos={logos} />
            </span>
            <span className={`hidden lg:block ${box.error ? "text-[var(--color-warn)]" : ""}`}>
              {lastCheck(box)}
            </span>
            <Chevron className="text-[var(--color-muted)]" />
          </li>
        ))}
      />
      {opened && (
        <BoxPanel box={opened} logos={logos} ofOne={ofOne} onClose={() => setOpenId(null)} />
      )}
    </section>
  );
}

const lastCheck = ({ error, checked }: Box) =>
  error ? ["Couldn’t sign in", checked].filter(Boolean).join(", ") : (checked ?? "Never");

function BoxPanel({
  box,
  logos,
  ofOne,
  onClose,
}: {
  box: Box;
  logos: Logos;
  /** Already on the member's own page. */
  ofOne: boolean;
  onClose: () => void;
}) {
  const { pending, message, run } = useRun();
  return (
    <SidePanel title={box.email} onClose={onClose}>
      <PanelBody>
        {box.error && (
          <p className="mb-5 text-sm [overflow-wrap:anywhere] text-[var(--color-warn)]">
            Couldn’t sign in. The mail server said: {box.error}
          </p>
        )}
        {box.changed && (
          <p className="mb-5 text-sm">
            Changed {box.changed}. The bot has the old one until you{" "}
            <Link
              href="/admin/profiles"
              className="text-white underline underline-offset-2 transition-colors hover:text-[var(--color-fg)]"
            >
              confirm the change
            </Link>
            .
          </p>
        )}
        <Facts className="text-sm">
          {!ofOne && (
            <Fact label="Member">
              <Link
                href={memberPage(box.memberId)}
                className="inline-flex min-h-11 items-center text-white underline underline-offset-2 sm:min-h-0 transition-colors hover:text-[var(--color-fg)]"
              >
                {box.member}
              </Link>
            </Fact>
          )}
          <Fact label="App password">
            <RevealAppPassword
              email={box.email}
              mailbox={box.email}
              action={revealAppPasswordForAdmin}
            />
          </Fact>
          {box.server && <Fact label="Mail server">{box.server}</Fact>}
          <Fact label="Last check">{box.checked ?? "Never"}</Fact>
        </Facts>
        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(async () => {
                const form = new FormData();
                form.set("email", box.email);
                const result = await testEmailCredentialForAdmin(form);
                if (result.ok) return { ok: true, message: "It works." };
                // A refused password is saved, and said above once the page is read again.
                return result.verdict ? { ok: true } : { ok: false, error: result.message };
              })
            }
            className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
          >
            {pending ? "Checking…" : "Check"}
          </button>
          <MessageLine message={message} />
        </div>
        {box.covers.length > 0 && (
          <section className="mt-8">
            <h3 className="mb-1 text-base font-semibold text-white">Reads codes for</h3>
            <Addresses addresses={box.covers} logos={logos} />
          </section>
        )}
      </PanelBody>
    </SidePanel>
  );
}

/** Addresses, each with the retailers it's used on. */
function Addresses({
  addresses,
  logos,
  panel = false,
}: {
  addresses: Address[];
  logos: Logos;
  panel?: boolean;
}) {
  return (
    <ShowMoreList
      panel={panel}
      first={ADDRESSES_FIRST}
      step={addresses.length}
      label={`Show all ${count(addresses.length)}`}
      rows={addresses.map((address) => (
        <li
          key={address.email}
          className={`flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-1.5 text-sm ${panel ? `${LIST_PAD} ${LIST_LINE}` : "border-t border-[var(--color-edge)] first:border-t-0"}`}
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">{address.email}</span>
          <Retailers addresses={[address]} logos={logos} />
        </li>
      ))}
    />
  );
}

/** Every retailer a few addresses are used on, once each. */
function Retailers({ addresses, logos }: { addresses: Address[]; logos: Logos }) {
  const sites = [...new Set(addresses.flatMap((address) => address.siteKeys))];
  if (sites.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {sites.map((site) => (
        <SiteLogo key={site} site={site} logo={logos[site] ?? null} height={18} />
      ))}
    </span>
  );
}

function MissingTable({ rows, logos }: { rows: MissingRow[]; logos: Logos }) {
  return (
    <section>
      <ShowMoreList
        head={
          <div aria-hidden className={`${HEAD} ${MISSING_COLUMNS}`}>
            <span>Member</span>
            <span>Needs an app password</span>
            <span>Used on</span>
          </div>
        }
        first={25}
        step={50}
        label="Show more"
        rows={rows.map((row) => {
          const rest = row.addresses.length - NAMED;
          const emails =
            row.addresses
              .slice(0, NAMED)
              .map((address) => address.email)
              .join(", ") + (rest > 0 ? ` and ${count(rest)} more` : "");
          return (
            <li key={row.memberId} className={`${ROW} ${LIST_ROW_OFF} ${MISSING_COLUMNS}`}>
              <div className="min-w-0 flex-1">
                <Link
                  href={memberPage(row.memberId)}
                  className="font-semibold break-words text-white after:absolute after:inset-0"
                >
                  {row.member}
                </Link>
                <p className="text-xs [overflow-wrap:anywhere] text-[var(--color-muted)] lg:hidden">
                  {emails}
                </p>
              </div>
              <span className="hidden min-w-0 [overflow-wrap:anywhere] lg:block">{emails}</span>
              <span className="hidden lg:block">
                <Retailers addresses={row.addresses} logos={logos} />
              </span>
              <Chevron className="text-[var(--color-muted)]" />
            </li>
          );
        })}
      />
    </section>
  );
}

/** Every one a member has: each read is on record by itself, and all go after a minute. */
function Shown({
  title,
  result,
  onClose,
}: {
  title: string;
  result: RevealAllResult | "loading";
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const revealed = result !== "loading" && result.ok ? result.revealed : [];
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (result === "loading") return;
    const timer = setTimeout(() => close(), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [result]);

  async function copy() {
    // Tab-separated, one to a line, so it pastes straight into a sheet.
    const text = revealed.map(({ email, value }) => `${email}\t${value}`).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // The browser can refuse. They're all on the screen to copy by hand.
    }
  }

  return (
    <SidePanel title={title} onClose={onClose}>
      <PanelBody>
        {result === "loading" && (
          <p role="status" className="text-sm text-[var(--color-muted)]">
            Loading…
          </p>
        )}
        {result !== "loading" && !result.ok && (
          <p role="alert" className="text-sm text-[var(--color-warn)]">
            {result.error}
          </p>
        )}
        {result !== "loading" && result.ok && (
          <>
            <ul>
              {revealed.map(({ email, value }) => (
                <li
                  key={email}
                  className="border-t border-[var(--color-edge)] py-3 text-sm first:border-t-0 first:pt-0"
                >
                  <span className="block [overflow-wrap:anywhere] text-[var(--color-muted)]">
                    {email}
                  </span>
                  <code className="mt-0.5 block font-mono break-all text-white select-all">
                    {value}
                  </code>
                </li>
              ))}
              {result.failed.map((email) => (
                <li
                  key={email}
                  className="border-t border-[var(--color-edge)] py-3 text-sm first:border-t-0 first:pt-0"
                >
                  <span className="block [overflow-wrap:anywhere] text-[var(--color-muted)]">
                    {email}
                  </span>
                  <span className="text-[var(--color-warn)]">
                    It couldn’t be opened. They need to enter it again.
                  </span>
                </li>
              ))}
            </ul>
            {revealed.length > 0 && (
              <button
                type="button"
                onClick={copy}
                className={`${BUTTON_OUTLINE_SM} mt-3 min-h-11 sm:min-h-9`}
              >
                {copied ? "Copied" : "Copy all"}
              </button>
            )}
          </>
        )}
      </PanelBody>
    </SidePanel>
  );
}
