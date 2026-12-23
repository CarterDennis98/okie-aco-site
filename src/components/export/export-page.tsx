"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { ChangesTab } from "@/components/export/changes-tab";
import { FileButton } from "@/components/export/file-button";
import type { Instance, Needs } from "@/components/export/instance";
import { ShikariMembers } from "@/components/export/shikari-members";
import { ShikariSettings } from "@/components/export/shikari-settings";
import { useShikari } from "@/components/export/use-shikari";
import { useValor } from "@/components/export/use-valor";
import { ValorSettings } from "@/components/export/valor-settings";
import { Chevron } from "@/components/ui/chevron";
import { BUTTON_OUTLINE, BUTTON_PRIMARY, BUTTON_QUIET, PAGE_TITLE } from "@/components/ui/styles";
import type { ShikariMember } from "@/db/queries/shikari";
import type { ValorSkus } from "@/db/queries/valor";
import { count } from "@/lib/export/changes";
import type { ShikariInstanceConfig } from "@/lib/shikari/config";

type Tab = "changes" | Needs;

/**
 * Where you are is kept in the address by hand rather than by <Link>: the backups are held by
 * this page, so moving around it shouldn't ask the server for anything.
 */
function addressOf(instance: string | null, tab: Tab) {
  const query = new URLSearchParams();
  if (instance) query.set("instance", instance);
  if (tab !== "changes") query.set("tab", tab);
  return `${window.location.pathname}${query.size > 0 ? `?${query}` : ""}`;
}

const instanceNow = () => new URLSearchParams(window.location.search).get("instance");

function go(instance: string | null, tab: Tab = "changes") {
  const address = addressOf(instance, tab);
  const moved = instance !== instanceNow();
  if (address !== window.location.pathname + window.location.search)
    window.history.pushState(null, "", address);
  if (moved) window.scrollTo(0, 0);
}

/** A build is waiting on a choice: shows it, unless you've gone on to another instance. */
function choose(instance: string, tab: Needs) {
  if (instance === instanceNow()) window.history.replaceState(null, "", addressOf(instance, tab));
}

/**
 * Every bot instance down the left, and the chosen one on the right: what the export changes in
 * its backup, and its setup. On a phone, the list and then the instance.
 *
 * One instance at a time, start to finish. Its backup is read and rebuilt HERE, in the browser,
 * and never uploaded; only its setup goes to the server, which answers with what the vault says
 * it should hold. It's built as soon as the backup is in, so what will change is the first thing
 * shown, and the file that downloads is the very one those changes were read from.
 */
export function ExportPage({
  members,
  saved,
  skus,
}: {
  members: ShikariMember[];
  saved: ShikariInstanceConfig[];
  skus: ValorSkus;
}) {
  const params = useSearchParams();
  const shikari = useShikari(members, saved, choose);
  const valor = useValor(skus, choose);
  const instances = [...shikari.instances, ...valor];
  const asked = instances.find((i) => i.id === params.get("instance"));
  const shown = asked ?? instances[0];

  const tabs: { tab: Tab; label: string; body: ReactNode }[] = [
    { tab: "changes", label: "Changes", body: <ChangesTab instance={shown} /> },
  ];
  if (shown.bot === "Shikari") {
    const instance = shikari.instances.find((i) => i.id === shown.id)!;
    tabs.push(
      {
        tab: "members",
        label: "Members",
        body: <ShikariMembers instance={instance} members={members} />,
      },
      {
        tab: "settings",
        label: "Settings",
        body: <ShikariSettings instance={instance} />,
      },
    );
  } else {
    const instance = valor.find((i) => i.id === shown.id)!;
    if (instance.pkc || instance.misc) {
      tabs.push({
        tab: "settings",
        label: "Settings",
        body: <ValorSettings instance={instance} products={skus.products} />,
      });
    }
  }
  const open = tabs.find((t) => t.tab === params.get("tab")) ?? tabs[0];

  return (
    <>
      {/* On a phone, the list's title. Elsewhere the instance's name says enough. */}
      <h1 className={asked ? "sr-only" : `${PAGE_TITLE} md:sr-only`}>Export</h1>
      <div className="md:grid md:grid-cols-[14rem_minmax(0,1fr)] md:gap-10">
        <div className={asked ? "hidden md:block" : "mt-4 md:mt-0"}>
          <nav aria-label="Instances">
            <ul className="space-y-1">
              {instances.map((instance) => (
                <li key={instance.id}>
                  <ListItem
                    instance={instance}
                    on={instance.id === shown.id}
                    onOpen={() => go(instance.id)}
                  />
                </li>
              ))}
            </ul>
          </nav>
          {shikari.add && (
            <button
              type="button"
              onClick={() => go(shikari.add!(), "members")}
              className={`${BUTTON_QUIET} mt-2 min-h-11 md:px-3`}
            >
              Add Shikari instance
            </button>
          )}
        </div>

        <section aria-labelledby="instance" className={asked ? "" : "hidden md:block"}>
          <button
            type="button"
            onClick={() => go(null)}
            className={`${BUTTON_QUIET} -mt-2 mb-1 min-h-11 md:hidden`}
          >
            ← Export
          </button>
          <Header instance={shown} onAct={() => go(shown.id)} />
          {tabs.length > 1 && (
            <nav
              aria-label={shown.name}
              className="mt-4 flex gap-6 border-b border-[var(--color-edge)]"
            >
              {tabs.map(({ tab, label }) => (
                <button
                  key={tab}
                  type="button"
                  aria-current={tab === open.tab ? "page" : undefined}
                  onClick={() => go(shown.id, tab)}
                  className={
                    "relative -mb-px h-11 text-sm font-semibold transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 " +
                    (tab === open.tab
                      ? "text-white after:bg-[var(--color-brand)]"
                      : "text-[var(--color-muted)] hover:text-[var(--color-fg)]")
                  }
                >
                  {label}
                </button>
              ))}
            </nav>
          )}
          <div key={shown.id}>{open.body}</div>
        </section>
      </div>
    </>
  );
}

