"use client";

import { useId, useState, type ReactNode } from "react";
import type { ValorOverview } from "@/db/queries/valor";
import { MISC_LINE } from "@/lib/products/misc-line";
import { prepareValorExport } from "@/lib/valor/actions";
import { buildValorInstance } from "@/lib/valor/build";
import {
  ACO_BACKUP,
  ACO_MAIN,
  PKC_TASK_GROUPS,
  TARGET_PROXY_GROUP,
  TARGET_TASK_GROUP,
  groupKey,
} from "@/lib/valor/format";
import {
  SKU_GROUP_DEFAULT_PROXY,
  SKU_GROUP_PREFIX,
  SKU_GROUP_TEMPLATE,
  comboKey,
  skuGroupName,
} from "@/lib/valor/sku-groups";
import {
  readValorSetup,
  valorSetupFile,
  writeValorSetup,
  type ValorSetup,
} from "@/lib/valor/setup";
import {
  FIRST_INSTANCE_CAP,
  MISC_POSITION,
  VALOR_POSITIONS,
  type ValorPosition,
} from "@/lib/valor/split";
import {
  hasTargetSide,
  summarizeValorBackup,
  type SummaryPkcPlan,
  type ValorGroupLine,
  type ValorSummary,
} from "@/lib/valor/summary";
import type {
  MiscTaskLine,
  PkcTaskPlan,
  TaskGroupReport,
  ValorProfileLine,
  ValorReport,
} from "@/lib/valor/types";
import { LeadDot, Status } from "@/components/ui/status";
import {
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD_SM,
  LABEL,
  PANEL,
  type Tone,
} from "@/components/ui/styles";
import { rememberedPerSite } from "@/components/vault/remembered-choice";

/**
 * The Valor export, start to finish, like the Shikari one beside it: add each instance's
 * backup, review what the export would change in it, then download.
 *
 * The backups are read and rebuilt HERE, in the browser, and never uploaded: only which
 * instances to build goes to the server, which answers with what the vault says each should
 * hold. Who runs where is a fixed rule (valor/split.ts), so there is little to set up:
 *
 *   - FIRST, while any SKU is posted on Pokémon Center Products, how the Pokémon Center tasks
 *     are built (PkcTaskPlan): from the sign-ups, an "ACO - <SKUs>" group per combination on
 *     the proxy list picked for it here, or the default way. Nothing else shows until it's
 *     chosen. With no SKU posted there is no choice: the default way.
 *   - The second instance's "Target tasks" box: whether it runs the Miscellaneous line. Until
 *     the operator clicks it, it follows the backup -- on when it has a Target side, off when
 *     it has none -- and off, Target is left exactly as it is.
 *
 * A backup is the zip Valor exports, or an older one-file .json, and comes back out as the
 * same kind of file (valor/setup.ts).
 */

type Slot = { name: string; size: number; setup: ValorSetup };

type PkcMode = PkcTaskPlan["mode"];

/**
 * The proxy list picked for each SKU combination's group, in this browser, by comboKey: the
 * same SKUs are usually signed up for again until the drop, and so picked for again.
 */
const { useAll: useProxyPicks, save: saveProxyPick } = rememberedPerSite(
  "okie:valor:sku-proxies",
  (value): value is string => typeof value === "string" && value.length > 0 && value.length < 200,
);

/** “PKC ACO - ISP”, “PKC ACO - Resi” and “PKC ACO (backup) - Resi”. */
const FIXED_GROUPS = (() => {
  const names = PKC_TASK_GROUPS.map((g) => `“${g.name}”`);
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
})();

type Built = {
  position: ValorPosition;
  sourceName: string;
  fileName: string;
  productNames: Record<string, string>;
  report: ValorReport | null;
  /** The rebuilt file, or null when it must not be downloaded. */
  file: Blob | null;
  error: string | null;
};

/**
 * The file input is sr-only inside its label, so the global focus ring would land on a 1px box
 * nobody can see: the label shows the ring instead while its input has keyboard focus.
 */
const FILE_FOCUS =
  "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--color-focus)]";

