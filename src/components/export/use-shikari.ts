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
  type Result,
  type Working,
} from "@/components/export/instance";
import { prepareShikariExport } from "@/lib/shikari/actions";
import { buildInstance } from "@/lib/shikari/build";
import { shikariChanges } from "@/lib/shikari/changes";
import type { ShikariInstanceConfig } from "@/lib/shikari/config";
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

type State = Setup & {
  working: Working | null;
  /** Why its backup couldn't be read. */
  unread: string | null;
  result: Result<Setup> | null;
  downloaded: boolean;
};

export type ShikariInstance = Instance & {
  bot: "Shikari";
  config: ShikariInstanceConfig;
  settings: TaskSettings | null;
  proxyLists: Record<number, ProxyUpload>;
  /** What its backup holds. Null until one is added. */
  summary: BackupSummary | null;
  onConfig: (patch: Partial<ShikariInstanceConfig>) => void;
  onSettings: (patch: Partial<TaskSettings>) => void;
  onProxies: (groupId: number, file: File) => void;
  onKeepProxies: (groupId: number) => void;
};

const setupOf = ({ config, backup, settings, proxyLists }: Setup): Setup => ({
  config,
  backup,
  settings,
  proxyLists,
});

/**
 * Shikari: its setup, and building its backup, which holds everyone's profiles.
 *
 * Everything heavy happens HERE, in the browser: a backup is opened, read and rebuilt with
 * SQLite compiled to WebAssembly, and only the setup goes to the server -- which answers with
 * what the vault says it should hold.
 */
export function useShikari(saved: ShikariInstanceConfig): ShikariInstance {
  const [state, setState] = useState<State>({
    config: saved,
    backup: null,
    settings: null,
    proxyLists: {},
    working: null,
    unread: null,
    result: null,
    downloaded: false,
  });
  const update = (change: Partial<State>) => setState((now) => ({ ...now, ...change }));

  async function load(file: File) {
    update({ working: "Reading…", unread: null });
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
      update({ ...read, result: null, downloaded: false });
      await build({ config: state.config, ...read });
    } catch (failure) {
      update({
        backup: null,
        settings: null,
        proxyLists: {},
        result: null,
        working: null,
        unread: said(failure, "That file couldn’t be read."),
      });
    }
  }

  /** Rebuilds the backup from what the vault says it should hold. */
  async function build(from: Setup) {
    const { backup, settings, config, proxyLists } = from;
    if (!backup || !settings) return;
    const finish = (result: Omit<Result<Setup>, "from">) =>
      update({ working: null, downloaded: false, result: { from, ...result } });
    const refuse = (error: string) => finish({ build: null, error });

    update({ working: "Building…" });
    const payload = await prepareShikariExport(config).catch(() => UNREACHABLE);
    if (!payload.ok) return refuse(payload.error);
    const desired = payload.instance;

    await nextFrame();
    try {
      const open = openBackup(await loadSqlJs(), backup.bytes);
      try {
        // Hashed before and after in the one copy, rather than a second copy kept to compare
        // against: a backup is 170 MB, and the browser holds it twice already.
        const before = tableHashes(open.db);
        const report = buildInstance(open.db, desired, {
          sections: config.sections,
          removeProfileGroups: groupsToClear(backup.summary, config.groups),
          proxyLists: Object.entries(proxyLists).map(([groupId, list]) => ({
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
        const fileName = `okie-shikari-${today()}.bak`;
        finish({
          build: {
            fileName,
            file: new Blob([backupBytes(open) as BlobPart], { type: "application/octet-stream" }),
            changes: shikariChanges({
              fileName,
              report,
              products: Object.fromEntries(desired.products.map((p) => [p.sku, p.name])),
              runsMisc: desired.runsMisc,
              newerVersion: backup.newerVersion,
            }),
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

  const { config, backup, settings, proxyLists, working, unread, result } = state;
  const current = result !== null && sameSetup(result.from, setupOf(state));
  const built = result?.build ?? null;
  return {
    id: "shikari",
    name: "Shikari",
    bot: "Shikari",
    accept: ".bak,application/octet-stream",
    working,
    hasBackup: backup !== null,
    error: unread ?? (current ? result.error : null),
    needs: null,
    build: built,
    current,
    downloaded: current && state.downloaded,
    onBackup: (file) => void load(file),
    onReview: () => void build(setupOf(state)),
    onDownload: () => {
      if (!built || !current) return;
      saveFile(built);
      update({ downloaded: true });
    },
    config,
    settings,
    proxyLists,
    summary: backup?.summary ?? null,
    onConfig: (patch) => setState((now) => ({ ...now, config: { ...now.config, ...patch } })),
    onSettings: (patch) =>
      setState((now) => (now.settings ? { ...now, settings: { ...now.settings, ...patch } } : now)),
    onProxies: async (groupId, file) => {
      const list = { fileName: file.name, ...parseProxyList(await file.text()) };
      setState((now) => ({ ...now, proxyLists: { ...now.proxyLists, [groupId]: list } }));
    },
    onKeepProxies: (groupId) =>
      setState((now) => {
        const lists = { ...now.proxyLists };
        delete lists[groupId];
        return { ...now, proxyLists: lists };
      }),
  };
}
