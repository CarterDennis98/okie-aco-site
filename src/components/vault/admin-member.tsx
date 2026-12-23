"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { SiteLogo } from "@/components/site-logo";
import { Chevron } from "@/components/ui/chevron";
import { Fact, Facts } from "@/components/ui/facts";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { PanelBody, SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_OUTLINE,
  BUTTON_OUTLINE_SM,
  FIELD,
  LIST_HEAD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
  PAGE_TITLE,
} from "@/components/ui/styles";
import { Tick } from "@/components/ui/tick";
import { useQuery } from "@/components/ui/use-query";
import { useRun } from "@/components/ui/use-run";
import { DownloadButton, type DownloadSource } from "@/components/vault/admin-download";
import { MoveProfiles, type RunnerOption } from "@/components/vault/admin-move";
import { clearErrors, ReportError } from "@/components/vault/admin-report-error";
import { RevealAppPassword } from "@/components/vault/reveal-app-password";
import { count, plural } from "@/lib/format";
import { revealAppPasswordForAdmin } from "@/lib/vault/admin-actions";
import { matchesSearch, searchTerms } from "@/lib/vault/profile-search";

/**
 * One member's profiles on one retailer, with their logins that have no profile. A row opens what
 * the profile says; ticking several reports an error on them, or moves them, together.
 */

export type AdminItem = {
  id: string;
  kind: "profile" | "login";
  /** What a move takes: the profile's login. */
  accountId: string;
  /** A profile's name, or a login's email. */
  title: string;
  active: boolean;
  /** What its member has to fix, worst first. */
  problems: string[];
  /** Said where there's nothing to fix. */
  note: string | null;
  runner: string;
  email: string | null;
  /** Where its codes arrive, or null when nowhere we read. */
  mailbox: string | null;
  card: string | null;
  expires: string | null;
  shipping: string | null;
  billing: string | null;
  fullName: string | null;
  phone: string | null;
  /** Whatever its retailer splits files by, as a label and a value: its bot, or a membership. */
  split: [string, string] | null;
  error: { note: string | null; by: string; when: string } | null;
};

const COLUMNS =
  "lg:grid lg:grid-cols-[1rem_minmax(7rem,1fr)_minmax(11rem,1.6fr)_minmax(8.5rem,1fr)_minmax(10rem,1.8fr)_minmax(9rem,1.6fr)_1rem] lg:gap-x-5 xl:gap-x-6";
const COLUMNS_WITH_RUNNER =
  "lg:grid lg:grid-cols-[1rem_minmax(7rem,1fr)_minmax(10rem,1.6fr)_minmax(8.5rem,1fr)_minmax(9rem,1.8fr)_minmax(8rem,1.6fr)_minmax(4.5rem,.6fr)_1rem] lg:gap-x-5 xl:gap-x-6";

/** Fewer than this can be read at a glance. */
const WORTH_SEARCHING = 10;