const n = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** "3 added · 12 updated", leaving out the zeroes; "no changes" when everything is. */
function tally(parts: [number, string][]): string {
  const said = parts.filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`);
  return said.length > 0 ? said.join(" · ") : "no changes";
}

/** Names listed in full before a list is said by reason instead. */
const LISTED = 25;

/** Gives the browser a frame to paint "Building…" before the main thread goes heads-down. */
const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 30));

export function ValorExport({ overview }: { overview: ValorOverview }) {
  const [slots, setSlots] = useState<Partial<Record<ValorPosition, Slot>>>({});
  const [loading, setLoading] = useState<ValorPosition | null>(null);
  const [slotError, setSlotError] = useState<Partial<Record<ValorPosition, string>>>({});
  const [step, setStep] = useState<"setup" | "review" | "done">("setup");
  const [built, setBuilt] = useState<Built[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The "Target tasks" box as the operator set it; null until they do. */
  const [targetChoice, setTargetChoice] = useState<boolean | null>(null);
  /** How the Pokémon Center tasks are built, as the operator chose; null until they do. */
  const [pkcChoice, setPkcChoice] = useState<PkcMode | null>(null);
  const remembered = useProxyPicks();

  const miscBackup = slots[MISC_POSITION]?.setup.backup;
  const target = targetChoice ?? (miscBackup ? hasTargetSide(miscBackup) : true);
  const runsMisc = (position: ValorPosition) => position === MISC_POSITION && target;

  // Building from sign-ups is offered only while a SKU is posted to sign up for.
  const offered = overview.skus.products.length > 0;
  const pkcMode: PkcMode | null = offered ? pkcChoice : "default";
  const loaded = VALOR_POSITIONS.filter((p) => slots[p]);
  // Every proxy list in the backups added, once by name, with the instances that hold it.
  const proxyLists = new Map<string, ProxyList>();
  for (const position of loaded) {
    for (const group of Object.values(slots[position]!.setup.backup.proxies.groups)) {
      const entry = proxyLists.get(groupKey(group.name)) ?? { name: group.name, on: [] };
      if (!entry.on.includes(position)) entry.on.push(position);
      proxyLists.set(groupKey(group.name), entry);
    }
  }
  /** A combination's proxy list: the one picked last time, or "PKC Resi"; null when neither is here. */
  const pickFor = (skus: string[]): string | null => {
    for (const name of [remembered[comboKey(skus)], SKU_GROUP_DEFAULT_PROXY]) {
      const found = name === undefined ? undefined : proxyLists.get(groupKey(name));
      if (found) return found.name;
    }
    return null;
  };
  const planFor = (position: ValorPosition): SummaryPkcPlan =>
    pkcMode === "skus"
      ? {
          mode: "skus",
          groups: overview.skus.groups
            .filter((g) => g.profiles[position] > 0)
            .map((g) => ({ skus: g.skus, profiles: g.profiles[position], proxy: pickFor(g.skus) })),
        }
      : { mode: "default" };
  const summaries: Partial<Record<ValorPosition, ValorSummary>> = Object.fromEntries(
    loaded.map((p) => [p, summarizeValorBackup(slots[p]!.setup.backup, runsMisc(p), planFor(p))]),
  );

  async function load(position: ValorPosition, file: File) {
    setLoading(position);
    setSlotError((e) => ({ ...e, [position]: undefined }));
    try {
      const setup = await readValorSetup(new Uint8Array(await file.arrayBuffer()));
      setSlots((s) => ({
        ...s,
        [position]: { name: file.name, size: file.size, setup },
      }));
    } catch (failure) {
      setSlots((s) => ({ ...s, [position]: undefined }));
      setSlotError((e) => ({
        ...e,
        [position]: failure instanceof Error ? failure.message : "That file couldn't be read.",
      }));
    } finally {
      setLoading(null);
    }
  }

  async function review() {
    setError(null);
    const positions = loaded;
    if (pkcMode === null) return setError("Choose how to build the Pokémon Center tasks first.");
    if (positions.length === 0) return setError("Add at least one instance's backup first.");
    if (pkcMode === "skus") {
      const unpicked = overview.skus.groups.filter(
        (g) => positions.some((p) => g.profiles[p] > 0) && pickFor(g.skus) === null,
      );
      if (unpicked.length > 0) {
        return setError(
          `Pick a proxy list for ${unpicked.map((g) => `“${skuGroupName(g.skus)}”`).join(", ")} first.`,
        );
      }
    }
    const refused = positions.filter((p) => (summaries[p]?.problems.length ?? 0) > 0);
    if (refused.length > 0) {
      return setError(
        `Instance ${refused.join(" and ")}'s backup can't be exported as it is — see what's missing above.`,
      );
    }
    // Every combination shown, with its list: one signed up for since the page loaded gets
    // "PKC Resi", and the review says so.
    const skuProxies =
      pkcMode === "skus"
        ? Object.fromEntries(
            overview.skus.groups.flatMap((g) => {
              const pick = pickFor(g.skus);
              return pick === null ? [] : [[comboKey(g.skus), pick]];
            }),
          )
        : undefined;

    setBusy("Reading the vault…");
    const payload = await prepareValorExport({
      instances: positions,
      misc: target,
      pkc: pkcMode,
    }).catch(() => ({
      ok: false as const,
      error: "The site couldn't be reached. Nothing was exported.",
    }));
    if (!payload.ok) {
      setBusy(null);
      return setError(payload.error);
    }

    setBusy("Building the backups…");
    await nextFrame();
    const stamp = new Date().toISOString().slice(0, 10);
    const results = await Promise.all(
      positions.map(async (position): Promise<Built> => {
        const slot = slots[position]!;
        const desired = payload.instances.find((i) => i.position === position)!;
        const { extension, type } = valorSetupFile(slot.setup);
        const base = {
          position,
          sourceName: slot.name,
          fileName: `okie-valor-instance-${position}-${stamp}.${extension}`,
          productNames: Object.fromEntries(
            [
              ...desired.products,
              ...(desired.pkcTasks.mode === "skus" ? desired.pkcTasks.products : []),
            ].map((p) => [p.sku, p.name]),
          ),
        };
        try {
          const { backup, report } = buildValorInstance(slot.setup.backup, desired, {
            uuid: () => crypto.randomUUID(),
            skuProxies,
          });
          const bytes = await writeValorSetup(slot.setup, backup);
          return { ...base, report, file: new Blob([bytes], { type }), error: null };
        } catch (failure) {
          return {
            ...base,
            report: null,
            file: null,
            error: failure instanceof Error ? failure.message : "This backup couldn't be rebuilt.",
          };
        }
      }),
    );
    setBuilt(results);
    setBusy(null);
    setStep("review");
  }

  function download(instance: Built) {
    if (!instance.file) return;
    const url = URL.createObjectURL(instance.file);
    const link = document.createElement("a");
    link.href = url;
    link.download = instance.fileName;
    document.body.append(link);
    link.click();
    link.remove();
    // Long enough for the browser to have started the save; then the plaintext goes.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function confirm() {
    for (const instance of built) download(instance);
    setStep("done");
  }

  function startOver() {
    // The rebuilt files hold every card in clear. Dropping them is the point.
    setBuilt([]);
    setSlots({});
    setTargetChoice(null);
    setPkcChoice(null);
    setStep("setup");
  }

  if (step !== "setup") {
    const ready = built.filter((b) => b.file);
    return (
      <div className="space-y-6">
        {built.map((b) => (
          <InstanceReview
            key={b.position}
            built={b}
            done={step === "done"}
            onDownload={() => download(b)}
          />
        ))}
        <div className="flex flex-wrap items-center gap-3">
          {step === "review" ? (
            <>
              <button type="button" onClick={() => setStep("setup")} className={BUTTON_OUTLINE}>
                Back
              </button>
              <button
                type="button"
                onClick={confirm}
                disabled={ready.length === 0}
                className={BUTTON_PRIMARY}
              >
                {ready.length === 0
                  ? "Nothing to download"
                  : `Download ${n(ready.length, "backup")}`}
              </button>
            </>
          ) : (
            <button type="button" onClick={startOver} className={BUTTON_OUTLINE}>
              Start over
            </button>
          )}
          <p className="basis-full text-xs text-[var(--color-muted)]">
            {step === "review"
              ? "Nothing is downloaded until you confirm. Each file holds cards and passwords in clear: load it into Valor, then delete it."
              : "Downloaded. Load each file into its own Valor instance, then delete the files."}
          </p>
        </div>
      </div>
    );
  }

  const share = (position: ValorPosition) =>
    overview.instances.find((i) => i.position === position) ?? { main: 0, backup: 0 };

  const choice = offered ? (
    <PkcModeChoice mode={pkcMode} onChange={setPkcChoice} posted={overview.skus.products.length} />
  ) : (
    <p className="text-xs text-[var(--color-muted)]">
      No SKUs are posted on Pokémon Center Products, so the Pokémon Center tasks are built the
      default way: every profile in {FIXED_GROUPS}.
    </p>
  );
  // The choice comes first: until it's made there is nothing else to set up.
  if (pkcMode === null) return <div className="space-y-6">{choice}</div>;

  return (
    <div className="space-y-6">
      {choice}
      {VALOR_POSITIONS.map((position) => {
        const counts = share(position);
        const summary = summaries[position];
        const signedUp = overview.skus.groups.filter((g) => g.profiles[position] > 0);
        const signed = signedUp.reduce((sum, g) => sum + g.profiles[position], 0);
        const idle = overview.skus.idle[position];
        // Tasks a Target left alone still holds, from an earlier export or set up by hand.
        const leftInTarget =
          position === MISC_POSITION && !target
            ? (summary?.taskGroups.find((g) => groupKey(g.name) === groupKey(TARGET_TASK_GROUP))
                ?.count ?? 0)
            : 0;
        return (
          <section key={position} className={`${PANEL} p-5 sm:p-6`}>
            <h3 className="text-base font-semibold text-white">Instance {position}</h3>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              {position === 1
                ? `Pokémon Center: the first ${FIRST_INSTANCE_CAP} main-bot and first ${FIRST_INSTANCE_CAP} backup-bot profiles, by name.`
                : `Pokémon Center: every profile past the first ${FIRST_INSTANCE_CAP} of each.${target ? ` Target: the ${MISC_LINE} line's picks.` : ""}`}
            </p>
            <p className="mt-1 text-sm text-[var(--color-fg)]">
              Runs {n(counts.main, "main-bot profile")} in &ldquo;{ACO_MAIN}&rdquo; and{" "}
              {n(counts.backup, "backup-bot profile")} in &ldquo;{ACO_BACKUP}&rdquo;
              {runsMisc(position) &&
                `, and ${n(overview.misc.profiles, "Target profile")} of ${n(overview.misc.members, "member")} for the ${MISC_LINE} line’s ${n(overview.misc.products, "product")}, on “${TARGET_PROXY_GROUP}”`}
              .
            </p>
            {pkcMode === "skus" && (
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                {signed > 0
                  ? `${n(signed, "profile")} signed up for SKUs, in ${n(signedUp.length, `“${SKU_GROUP_PREFIX}…” group`)}`
                  : "Nobody here is signed up for a SKU"}
                {idle > 0 &&
                  `; ${n(idle, "profile")} signed up for nothing ${idle === 1 ? "gets" : "get"} no task`}
                .
              </p>
            )}

            {position === MISC_POSITION && (
              <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={target}
                  onChange={(event) => setTargetChoice(event.currentTarget.checked)}
                  className="mt-0.5 size-4 accent-[var(--color-brand)]"
                />
                <span>
                  <span className="font-medium text-white">Target tasks</span>
                  <span className="block text-xs text-[var(--color-muted)]">
                    The {MISC_LINE} line&rsquo;s picks, built into Target&rsquo;s profiles, logins,
                    mailboxes and tasks. Off, the export leaves Target exactly as it is, and a
                    backup without it is fine.
                    {targetChoice === null &&
                      miscBackup &&
                      !target &&
                      " Off for this backup, which has no Target groups."}
                  </span>
                </span>
              </label>
            )}
            {leftInTarget > 0 && (
              <p className="mt-2 flex gap-1.5 text-xs text-[var(--color-warn)]">
                <LeadDot tone="warn" />
                <span>
                  &ldquo;{TARGET_TASK_GROUP}&rdquo; keeps its {n(leftInTarget, "task")} as they are.
                  If Shikari runs the {MISC_LINE} line this drop, don&rsquo;t start them here.
                </span>
              </p>
            )}

            <div className="mt-4">
              {/* A field's #646464 edge, dashed to say "choose a file". It used to be red while
                  empty, but red is kept for the one button that confirms. */}
              <label
                className={
                  `flex cursor-pointer flex-wrap items-center gap-3 rounded-control border border-dashed border-[var(--color-edge-strong)] px-4 py-3 text-sm transition-colors hover:bg-[var(--color-elevated)] ${FILE_FOCUS} ` +
                  (slots[position] ? "text-[var(--color-muted)]" : "text-[var(--color-fg)]")
                }
              >
                <input
                  type="file"
                  accept=".zip,.json,application/zip,application/json"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) load(position, file);
                    event.currentTarget.value = "";
                  }}
                />
                <span className="font-semibold text-white">
                  {loading === position
                    ? "Reading…"
                    : slots[position]
                      ? "Replace backup"
                      : "Choose this instance's Valor backup (.zip)"}
                </span>
                {slots[position] && summary && (
                  <span>
                    {slots[position]!.name} · {megabytes(slots[position]!.size)} · Valor{" "}
                    {summary.version}
                  </span>
                )}
              </label>
              {slotError[position] && (
                <p role="alert" className="mt-2 text-sm text-[var(--color-warn)]">
                  {slotError[position]}
                </p>
              )}
              {summary && <BackupSummary summary={summary} />}
            </div>
          </section>
        );
      })}

      {pkcMode === "skus" && (
        <SkuGroups
          skus={overview.skus}
          lists={[...proxyLists.values()]}
          loaded={loaded}
          pickFor={pickFor}
          onPick={(skus, name) => saveProxyPick(comboKey(skus), name)}
        />
      )}

      {overview.own > 0 && (
        <p className="text-xs text-[var(--color-muted)]">
          Your own {n(overview.own, "Pokémon Center profile")} {overview.own === 1 ? "is" : "are"}{" "}
          left out: they stay in their own groups in Valor, as you keep them.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {/* Red, as the setup's one confirmation: it builds the files the review shows. */}
        <button type="button" onClick={review} disabled={busy !== null} className={BUTTON_PRIMARY}>
          {busy ?? "Review changes"}
        </button>
        {error && (
          <p role="alert" className="basis-full text-sm text-[var(--color-warn)]">
            {error}
          </p>
        )}
        <p className="basis-full text-xs text-[var(--color-muted)]">
          Add one backup or both: each is built on its own. Nothing downloads until you confirm.
        </p>
      </div>
    </div>
  );
}

