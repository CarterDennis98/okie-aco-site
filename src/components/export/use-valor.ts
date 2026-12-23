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
import { rememberedPerSite } from "@/components/vault/remembered-choice";
import type { ValorSkus } from "@/db/queries/valor";
import { count } from "@/lib/export/changes";
import { MISC_LINE } from "@/lib/products/misc-line";
import { prepareValorExport } from "@/lib/valor/actions";
import { buildValorInstance } from "@/lib/valor/build";
import { valorChanges } from "@/lib/valor/changes";
import { groupKey } from "@/lib/valor/format";
import {
  readValorSetup,
  valorSetupFile,
  writeValorSetup,
  type ValorSetup,
} from "@/lib/valor/setup";
import { SKU_GROUP_DEFAULT_PROXY, comboKey } from "@/lib/valor/sku-groups";
import { MISC_POSITION, VALOR_POSITIONS, type ValorPosition } from "@/lib/valor/split";
import { backupProblems, hasTargetSide, targetTasks } from "@/lib/valor/summary";
import type { PkcTaskPlan } from "@/lib/valor/types";

/**
 * The proxy list picked for each SKU combination's group, in this browser, by comboKey: the
 * same SKUs are usually signed up for again until the drop, and so picked for again.
 */
const { useAll: useProxyPicks, save: saveProxyPick } = rememberedPerSite(
  "okie:valor:sku-proxies",
  (value): value is string => typeof value === "string" && value.length > 0 && value.length < 200,
);

type PkcMode = PkcTaskPlan["mode"];

type Slot = {
  setup: ValorSetup | null;
  working: Working | null;
  /** Why its backup couldn't be read. */
  unread: string | null;
  /** From its backup, and its choices as JSON. */
  result: Result<{ setup: ValorSetup | null; choices: string }> | null;
  downloaded: boolean;
};

export type SkuGroup = {
  skus: string[];
  profiles: number;
  /** The proxy list its tasks check out on. Null: none picked, and no "PKC Resi" to fall back on. */
  proxy: string | null;
};

export type ValorInstance = Instance & {
  bot: "Valor";
  /**
   * How the Pokémon Center tasks are built, on both instances: from SKU sign-ups, or one for
   * every profile. Absent while no SKU is posted, when there's only the second. Null until
   * it's chosen.
   */
  pkc?: { mode: PkcMode | null; onChange: (mode: PkcMode) => void };
  /** Whether it runs the Miscellaneous line. The second instance's alone. */
  misc?: { on: boolean; onChange: (on: boolean) => void };
  /** Built from sign-ups: the group each combination of SKUs gets here. Null otherwise. */
  skuGroups: SkuGroup[] | null;
  /** The proxy lists its backup holds. */
  proxyLists: string[];
  onProxy: (skus: string[], list: string) => void;
};

const EMPTY: Slot = { setup: null, working: null, unread: null, result: null, downloaded: false };

/**
 * The two Valor instances, built like the Shikari ones beside them: read and rebuilt in the
 * browser, never uploaded. Who runs where is a fixed rule (valor/split.ts), so there is little
 * to set up. A backup is the zip Valor exports, or an older one-file .json, and comes back out
 * as the same kind of file (valor/setup.ts).
 */