export function MemberView({
  siteKey,
  member,
  items,
  back,
  source,
  one,
  showsRunner,
  runners,
  appPasswords,
}: {
  siteKey: string;
  member: { id: string; name: string; username: string | null };
  items: AdminItem[];
  back: string;
  source: DownloadSource;
  /** What each half of a membership split holds of theirs. */
  one: { with: number; without: number };
  /** Where the page mixes runners. */
  showsRunner: boolean;
  /** Who a full admin can move them to, or null for a runner. */
  runners: RunnerOption[] | null;
  /** All their app passwords, for a full admin. */
  appPasswords: string | null;
}) {
  const [typed, setTyped] = useQuery();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [panel, setPanel] = useState<
    | { kind: "open"; id: string }
    | { kind: "error"; items: AdminItem[] }
    | { kind: "move"; items: AdminItem[] }
    | null
  >(null);
  const { pending, message, setMessage, run } = useRun();
  const close = () => setPanel(null);
  const say = (text: string) => {
    setMessage({ ok: true, text });
    setPicked(new Set());
    close();
  };

  const terms = searchTerms(typed);
  const shown = items.filter((item) =>
    matchesSearch(
      {
        name: item.title,
        email: item.email ?? "",
        firstName: item.fullName,
        shipCity: item.shipping,
        phone: item.phone,
      },
      terms,
    ),
  );
  // A runner can only report errors, and only on profiles.
  const canTick = (item: AdminItem) => runners !== null || item.kind === "profile";
  const tickable = shown.filter(canTick);
  const ticked = tickable.filter((item) => picked.has(item.id));
  const allProfiles = ticked.every((item) => item.kind === "profile");
  const opened = panel?.kind === "open" ? items.find((item) => item.id === panel.id) : undefined;
  const columns = showsRunner ? COLUMNS_WITH_RUNNER : COLUMNS;

  return (
    <>
      <Link
        href={back}
        className="-ml-1 inline-flex min-h-11 items-center px-1 text-sm text-[var(--color-muted)] transition-colors hover:text-white sm:min-h-0"
      >
        ← Members
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-4 sm:mt-3">
        <h1 className={`${PAGE_TITLE} break-words`}>{member.name}</h1>
        {member.username && (
          <span className="text-sm text-[var(--color-muted)]">@{member.username}</span>
        )}
        <SiteLogo site={siteKey} logo={source.logo} height={26} />
        <div className="flex w-full flex-wrap gap-2 empty:hidden sm:ml-auto sm:w-auto">
          {appPasswords && (
            <Link
              href={appPasswords}
              className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-10`}
            >
              App passwords
            </Link>
          )}
          {items.length > 0 && <DownloadButton source={source} members={[member.id]} one={one} />}
        </div>
      </div>

      {(items.length > WORTH_SEARCHING || typed) && (
        <input
          type="search"
          aria-label="Search profiles"
          placeholder="Search profiles"
          autoComplete="off"
          value={typed}
          onChange={(event) => setTyped(event.currentTarget.value)}
          className={`${FIELD} mt-5 min-h-11 w-full sm:min-h-10 sm:w-72`}
        />
      )}
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`mt-4 text-sm ${message.ok ? "" : "text-[var(--color-warn)]"}`}
        >
          {message.text}
        </p>
      )}

      {shown.length === 0 ? (
        <p role="status" className="py-14 text-center text-sm text-[var(--color-muted)]">
          {items.length > 0 ? "No profiles match" : "No profiles in this view"}
        </p>
      ) : (
        <section>
          <ShowMoreList
            head={
              <div className={`flex min-h-13 gap-x-3 ${LIST_HEAD} ${columns}`}>
                <Tick
                  label="Select all"
                  disabled={tickable.length === 0}
                  checked={ticked.length > 0 && ticked.length === tickable.length}
                  some={ticked.length > 0 && ticked.length < tickable.length}
                  onChange={(on) => setPicked(new Set(on ? tickable.map((item) => item.id) : []))}
                />
                {ticked.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 lg:col-span-5">
                    <span role="status" className="mr-2 text-sm text-white tabular-nums">
                      {count(ticked.length)} selected
                    </span>
                    {allProfiles && (
                      <Small onClick={() => setPanel({ kind: "error", items: ticked })}>
                        Report {plural(ticked.length, "an error", "errors")}
                      </Small>
                    )}
                    {ticked.every((item) => item.error) && ticked.length > 1 && (
                      <Small
                        disabled={pending}
                        onClick={() =>
                          run(
                            () => clearErrors(siteKey, member.id, errorsOf(ticked)),
                            () => say(`Cleared ${ticked.length} errors.`),
                          )
                        }
                      >
                        {pending ? "Clearing…" : "Clear errors"}
                      </Small>
                    )}
                    {runners && (
                      <Small onClick={() => setPanel({ kind: "move", items: ticked })}>Move</Small>
                    )}
                  </div>
                ) : (
                  <>
                    <span className="lg:hidden">Select all</span>
                    <span className="hidden lg:block">Profile</span>
                    <span className="hidden lg:block">Email</span>
                    <span className="hidden lg:block">Card</span>
                    <span className="hidden lg:block">Ships to</span>
                    <span className="hidden lg:block">Needs fixing</span>
                    {showsRunner && <span className="hidden lg:block">Runner</span>}
                  </>
                )}
              </div>
            }
            first={25}
            step={50}
            label="Show more"
            rows={shown.map((item) => (
              <Row
                key={item.id}
                item={item}
                columns={columns}
                showsRunner={showsRunner}
                on={picked.has(item.id) || item.id === opened?.id}
                ticked={picked.has(item.id)}
                onTick={
                  canTick(item)
                    ? (now) => {
                        const next = new Set(picked);
                        if (now) next.add(item.id);
                        else next.delete(item.id);
                        setPicked(next);
                      }
                    : null
                }
                onOpen={() => {
                  setMessage(null);
                  setPanel({ kind: "open", id: item.id });
                }}
              />
            ))}
          />
        </section>
      )}

      {opened && (
        <SidePanel
          title={opened.title}
          lead={<SiteLogo site={siteKey} logo={source.logo} height={24} />}
          onClose={close}
        >
          <PanelBody>
            <Details item={opened} revealable={appPasswords !== null} />
            <div className="mt-6 flex flex-wrap gap-2">
              {opened.kind === "profile" && (
                <Small onClick={() => setPanel({ kind: "error", items: [opened] })}>
                  {opened.error ? "Edit error" : "Report an error"}
                </Small>
              )}
              {runners && (
                <Small onClick={() => setPanel({ kind: "move", items: [opened] })}>Move</Small>
              )}
            </div>
          </PanelBody>
        </SidePanel>
      )}
      {panel?.kind === "error" && (
        <ReportError
          key="error"
          siteKey={siteKey}
          logo={source.logo}
          memberId={member.id}
          memberName={member.name}
          profiles={errorsOf(panel.items)}
          onDone={say}
          onClose={close}
        />
      )}
      {panel?.kind === "move" && runners && (
        <MoveProfiles
          key="move"
          title={
            panel.items.length === 1
              ? `Move ${panel.items[0].title}`
              : `Move ${panel.items.length} ${panel.items.every((i) => i.kind === "login") ? "logins" : "profiles"}`
          }
          siteKey={siteKey}
          logo={source.logo}
          runners={runners}
          // Profiles can share a login, which moves once.
          which={[...new Set(panel.items.map((item) => item.accountId))].map((id) => [
            "accountId",
            id,
          ])}
          onMoved={say}
          onClose={close}
        />
      )}
    </>
  );
}

const errorsOf = (items: AdminItem[]) =>
  items.map(({ id, title, error }) => ({ id, name: title, error }));

function Small({
  disabled,
  onClick,
  children,
}: {
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
    >
      {children}
    </button>
  );
}

function Row({
  item,
  columns,
  showsRunner,
  on,
  ticked,
  onTick,
  onOpen,
}: {
  item: AdminItem;
  columns: string;
  showsRunner: boolean;
  on: boolean;
  ticked: boolean;
  /** Null where nothing can be done with several of them. */
  onTick: ((on: boolean) => void) | null;
  onOpen: () => void;
}) {
  const muted = item.active ? "" : "text-[var(--color-muted)]";
  const [problem] = item.problems;
  const status = [!item.active && "Off", problem ?? item.note].filter(Boolean).join(", ");
  const tone = problem ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]";
  return (
    <li
      className={`${LIST_ROW} ${on ? LIST_ROW_ON : LIST_ROW_OFF} min-h-[4.5rem] py-2 lg:min-h-13 lg:py-1 ${columns}`}
    >
      {onTick ? (
        <Tick label={`Select ${item.title}`} checked={ticked} onChange={onTick} />
      ) : (
        <span className="w-4 shrink-0" />
      )}
      {/* A login is its email and nothing else, so it has the room of the columns it lacks. */}
      <div className={`min-w-0 flex-1 ${item.kind === "login" ? "lg:col-span-4" : ""}`}>
        <button
          type="button"
          onClick={onOpen}
          className={`max-w-full text-left [overflow-wrap:anywhere] after:absolute after:inset-0 ${item.kind === "login" ? "" : "font-semibold"} ${muted || "text-white"}`}
        >
          {item.title}
        </button>
        <p className="text-xs text-[var(--color-muted)] lg:hidden">
          {item.email && <span className="block [overflow-wrap:anywhere]">{item.email}</span>}
          {status && <span className={`block ${tone}`}>{status}</span>}
        </p>
      </div>
      {item.kind === "profile" && (
        <>
          <span className={`hidden truncate lg:block ${muted}`}>{item.email}</span>
          <span className={`hidden truncate lg:block ${muted}`}>{item.card}</span>
          <span className={`hidden lg:line-clamp-2 ${muted}`}>{item.shipping}</span>
        </>
      )}
      <span
        data-tip={item.problems.join("\n")}
        className={`hidden min-w-0 lg:line-clamp-2 ${tone}`}
      >
        {status}
      </span>
      {showsRunner && (
        <span className={`hidden min-w-0 break-words lg:block ${muted}`}>{item.runner}</span>
      )}
      <Chevron className="text-[var(--color-muted)]" />
    </li>
  );
}

function Details({ item, revealable }: { item: AdminItem; revealable: boolean }) {
  // The error is below with who reported it.
  const others = item.problems.filter((problem) => !(item.error && problem.startsWith("Error")));
  const facts: [string, ReactNode][] = [
    ["Email", item.email],
    [
      "App password",
      revealable && item.mailbox && (
        <RevealAppPassword
          email={item.email ?? item.title}
          mailbox={item.mailbox}
          action={revealAppPasswordForAdmin}
        />
      ),
    ],
    ["Name", item.fullName],
    ["Phone", item.phone],
    ["Card", item.card && `${item.card}, expires ${item.expires}`],
    ["Ships to", item.shipping],
    ["Bills to", item.billing],
    ...(item.split ? [item.split] : []),
    ["Runner", item.runner],
  ];
  return (
    <>
      {item.error && (
        <p className="text-sm [overflow-wrap:anywhere] text-[var(--color-warn)]">
          {item.error.note ?? "Error"}
          <span className="mt-0.5 block text-xs text-[var(--color-muted)]">
            Reported by {item.error.by}, {item.error.when}
          </span>
        </p>
      )}
      {others.map((problem) => (
        <p key={problem} className="mt-2 text-sm text-[var(--color-warn)] first:mt-0">
          {problem}
        </p>
      ))}
      {!item.active && (
        <p className="mt-2 text-sm text-[var(--color-muted)] first:mt-0">Turned off</p>
      )}
      {item.kind === "login" && item.note && (
        <p className="mt-2 text-sm text-[var(--color-muted)] first:mt-0">{item.note}</p>
      )}
      <Facts className="mt-5 text-sm first:mt-0">
        {facts.map(
          ([label, value]) =>
            value && (
              <Fact key={label} label={label}>
                {value}
              </Fact>
            ),
        )}
      </Facts>
    </>
  );
}