/** What the export does to a group, as its status: a dot and a word. */
const ROLE: Record<ValorGroupLine["role"], { tone: Tone; label: string; title?: string }> = {
  rebuilt: { tone: "good", label: "Rebuilt" },
  new: { tone: "good", label: "New", title: "Made by this export" },
  emptied: {
    tone: "warn",
    label: "Emptied",
    title: "Its ACO tasks come out; tasks of your own stay",
  },
  removed: {
    tone: "warn",
    label: "Taken out",
    title: "Removed, tasks and all: nobody here is signed up for these SKUs now",
  },
  untouched: { tone: "neutral", label: "Left as it is" },
};

/** The choice that comes first: SKU sign-ups, or the default groups. */
function PkcModeChoice({
  mode,
  onChange,
  posted,
}: {
  mode: PkcMode | null;
  onChange: (mode: PkcMode) => void;
  posted: number;
}) {
  const title = useId();
  return (
    <section className={`${PANEL} p-5 sm:p-6`}>
      <h3 id={title} className="text-base font-semibold text-white">
        Pokémon Center tasks
      </h3>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        {n(posted, "SKU")} {posted === 1 ? "is" : "are"} posted on Pokémon Center Products. Choose
        how this export builds the tasks.
      </p>
      <div role="radiogroup" aria-labelledby={title} className="mt-3 grid gap-2 sm:grid-cols-2">
        <ModeOption
          checked={mode === "skus"}
          onSelect={() => onChange("skus")}
          title="SKU sign-ups"
          detail={`A task group per combination of SKUs members signed up for, named “${SKU_GROUP_PREFIX}<SKUs>”, on the proxy list you pick for each. ${FIXED_GROUPS} lose their ACO tasks; your own tasks in them stay.`}
        />
        <ModeOption
          checked={mode === "default"}
          onSelect={() => onChange("default")}
          title="Default groups"
          detail={`Every profile in ${FIXED_GROUPS}, as before sign-ups. Any “${SKU_GROUP_PREFIX}…” group comes out.`}
        />
      </div>
      {mode === null && (
        <p className="mt-3 text-xs text-[var(--color-muted)]">Choose one to add the backups.</p>
      )}
    </section>
  );
}

