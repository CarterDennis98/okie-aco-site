"use client";

import { useState } from "react";
import {
  UNREACHABLE,
  nextFrame,
  said,
  sameSetup,
  saveFile,
  today,
  type Instance,
  type Needs,
  type Result,
  type Working,
} from "@/components/export/instance";
import type { ShikariMember } from "@/db/queries/shikari";
import { prepareShikariExport } from "@/lib/shikari/actions";
import { buildInstance } from "@/lib/shikari/build";
import { shikariChanges } from "@/lib/shikari/changes";
import {
  MAX_INSTANCES,
  defaultInstanceConfig,
  runsMiscLine,
  type ShikariInstanceConfig,
} from "@/lib/shikari/config";
import { diffTables, forbiddenChanges, tableHashes } from "@/lib/shikari/diff";
import { loadSqlJs } from "@/lib/shikari/load-sqljs";
import { parseProxyList, type ParsedProxyList } from "@/lib/shikari/proxies";
import { checkShikariSchema } from "@/lib/shikari/schema";
import {
  currentTaskSettings,
  groupsToClear,
  readSnapshot,
  summarize,
  type BackupSummary,
} from "@/lib/shikari/snapshot";
import { backupBytes, openBackup } from "@/lib/shikari/sqlite";
import type { TaskSettings } from "@/lib/shikari/types";

type Backup = {
  /** The file as added. Never modified: every build starts again from these bytes. */
  bytes: Uint8Array;
  summary: BackupSummary;
  newerVersion: boolean;
};

export type ProxyUpload = ParsedProxyList & { fileName: string };

type Setup = {
  config: ShikariInstanceConfig;
  backup: Backup | null;
  /** As the backup has them, until one is changed. */
  settings: TaskSettings | null;
  /** Replacement lists by proxy group id. */
  proxyLists: Record<number, ProxyUpload>;
};

type Draft = Setup & {
  key: number;
  working: Working | null;
  /** Why its backup couldn't be read. */
  unread: string | null;
  result: Result<Setup & { position: number }> | null;
  downloaded: boolean;
};

export type ShikariInstance = Instance & {
  bot: "Shikari";
  config: ShikariInstanceConfig;
  settings: TaskSettings | null;
  proxyLists: Record<number, ProxyUpload>;
  /** What its backup holds. Null until one is added. */
  summary: BackupSummary | null;
  others: { name: string; config: ShikariInstanceConfig }[];
  onConfig: (patch: Partial<ShikariInstanceConfig>) => void;
  onSettings: (patch: Partial<TaskSettings>) => void;
  onProxies: (groupId: number, file: File) => void;
  onKeepProxies: (groupId: number) => void;
  /** Absent on the only instance. */
  onRemove?: () => void;
};

const draft = (key: number, config: ShikariInstanceConfig): Draft => ({
  key,
  config,
  backup: null,
  settings: null,
  proxyLists: {},
  working: null,
  unread: null,
  result: null,
  downloaded: false,
});

const setupOf = ({ config, backup, settings, proxyLists }: Draft, position: number) => ({
  config,
  backup,
  settings,
  proxyLists,
  position,
});

/**
 * The Shikari instances: their setups, and building each one's backup.
 *
 * Everything heavy happens HERE, in the browser: a backup is opened, read and rebuilt with
 * SQLite compiled to WebAssembly, and only the instances' settings go to the server -- which
 * answers with what the vault says the one being built should hold.
 */
