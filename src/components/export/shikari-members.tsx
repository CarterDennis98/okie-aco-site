"use client";

import { useState } from "react";
import type { ShikariInstance } from "@/components/export/use-shikari";
import { BUTTON_QUIET, FIELD } from "@/components/ui/styles";
import { Tick } from "@/components/ui/tick";
import type { ShikariMember } from "@/db/queries/shikari";
import { scopesOverlap } from "@/lib/shikari/config";
import type { BotScope } from "@/lib/vault/bot-split";

const RUNS: Record<BotScope, string> = {
  main: "Main bot’s profiles",
  backup: "Backup bot’s profiles",
  all: "All profiles",
};

/** Whose profiles a Shikari instance runs, and which of them. */
export function ShikariMembers({
  instance: { config, others, onConfig },
  members,
}: {
  instance: ShikariInstance;
  members: ShikariMember[];
}) {
  const [query, setQuery] = useState("");
  const [showRest, setShowRest] = useState(false);
  const { bot, memberIds } = config;
  const chosen = new Set(memberIds);

  // Their raffle-only logins count too: entered in raffles, on the main bot's slots their
  // profiles leave and then a backup's.
  const runsHere = (m: ShikariMember) =>
    bot === "all" ? m.active + m.raffleOnly.active > 0 : m[bot] + m.raffleOnly[bot] > 0;
  // Most members have nothing for a backup bot, which only gets what is past the main bot's
  // five, so they aren't listed unless asked for. Their ticks are kept, for when they do.
  const here = members.filter(runsHere);
  const rest = members.filter((m) => !runsHere(m));

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = (list: ShikariMember[]) =>
    list.filter((m) =>
      terms.every((t) => `${m.username} ${m.displayName}`.toLowerCase().includes(t)),
    );
  const shown = matching(here);
  const picked = shown.filter((m) => chosen.has(m.discordUserId)).length;

  const choose = (ids: string[], on: boolean) => {
    const changed = new Set(ids);
    onConfig({
      memberIds: on
        ? [...new Set([...memberIds, ...ids])]
        : memberIds.filter((id) => !changed.has(id)),
    });
  };

  const row = (m: ShikariMember) => {
    // Another instance running the same profiles of theirs: the build refuses that.
    const clash =
      runsHere(m) &&
      chosen.has(m.discordUserId) &&
      others.find(
        (o) => o.config.memberIds.includes(m.discordUserId) && scopesOverlap(o.config.bot, bot),
      );
    return (
      <li key={m.discordUserId} className="flex min-h-11 items-center text-sm">
        <Tick
          label={m.displayName}
          checked={chosen.has(m.discordUserId)}
          onChange={(on) => choose([m.discordUserId], on)}
        >
          <span className="text-white">{m.displayName}</span>
          {clash && <span className="text-[var(--color-warn)]">Also on {clash.name}</span>}
        </Tick>
      </li>
    );
  };
  const grid = "grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4";

  return (
    <div className="mt-5">
      <div className="flex flex-wrap gap-3">
        <select
          aria-label="Profiles it runs"
          value={bot}
          onChange={(event) => onConfig({ bot: event.currentTarget.value as BotScope })}
          className={`${FIELD} min-h-11 w-full sm:min-h-10 sm:w-56`}
        >
          {Object.entries(RUNS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder="Search members"
          aria-label="Search members"
          className={`${FIELD} min-h-11 w-full sm:min-h-10 sm:w-64`}
        />
      </div>

      {shown.length > 0 ? (
        <>
          <div className="mt-4 flex h-11 items-center border-b border-[var(--color-edge)] text-sm">
            <Tick
              label="Every member shown"
              checked={picked === shown.length}
              some={picked > 0 && picked < shown.length}
              onChange={(on) =>
                choose(
                  shown.map((m) => m.discordUserId),
                  on,
                )
              }
            >
              <span>
                {picked} of {shown.length} members
              </span>
            </Tick>
          </div>
          <ul className={`${grid} mt-1`}>{shown.map(row)}</ul>
        </>
      ) : (
        <p className="mt-5 text-sm">
          {terms.length > 0 ? "Nobody matches." : "No member has profiles for this instance."}
        </p>
      )}

      {rest.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={showRest}
            onClick={() => setShowRest(!showRest)}
            className={`${BUTTON_QUIET} mt-3 min-h-11 text-left`}
          >
            {showRest ? "Hide" : "Show"} members with no profiles for this instance
          </button>
          {showRest && <ul className={grid}>{matching(rest).map(row)}</ul>}
        </>
      )}
    </div>
  );
}