function ModeOption({
  checked,
  onSelect,
  title,
  detail,
}: {
  checked: boolean;
  onSelect: () => void;
  title: string;
  detail: string;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-control border px-3 py-2.5 transition-colors ${
        checked
          ? "border-[var(--color-edge-strong)] bg-[var(--color-elevated)]"
          : "border-[var(--color-edge)] hover:bg-[var(--color-elevated)]/60"
      }`}
    >
      <input
        type="radio"
        name="valor-pkc-mode"
        checked={checked}
        onChange={onSelect}
        className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand)]"
      />
      <span>
        <span className="block text-sm font-semibold text-white">{title}</span>
        <span className="block text-xs text-[var(--color-muted)]">{detail}</span>
      </span>
    </label>
  );
}

type ProxyList = { name: string; on: ValorPosition[] };

/** SKU sign-ups: each "ACO - <SKUs>" group the export would make, and its proxy list. */
function SkuGroups({
  skus,
  lists,
  loaded,
  pickFor,
  onPick,
}: {
  skus: ValorOverview["skus"];
  lists: ProxyList[];
  loaded: ValorPosition[];
  pickFor: (skus: string[]) => string | null;
  onPick: (skus: string[], name: string) => void;
}) {
  const id = useId();
  const productName = new Map(skus.products.map((p) => [p.sku, p.name]));
  const idle = skus.idle[1] + skus.idle[2];
  return (
    <section className={`${PANEL} p-5 sm:p-6`}>
      <h3 className="text-base font-semibold text-white">SKU groups</h3>
      <p className="mt-1 text-sm text-[var(--color-muted)]">
        One task group per combination of SKUs signed up for, with a task for each profile signed up
        for exactly those — main-bot and backup-bot alike. New tasks copy &ldquo;
        {SKU_GROUP_TEMPLATE}&rdquo;&rsquo;s settings and check out on the proxy list picked here.
      </p>
      {skus.groups.length === 0 ? (
        <p className="mt-3 flex gap-1.5 text-sm text-[var(--color-warn)]">
          <LeadDot tone="warn" />
          <span>
            Nobody has signed up for a SKU yet: no group would be made, and no Pokémon Center
            profile would get a task.
          </span>
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--color-edge)] border-y border-[var(--color-edge)]">
          {skus.groups.map((g, i) => {
            const pick = pickFor(g.skus);
            return (
              <li
                key={comboKey(g.skus)}
                className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold break-words text-white">
                    {skuGroupName(g.skus)}
                  </p>
                  <p className="text-xs text-[var(--color-muted)]">
                    {g.skus.map((sku) => productName.get(sku) ?? sku).join(" · ")}
                  </p>
                  <p className="mt-0.5 text-xs text-[var(--color-fg)]">
                    {VALOR_POSITIONS.map(
                      (p) => `Instance ${p}: ${n(g.profiles[p], "profile")}`,
                    ).join(" · ")}
                  </p>
                </div>
                <div className="w-full sm:w-60">
                  <label htmlFor={`${id}-${i}`} className={LABEL}>
                    Proxy list
                  </label>
                  <select
                    id={`${id}-${i}`}
                    value={pick ?? ""}
                    disabled={lists.length === 0}
                    onChange={(event) => onPick(g.skus, event.currentTarget.value)}
                    className={`${FIELD_SM} w-full`}
                  >
                    {pick === null && (
                      <option value="" disabled>
                        {lists.length === 0 ? "Add a backup first" : "Choose one"}
                      </option>
                    )}
                    {lists.map((list) => (
                      <option key={list.name} value={list.name}>
                        {list.name}
                        {loaded.length > 1 && list.on.length < loaded.length
                          ? ` (instance ${list.on.join(", ")} only)`
                          : ""}
                      </option>
                    ))}
                  </select>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-[var(--color-muted)]">
        {idle > 0 &&
          `${n(idle, "profile")} signed up for nothing ${idle === 1 ? "stays" : "stay"} in “${ACO_MAIN}” or “${ACO_BACKUP}” with no task. `}
        {FIXED_GROUPS} lose their ACO tasks, so no profile runs twice. Your picks are remembered in
        this browser.
      </p>
    </section>
  );
}

function BackupSummary({ summary }: { summary: ValorSummary }) {
  const groups = (title: string, lines: ValorGroupLine[]) =>
    lines.length > 0 && (
      <div>
        <p className="font-medium text-[var(--color-muted)]">{title}</p>
        <ul className="mt-0.5 space-y-0.5">
          {lines.map((g, i) => (
            <li key={`${g.name}-${i}`} className="flex flex-wrap items-center gap-x-2">
              <span className={g.role === "untouched" ? "text-[var(--color-muted)]" : "text-white"}>
                {g.name} · {g.count.toLocaleString("en-US")}
              </span>
              <Status tone={ROLE[g.role].tone} title={ROLE[g.role].title}>
                {ROLE[g.role].label}
              </Status>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="mt-3 space-y-3 text-xs">
      {summary.problems.length > 0 && (
        <p
          role="alert"
          className="rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-3 py-2 text-sm text-[var(--color-warn)]"
        >
          This backup can&rsquo;t be exported as it is: {summary.problems.join("; ")}.
        </p>
      )}
      {summary.otherVersion && (
        <p className="flex gap-1.5 text-[var(--color-warn)]">
          <LeadDot tone="warn" />
          <span>
            Valor {summary.version} — the export was built against Valor 3.0. Check the rebuilt file
            in a spare Valor first.
          </span>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {groups("Profile groups", summary.profileGroups)}
        {groups("Task groups", summary.taskGroups)}
        {groups("Login groups", summary.loginGroups)}
      </div>
      <p className="text-[var(--color-muted)]">
        {n(summary.mailboxes, "IMAP mailbox", "IMAP mailboxes")}
      </p>
    </div>
  );
}

function Block({
  title,
  summary,
  changed,
  children,
}: {
  title: string;
  summary: string;
  changed: boolean;
  children?: ReactNode;
}) {
  return (
    <details open={changed} className="border-t border-[var(--color-edge)] py-2.5">
      <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-semibold text-white">{title}</span>
        <span className={changed ? "text-[var(--color-fg)]" : "text-[var(--color-muted)]"}>
          {summary}
        </span>
      </summary>
      {children && <div className="mt-2 space-y-2 pl-1 text-xs">{children}</div>}
    </details>
  );
}

function Lines({
  label,
  lines,
  tone = "fg",
}: {
  label: string;
  lines: ValorProfileLine[];
  tone?: "fg" | "warn" | "muted";
}) {
  if (lines.length === 0) return null;
  const color =
    tone === "warn"
      ? "text-[var(--color-warn)]"
      : tone === "muted"
        ? "text-[var(--color-muted)]"
        : "text-[var(--color-fg)]";
  const list = (
    <ul className="mt-0.5 space-y-0.5">
      {lines.map((line, i) => (
        <li key={`${line.name}-${i}`}>
          <span className="text-white">{line.name}</span>
          {line.owner && <span className="text-[var(--color-muted)]"> · {line.owner}</span>}
          {line.fields && line.fields.length > 0 && (
            <span className="text-[var(--color-muted)]"> — {line.fields.join(", ")}</span>
          )}
          {line.why && <span className="text-[var(--color-muted)]"> — {line.why}</span>}
        </li>
      ))}
    </ul>
  );
  // Amber means profiles taken out or skipped: a warning, so the heading gets a warning's dot
  // as well as its colour.
  if (lines.length <= LISTED) {
    return (
      <div>
        <p className={`flex gap-1.5 font-medium ${color}`}>
          {tone === "warn" && <LeadDot tone="warn" />}
          <span className="min-w-0">
            {label} ({lines.length})
          </span>
        </p>
        {list}
      </div>
    );
  }
  // A long list -- the first export takes hundreds of profiles out of Target -- is said by
  // reason, or by what changed, with every name one click away.
  const counts = new Map<string, number>();
  for (const line of lines) {
    for (const key of line.why ? [line.why] : (line.fields ?? []))
      counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return (
    <div>
      <p className={`flex gap-1.5 font-medium ${color}`}>
        {tone === "warn" && <LeadDot tone="warn" />}
        <span className="min-w-0">
          {label} ({lines.length})
          {counts.size > 0 && (
            <span className="font-normal text-[var(--color-muted)]">
              {" "}
              — {[...counts].map(([key, count]) => `${key} ×${count}`).join(" · ")}
            </span>
          )}
        </span>
      </p>
      <details className="mt-0.5">
        <summary className={`${BUTTON_QUIET} cursor-pointer`}>Every name</summary>
        {list}
      </details>
    </div>
  );
}

function Names({
  label,
  items,
  tone = "fg",
}: {
  label: string;
  items: string[];
  tone?: "fg" | "warn" | "muted";
}) {
  if (items.length === 0) return null;
  const color =
    tone === "warn"
      ? "text-[var(--color-warn)]"
      : tone === "muted"
        ? "text-[var(--color-muted)]"
        : "text-[var(--color-fg)]";
  // Amber is a warning -- something removed, or missing -- so it gets the dot too, as in Lines.
  return (
    <p className={`flex gap-1.5 ${color}`}>
      {tone === "warn" && <LeadDot tone="warn" />}
      <span className="min-w-0">
        <span className="font-medium">{label}:</span> {items.join(", ")}
      </span>
    </p>
  );
}

/** One "ACO - <SKUs>" group in the review: what it watches, on what, and who it runs. */
function SkuGroupBlock({
  group: g,
  name,
}: {
  group: TaskGroupReport;
  name: (sku: string) => string;
}) {
  const retargeted = g.retargeted ?? 0;
  return (
    <Block
      title={g.name}
      changed={g.added.length + g.removed.length + g.renamed + retargeted > 0}
      summary={`${g.created ? "new group · " : ""}${tally([
        [g.added.length, "added"],
        [g.removed.length, "taken out"],
        [g.renamed, "renamed"],
        [g.kept - g.renamed, "kept"],
      ])} → ${n(g.after, "task")} on “${g.proxy}”`}
    >
      <Names label="Watches" items={(g.skus ?? []).map((sku) => `${name(sku)} (${sku})`)} />
      <Names label="Added for" items={g.added} />
      <Names
        label="Taken out (signed up for other SKUs now, or none)"
        items={g.removed}
        tone="muted"
      />
      {retargeted > 0 && (
        <p className="text-[var(--color-muted)]">
          {n(retargeted, "kept task")} set to these SKUs on &ldquo;{g.proxy}&rdquo;.
        </p>
      )}
      {g.copiedFrom && (
        <p className="flex gap-1.5 text-[var(--color-warn)]">
          <LeadDot tone="warn" />
          <span>New tasks copy their settings from {g.copiedFrom}, which stays where it is.</span>
        </p>
      )}
      {g.untouched > 0 && (
        <p className="text-[var(--color-muted)]">
          {n(g.untouched, "task")} for profiles in other groups, left as they are.
        </p>
      )}
    </Block>
  );
}

function InstanceReview({
  built,
  done,
  onDownload,
}: {
  built: Built;
  done: boolean;
  onDownload: () => void;
}) {
  const r = built.report;
  const name = (sku: string) => built.productNames[sku] ?? sku;
  const tasks = (lines: MiscTaskLine[]) =>
    lines.length === 0
      ? "no task"
      : lines.map((t) => `${t.skus.map(name).join(", ")} ×${t.qty}`).join(" · ");

  return (
    <section className={`${PANEL} p-5 sm:p-6`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white">Instance {built.position}</h3>
          <p className="text-xs text-[var(--color-muted)]">
            From {built.sourceName}
            {r ? ` · Valor ${r.version}` : ""}
            {r
              ? ` · ${n(r.pkc.main, "main-bot profile")}, ${n(r.pkc.backup, "backup-bot profile")}`
              : ""}
            {r?.pkc.mode === "skus" ? ` · ${n(r.pkc.skuGroups.length, "SKU group")}` : ""}
            {r?.misc ? ` · ${n(r.misc.tasks.after, "Target task")}` : ""}
          </p>
        </div>
        {done && built.file && (
          <button type="button" onClick={onDownload} className={BUTTON_OUTLINE}>
            Download again
          </button>
        )}
      </div>

      {built.error && (
        <p
          role="alert"
          className="mt-3 rounded-panel border border-[var(--color-brand)]/50 bg-[var(--color-brand)]/10 px-3 py-2 text-sm"
        >
          {built.error} This backup won&rsquo;t be exported.
        </p>
      )}

      {r && (
        <div className="mt-4">
          {r.warnings.length > 0 && (
            <ul className="mb-3 space-y-1 rounded-panel border border-[var(--color-warn)]/40 bg-[var(--color-warn)]/5 px-3 py-2 text-sm text-[var(--color-warn)]">
              {r.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          <Block
            title="Pokémon Center profiles"
            changed={
              r.pkc.profiles.added.length +
                r.pkc.profiles.updated.length +
                r.pkc.profiles.moved.length +
                r.pkc.profiles.removed.length >
              0
            }
            summary={tally([
              [r.pkc.profiles.added.length, "new"],
              [r.pkc.profiles.updated.length, "updated"],
              [r.pkc.profiles.moved.length, "moved"],
              [r.pkc.profiles.removed.length, "removed"],
              [r.pkc.profiles.unchanged, "unchanged"],
            ])}
          >
            <Lines label="New" lines={r.pkc.profiles.added} />
            <Lines label="Updated" lines={r.pkc.profiles.updated} />
            <Lines label="Moved between main and backup" lines={r.pkc.profiles.moved} />
            <Lines label="Removed" lines={r.pkc.profiles.removed} tone="warn" />
          </Block>

          {r.pkc.taskGroups.map((g) =>
            g.emptied ? (
              <Block
                key={g.name}
                title={g.name}
                changed={false}
                summary={`${g.removed.length > 0 ? `${n(g.removed.length, "ACO task")} taken out` : "no ACO task"} → ${n(g.after, "task")}`}
              >
                <p className="text-[var(--color-muted)]">
                  Built from SKU sign-ups, so its profiles run in the &ldquo;{SKU_GROUP_PREFIX}
                  …&rdquo; groups instead.
                  {g.untouched > 0 &&
                    ` ${n(g.untouched, "task")} for profiles in other groups, left as they are.`}
                </p>
              </Block>
            ) : (
              <Block
                key={g.name}
                title={g.name}
                changed={g.added.length + g.removed.length + g.renamed > 0}
                summary={`${tally([
                  [g.added.length, "added"],
                  [g.removed.length, "removed"],
                  [g.renamed, "renamed"],
                  [g.kept - g.renamed, "kept"],
                ])} → ${n(g.after, "task")}`}
              >
                <Names label="Added for" items={g.added} />
                <Names label="Removed" items={g.removed} tone="warn" />
                {g.copiedFrom && (
                  <p className="flex gap-1.5 text-[var(--color-warn)]">
                    <LeadDot tone="warn" />
                    <span>
                      New tasks copy their settings from {g.copiedFrom}, which stays in the group.
                    </span>
                  </p>
                )}
                {g.untouched > 0 && (
                  <p className="text-[var(--color-muted)]">
                    {n(g.untouched, "task")} for profiles in other groups, left as they are.
                  </p>
                )}
              </Block>
            ),
          )}

          {r.pkc.skuGroups.map((g) => (
            <SkuGroupBlock key={g.name} group={g} name={name} />
          ))}

          {r.pkc.removedGroups.length > 0 && (
            <Block
              title={`“${SKU_GROUP_PREFIX}…” groups taken out`}
              changed
              summary={`${n(r.pkc.removedGroups.length, "group")}, ${n(
                r.pkc.removedGroups.reduce((sum, g) => sum + g.tasks, 0),
                "task",
              )}`}
            >
              <Names
                label={
                  r.pkc.mode === "skus"
                    ? "Nobody here is signed up for their SKUs now"
                    : "Built the default way, so these come out"
                }
                items={r.pkc.removedGroups.map((g) => `${g.name} (${n(g.tasks, "task")})`)}
                tone="warn"
              />
            </Block>
          )}

          {r.pkc.mode === "skus" && r.pkc.idle.length > 0 && (
            <Block
              title="Signed up for nothing"
              changed={false}
              summary={`${n(r.pkc.idle.length, "profile")} with no task`}
            >
              <Lines
                label={`In “${ACO_MAIN}” or “${ACO_BACKUP}”, with no task`}
                lines={r.pkc.idle}
                tone="muted"
              />
            </Block>
          )}

          {r.misc && (
            <>
              <Block
                title="Target profiles"
                changed={
                  r.misc.profiles.added.length +
                    r.misc.profiles.updated.length +
                    r.misc.profiles.removed.length +
                    r.misc.skipped.length >
                  0
                }
                summary={tally([
                  [r.misc.profiles.added.length, "new"],
                  [r.misc.profiles.updated.length, "updated"],
                  [r.misc.profiles.removed.length, "removed"],
                  [r.misc.profiles.unchanged, "unchanged"],
                  [r.misc.skipped.length, "skipped"],
                ])}
              >
                <Lines label="New" lines={r.misc.profiles.added} />
                <Lines label="Updated" lines={r.misc.profiles.updated} />
                <Lines label="Skipped" lines={r.misc.skipped} tone="warn" />
                <Lines label="Removed" lines={r.misc.profiles.removed} tone="muted" />
              </Block>
              <Block
                title="Target logins"
                changed={
                  r.misc.accounts.added.length +
                    r.misc.accounts.updated.length +
                    r.misc.accounts.removed >
                  0
                }
                summary={tally([
                  [r.misc.accounts.added.length, "new"],
                  [r.misc.accounts.updated.length, "password changed"],
                  [r.misc.accounts.removed, "removed"],
                  [r.misc.accounts.unchanged, "unchanged"],
                ])}
              >
                <Names label="New" items={r.misc.accounts.added} />
                <Names label="Password changed" items={r.misc.accounts.updated} />
              </Block>
              <Block
                title="IMAP"
                changed={
                  r.misc.imap.added.length +
                    r.misc.imap.updated.length +
                    r.misc.imap.removed +
                    r.misc.imap.missing.length >
                  0
                }
                summary={tally([
                  [r.misc.imap.added.length, "new"],
                  [r.misc.imap.updated.length, "updated"],
                  [r.misc.imap.removed, "removed"],
                  [r.misc.imap.unchanged, "unchanged"],
                ])}
              >
                <Names label="New" items={r.misc.imap.added} />
                <Names label="Updated" items={r.misc.imap.updated} />
                <Names label="No mailbox on file" items={r.misc.imap.missing} tone="warn" />
              </Block>
              <Block
                title={`Target tasks (${MISC_LINE})`}
                changed={r.misc.tasks.changed.length > 0}
                summary={`${tally([
                  [r.misc.tasks.changed.length, "profiles changed"],
                  [r.misc.tasks.unchanged, "unchanged"],
                ])} → ${n(r.misc.tasks.after, "task")}`}
              >
                {r.misc.tasks.changed.length > 0 && (
                  <ul className="space-y-0.5">
                    {r.misc.tasks.changed.map((c) => (
                      <li key={c.profile}>
                        <span className="text-white">{c.profile}</span>
                        <span className="text-[var(--color-muted)]"> {tasks(c.before)}</span>
                        <span className="text-[var(--color-fg)]"> → {tasks(c.after)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {r.misc.tasks.untouched > 0 && (
                  <p className="text-[var(--color-muted)]">
                    {n(r.misc.tasks.untouched, "task")} for profiles outside &ldquo;Target&rdquo;,
                    left as they are.
                  </p>
                )}
              </Block>
            </>
          )}
        </div>
      )}
    </section>
  );
}