function ListItem({
  instance,
  on,
  onOpen,
}: {
  instance: Instance;
  on: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={on ? "true" : undefined}
      onClick={onOpen}
      className={
        // Nothing is chosen on a phone's list: choosing one leaves it.
        "-mx-3 flex min-h-14 w-[calc(100%+1.5rem)] items-center gap-3 rounded-control px-3 py-2 text-left transition-colors hover:bg-[var(--color-surface)] md:mx-0 md:w-full " +
        (on ? "md:bg-[var(--color-elevated)]" : "")
      }
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-white">{instance.name}</span>
        <State instance={instance} />
      </span>
      <Chevron className="text-[var(--color-muted)] md:hidden" />
    </button>
  );
}

/** Where an instance has got to, or what it's waiting for. */
function State({ instance }: { instance: Instance }) {
  const { working, error, needs, hasBackup, build, current, downloaded } = instance;
  const changed = build?.changes.profiles.reduce((sum, { rows }) => sum + rows.length, 0) ?? 0;
  const text = working
    ? working
    : error
      ? needs
        ? `Choose ${needs}`
        : "Can’t export"
      : !hasBackup
        ? "Add backup"
        : !current
          ? "Review changes"
          : downloaded
            ? "Downloaded"
            : changed > 0
              ? count(changed, "profile change")
              : "No profile changes";
  return (
    <span
      className={`block text-xs ${error && !working ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
    >
      {text}
    </span>
  );
}

/** The instance's name, and the one thing to do with it next in red. */
function Header({
  instance,
  onAct,
}: {
  instance: Instance;
  /** Before each of its buttons does its thing. */
  onAct: () => void;
}) {
  const { accept, working, hasBackup, build, current } = instance;
  const height = "min-h-11 flex-1 whitespace-nowrap sm:min-h-10 sm:flex-none";
  const addBackup = (label: string, className: string) => (
    <FileButton
      accept={accept}
      onFile={(file) => {
        onAct();
        instance.onBackup(file);
      }}
      className={`${className} ${height}`}
    >
      {label}
    </FileButton>
  );
  const next = working ? (
    <button type="button" disabled className={`${BUTTON_PRIMARY} ${height}`}>
      {working}
    </button>
  ) : !hasBackup ? (
    addBackup("Add backup", BUTTON_PRIMARY)
  ) : build && current ? (
    <button
      type="button"
      onClick={() => {
        onAct();
        instance.onDownload();
      }}
      className={`${BUTTON_PRIMARY} ${height}`}
    >
      Download
    </button>
  ) : (
    <button
      type="button"
      onClick={() => {
        onAct();
        instance.onReview();
      }}
      className={`${BUTTON_PRIMARY} ${height}`}
    >
      Review changes
    </button>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
      <h2 id="instance" className={`${PAGE_TITLE} whitespace-nowrap`}>
        {instance.name}
      </h2>
      {/* In the same row, so the page below stays put when there's something to say. */}
      <div className="order-last basis-full text-sm empty:hidden lg:order-none lg:flex-1 lg:basis-0">
        <Message instance={instance} />
      </div>
      <div className="flex w-full gap-2 sm:ml-auto sm:w-auto">
        {hasBackup && !working && addBackup("Replace backup", BUTTON_OUTLINE)}
        {next}
      </div>
    </div>
  );
}

function Message({ instance }: { instance: Instance }) {
  const { name, working, error, build, current, downloaded } = instance;
  if (working) return null;
  if (error) {
    return (
      <p role="alert" className="text-[var(--color-warn)]">
        {error}
      </p>
    );
  }
  if (downloaded) {
    return (
      <p role="status">
        Load the file into {name}, then delete it: it holds cards and passwords. Then{" "}
        <Link href="/admin/profiles" className="text-white underline underline-offset-2">
          confirm the changes
        </Link>
        .
      </p>
    );
  }
  return build && !current ? (
    <p role="status">The setup has changed since the last review.</p>
  ) : null;
}