export function useValor(
  skus: ValorSkus,
  onNeeds: (id: string, tab: Needs) => void,
): ValorInstance[] {
  const [slots, setSlots] = useState<Record<ValorPosition, Slot>>({ 1: EMPTY, 2: EMPTY });
  const [chosenPkc, setChosenPkc] = useState<PkcMode | null>(null);
  const [chosenMisc, setChosenMisc] = useState<boolean | null>(null);
  const picks = useProxyPicks();

  const offered = skus.products.length > 0;
  const pkc: PkcMode | null = offered ? chosenPkc : "default";

  /** What one instance's build is asked for, given its backup. */
  function choicesFor(position: ValorPosition, setup: ValorSetup | null) {
    const lists = setup ? Object.values(setup.backup.proxies.groups).map((g) => g.name) : [];
    // The one picked last time for these SKUs, or "PKC Resi", as this backup spells it.
    const proxyFor = (combo: string[]) => {
      for (const name of [picks[comboKey(combo)], SKU_GROUP_DEFAULT_PROXY]) {
        const found = name && lists.find((list) => groupKey(list) === groupKey(name));
        if (found) return found;
      }
      return null;
    };
    const groups = skus.groups
      .filter((g) => g.profiles[position] > 0)
      .map((g) => ({ skus: g.skus, profiles: g.profiles[position], proxy: proxyFor(g.skus) }));
    // Until it's clicked it follows the backup: on when there is a Target side, off when not.
    const misc =
      position === MISC_POSITION && (chosenMisc ?? (setup ? hasTargetSide(setup.backup) : true));
    return { pkc, misc, groups: pkc === "skus" ? groups : null, lists };
  }
  const asJson = ({ pkc, misc, groups }: ReturnType<typeof choicesFor>) =>
    JSON.stringify([pkc, misc, groups?.map((g) => [g.skus, g.proxy])]);

  const update = (position: ValorPosition, change: Partial<Slot>) =>
    setSlots((all) => ({ ...all, [position]: { ...all[position], ...change } }));

  async function load(position: ValorPosition, file: File) {
    update(position, { working: "Reading…", unread: null });
    let setup: ValorSetup;
    try {
      setup = await readValorSetup(new Uint8Array(await file.arrayBuffer()));
    } catch (failure) {
      return update(position, { ...EMPTY, unread: said(failure, "That file couldn’t be read.") });
    }
    update(position, { ...EMPTY, setup });
    await build(position, setup);
  }

  async function build(position: ValorPosition, setup: ValorSetup) {
    const choices = choicesFor(position, setup);
    const from = { setup, choices: asJson(choices) };
    const finish = (result: Omit<Result<typeof from>, "from">) =>
      update(position, { working: null, downloaded: false, result: { from, ...result } });
    const refuse = (error: string) => finish({ build: null, error });
    const ask = (error: string) => {
      onNeeds(`valor-${position}`, "settings");
      refuse(error);
    };

    if (choices.pkc === null) return ask("Choose which Pokémon Center profiles get a task.");
    const problems = backupProblems(setup.backup, choices.misc);
    if (problems.length > 0)
      return refuse(`This backup can’t be exported. It has ${problems.join(", and ")}.`);
    if (choices.groups?.some((g) => g.proxy === null))
      return ask("Pick proxies for every SKU sign-up.");

    update(position, { working: "Building…" });
    const payload = await prepareValorExport({
      instances: [position],
      misc: choices.misc,
      pkc: choices.pkc,
    }).catch(() => UNREACHABLE);
    if (!payload.ok) return refuse(payload.error);
    const [desired] = payload.instances;

    await nextFrame();
    try {
      const { backup, report } = buildValorInstance(setup.backup, desired, {
        uuid: () => crypto.randomUUID(),
        // One signed up for since the page loaded isn't here: it gets "PKC Resi", and the
        // build says so.
        skuProxies: choices.groups
          ? Object.fromEntries(choices.groups.map((g) => [comboKey(g.skus), g.proxy!]))
          : undefined,
      });
      const bytes = await writeValorSetup(setup, backup);
      const { extension, type } = valorSetupFile(setup);
      const products = [
        ...desired.products,
        ...(desired.pkcTasks.mode === "skus" ? desired.pkcTasks.products : []),
      ];
      const left = position === MISC_POSITION && !choices.misc ? targetTasks(setup.backup) : 0;
      finish({
        build: {
          fileName: `okie-valor-${position}-${today()}.${extension}`,
          file: new Blob([bytes], { type }),
          changes: valorChanges(
            report,
            Object.fromEntries(products.map((p) => [p.sku, p.name])),
            left > 0
              ? [
                  `Target keeps its ${count(left, "task")}. If Shikari runs ${MISC_LINE} products this drop, don’t start them here.`,
                ]
              : [],
          ),
        },
        error: null,
      });
    } catch (failure) {
      refuse(said(failure, "This backup couldn’t be rebuilt."));
    }
  }

  return VALOR_POSITIONS.map((position): ValorInstance => {
    const { setup, working, unread, result, downloaded } = slots[position];
    const choices = choicesFor(position, setup);
    const current = result !== null && sameSetup(result.from, { setup, choices: asJson(choices) });
    const built = result?.build ?? null;
    return {
      id: `valor-${position}`,
      name: `Valor ${position}`,
      bot: "Valor",
      accept: ".zip,.json,application/zip,application/json",
      working,
      hasBackup: setup !== null,
      error: unread ?? (current ? result.error : null),
      needs:
        setup && (pkc === null || choices.groups?.some((g) => g.proxy === null))
          ? "settings"
          : null,
      build: built,
      current,
      downloaded: current && downloaded,
      onBackup: (file) => void load(position, file),
      onReview: () => {
        if (setup) void build(position, setup);
      },
      onDownload: () => {
        if (!built || !current) return;
        saveFile(built);
        update(position, { downloaded: true });
      },
      pkc: offered ? { mode: pkc, onChange: setChosenPkc } : undefined,
      misc: position === MISC_POSITION ? { on: choices.misc, onChange: setChosenMisc } : undefined,
      skuGroups: choices.groups,
      proxyLists: choices.lists,
      onProxy: (combo, list) => saveProxyPick(comboKey(combo), list),
    };
  });
}