export function useShikari(
  members: ShikariMember[],
  saved: ShikariInstanceConfig[],
  onNeeds: (id: string, tab: Needs) => void,
) {
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    // First time: one instance running everybody's main-bot profiles.
    if (saved.length === 0)
      return [draft(0, defaultInstanceConfig(members.map((m) => m.discordUserId)))];
    // Last time's setup, less anyone who no longer has a profile on your bot: they would
    // count as chosen while showing nowhere in the list.
    const listed = new Set(members.map((m) => m.discordUserId));
    return saved.map((config, key) =>
      draft(key, { ...config, memberIds: config.memberIds.filter((id) => listed.has(id)) }),
    );
  });

  const update = (key: number, change: (d: Draft) => Partial<Draft>) =>
    setDrafts((all) => all.map((d) => (d.key === key ? { ...d, ...change(d) } : d)));

  async function load(d: Draft, file: File) {
    update(d.key, () => ({ working: "Reading…", unread: null }));
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const open = openBackup(await loadSqlJs(), bytes);
      let read: Pick<Setup, "backup" | "settings" | "proxyLists">;
      try {
        const schema = checkShikariSchema(open.db);
        if (!schema.ok) {
          throw new Error(
            `This backup isn’t in a format the export knows (${schema.problems.slice(0, 3).join("; ")}). Shikari may have updated.`,
          );
        }
        const snapshot = readSnapshot(open.db);
        read = {
          backup: { bytes, summary: summarize(snapshot), newerVersion: schema.newerVersion },
          settings: currentTaskSettings(snapshot),
          proxyLists: {},
        };
      } finally {
        open.db.close();
      }
      update(d.key, () => ({ ...read, result: null, downloaded: false }));
      await build({ ...d, ...read });
    } catch (failure) {
      update(d.key, () => ({
        backup: null,
        settings: null,
        proxyLists: {},
        result: null,
        working: null,
        unread: said(failure, "That file couldn’t be read."),
      }));
    }
  }

  /** Rebuilds one instance's backup from what the vault says it should hold. */
  async function build(d: Draft) {
    const { backup, settings, config } = d;
    if (!backup || !settings) return;
    // As this instance is now, which its own draft in `drafts` may not say yet.
    const all = drafts.map((other) => (other.key === d.key ? d : other));
    const position = all.indexOf(d) + 1;
    const from = setupOf(d, position);
    const finish = (result: Omit<Result<typeof from>, "from">) =>
      update(d.key, () => ({ working: null, downloaded: false, result: { from, ...result } }));
    const refuse = (error: string) => finish({ build: null, error });

    if (config.memberIds.length === 0) {
      onNeeds(`shikari-${position}`, "members");
      return refuse("Pick this instance’s members.");
    }
    update(d.key, () => ({ working: "Building…" }));
    const payload = await prepareShikariExport({
      instances: all.map((other, i) => ({ position: i + 1, config: other.config })),
      build: [position],
    }).catch(() => UNREACHABLE);
    if (!payload.ok) return refuse(payload.error);
    const [desired] = payload.instances;

    await nextFrame();
    try {
      const open = openBackup(await loadSqlJs(), backup.bytes);
      try {
        // Hashed before and after in the one copy, rather than a second copy kept to compare
        // against: a main instance's backup is 170 MB, and the browser holds it twice already.
        const before = tableHashes(open.db);
        const report = buildInstance(open.db, desired, {
          sections: config.sections,
          removeProfileGroups: groupsToClear(backup.summary, config.groups),
          proxyLists: Object.entries(d.proxyLists).map(([groupId, list]) => ({
            groupId: Number(groupId),
            proxies: list.proxies,
          })),
          tasks: settings,
          now: new Date(),
          random: Math.random,
        });
        // A file that touched something no export may touch is never offered at all.
        const forbidden = forbiddenChanges(diffTables(before, tableHashes(open.db)));
        if (forbidden.length > 0) {
          return refuse(
            `This backup can’t be exported: the new file changed ${forbidden.join(", ")}, which an export never should. That’s a bug in the export.`,
          );
        }
        const fileName = `okie-shikari-${position}-${today()}.bak`;
        finish({
          build: {
            fileName,
            file: new Blob([backupBytes(open) as BlobPart], { type: "application/octet-stream" }),
            changes: shikariChanges(
              {
                position,
                fileName,
                report,
                products: Object.fromEntries(desired.products.map((p) => [p.sku, p.name])),
                misc: desired.misc,
                raffleGaps: payload.raffleGaps,
                newerVersion: backup.newerVersion,
              },
              all.some((other) => other !== d && runsMiscLine(other.config)),
            ),
          },
          error: null,
        });
      } finally {
        open.db.close();
      }
    } catch (failure) {
      refuse(said(failure, "This backup couldn’t be rebuilt."));
    }
  }

  const instances = drafts.map((d, index): ShikariInstance => {
    const position = index + 1;
    const current = d.result !== null && sameSetup(d.result.from, setupOf(d, position));
    const built = d.result?.build ?? null;
    return {
      id: `shikari-${position}`,
      name: `Shikari ${position}`,
      bot: "Shikari",
      accept: ".bak,application/octet-stream",
      working: d.working,
      hasBackup: d.backup !== null,
      error: d.unread ?? (current ? d.result!.error : null),
      needs: d.backup && d.config.memberIds.length === 0 ? "members" : null,
      build: built,
      current,
      downloaded: current && d.downloaded,
      onBackup: (file) => void load(d, file),
      onReview: () => void build(d),
      onDownload: () => {
        if (!built || !current) return;
        saveFile(built);
        update(d.key, () => ({ downloaded: true }));
      },
      config: d.config,
      settings: d.settings,
      proxyLists: d.proxyLists,
      summary: d.backup?.summary ?? null,
      others: drafts.flatMap((other, i) =>
        other === d ? [] : [{ name: `Shikari ${i + 1}`, config: other.config }],
      ),
      onConfig: (patch) => update(d.key, (now) => ({ config: { ...now.config, ...patch } })),
      onSettings: (patch) =>
        update(d.key, (now) => (now.settings ? { settings: { ...now.settings, ...patch } } : {})),
      onProxies: async (groupId, file) => {
        const list = { fileName: file.name, ...parseProxyList(await file.text()) };
        update(d.key, (now) => ({ proxyLists: { ...now.proxyLists, [groupId]: list } }));
      },
      onKeepProxies: (groupId) =>
        update(d.key, (now) => {
          const proxyLists = { ...now.proxyLists };
          delete proxyLists[groupId];
          return { proxyLists };
        }),
      onRemove:
        drafts.length > 1
          ? () => setDrafts((all) => all.filter((other) => other.key !== d.key))
          : undefined,
    };
  });

  /** Another instance, for the backup bot's profiles. Its place in the list, or nothing when full. */
  const add =
    drafts.length < MAX_INSTANCES
      ? () => {
          setDrafts((all) => [
            ...all,
            draft(Math.max(...all.map((d) => d.key)) + 1, {
              ...defaultInstanceConfig(),
              bot: "backup",
            }),
          ]);
          return `shikari-${drafts.length + 1}`;
        }
      : undefined;

  return { instances, add };
}
