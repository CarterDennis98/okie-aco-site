"use client";

import { useState } from "react";
import { FileButton } from "@/components/export/file-button";
import { SettingGroup, SettingTick } from "@/components/export/setting-parts";
import type { ProxyUpload, ShikariInstance } from "@/components/export/use-shikari";
import { Field, SelectField } from "@/components/ui/field";
import { BUTTON_OUTLINE_SM, BUTTON_QUIET } from "@/components/ui/styles";
import { count } from "@/lib/export/changes";
import { MISC_LINE } from "@/lib/products/misc-line";
import { MAX_QTY, STANDARD_QTY, runnableQty } from "@/lib/products/qty";
import {
  defaultGroupChoice,
  groupChoice,
  groupKey,
  type BackupSummary,
  type SummaryProfileGroup,
} from "@/lib/shikari/snapshot";
import type { Sections, TaskSettings } from "@/lib/shikari/types";

/** `within`: one that does nothing without that other one. */
const SECTIONS: { key: keyof Sections; label: string; hint: string; within?: keyof Sections }[] = [
  {
    key: "profiles",
    label: "Profiles",
    hint: "Cards, addresses and names. Target profiles that don’t run here are removed.",
  },
  {
    key: "accounts",
    label: "Logins",
    hint: "Target passwords. Logins no profile here uses are removed.",
  },
  {
    key: "imap",
    label: "App passwords",
    hint: "For the inboxes these profiles’ codes go to. Ones nothing uses are removed.",
  },
  { key: "proxies", label: "Proxies", hint: "Only the lists you replace." },
  {
    key: "tasks",
    label: "Target tasks",
    hint: `Checkout tasks and watchdogs, except for ${MISC_LINE} products.`,
  },
  {
    key: "misc",
    label: `${MISC_LINE} tasks`,
    hint: "Valor 2 can run these too. Start them on one bot only.",
    within: "tasks",
  },
  {
    key: "wipes",
    label: "Profile wipes",
    hint: "One for each profile that’s new here or has a new card, address or login. Wipes that haven’t run yet are kept.",
  },
  {
    key: "raffles",
    label: "Raffles",
    hint: "A task group for each raffle, with every profile that entered it.",
  },
];

/** What an export may change in a Shikari instance's backup, and how its tasks are set up. */
export function ShikariSettings({ instance }: { instance: ShikariInstance }) {
  const { config, settings, summary, onConfig, onRemove } = instance;
  const { sections } = config;

  return (
    <div className="mt-6 grid gap-x-12 gap-y-8 lg:grid-cols-2">
      <div className="space-y-8">
        <SettingGroup title="Update in the backup">
          <div className="grid gap-x-6 sm:grid-cols-2">
            {SECTIONS.map(({ key, label, hint, within }) => (
              <SettingTick
                key={key}
                label={label}
                hint={hint}
                checked={sections[key]}
                disabled={within && !sections[within]}
                onChange={(on) => onConfig({ sections: { ...sections, [key]: on } })}
              />
            ))}
          </div>
        </SettingGroup>
        {summary && sections.profiles && <ClearOut instance={instance} summary={summary} />}
      </div>
      <div className="space-y-8">
        {summary && settings && sections.tasks && (
          <Tasks
            settings={settings}
            proxyGroups={summary.proxyGroups}
            onChange={instance.onSettings}
          />
        )}
        {summary && sections.proxies && summary.proxyGroups.length > 0 && (
          <Proxies instance={instance} summary={summary} />
        )}
      </div>
      {onRemove && (
        <div className="lg:col-span-2">
          <button type="button" onClick={onRemove} className={`${BUTTON_QUIET} min-h-11`}>
            Remove instance
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The other Target profile groups in the backup, each kept or cleared out -- by default cleared
 * when nothing runs its profiles. A group that isn't Target is never touched, so isn't listed.
 */
function ClearOut({
  instance: { config, onConfig },
  summary,
}: {
  instance: ShikariInstance;
  summary: BackupSummary;
}) {
  const groups = summary.profileGroups.filter((g) => g.role === "other");
  if (groups.length === 0) return null;

  const choose = (group: SummaryProfileGroup, on: boolean) => {
    const choice = on ? "remove" : "keep";
    const saved = { ...config.groups };
    // Only a choice that differs from the default is remembered, so a group that starts
    // being run is kept next time unless it was cleared on purpose.
    if (choice === defaultGroupChoice(group)) delete saved[groupKey(group.name)];
    else saved[groupKey(group.name)] = choice;
    onConfig({ groups: saved });
  };

  return (
    <SettingGroup title="Clear out">
      {groups.map((group) => {
        const on = groupChoice(group, config.groups) === "remove";
        return (
          <SettingTick
            key={group.id}
            label={group.name}
            checked={on}
            onChange={(next) => choose(group, next)}
            note={
              group.tasks > 0 &&
              (on ? (
                <span className="text-[var(--color-warn)]">Its Target tasks go too</span>
              ) : (
                <span className="text-[var(--color-muted)]">
                  ({count(group.tasks, "task uses", "tasks use")} it)
                </span>
              ))
            }
          />
        );
      })}
    </SettingGroup>
  );
}

function Tasks({
  settings,
  proxyGroups,
  onChange,
}: {
  settings: TaskSettings;
  proxyGroups: { id: number; name: string }[];
  onChange: (patch: Partial<TaskSettings>) => void;
}) {
  const proxies = (label: string, key: "checkoutProxyGroupId" | "watchdogProxyGroupId") => (
    <SelectField
      label={label}
      value={settings[key] ?? ""}
      onChange={({ currentTarget: { value } }) =>
        onChange({ [key]: value === "" ? null : Number(value) })
      }
    >
      <option value="">Leave as each task has it</option>
      {proxyGroups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </SelectField>
  );

  return (
    <SettingGroup title="Tasks">
      <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
        <NumberField
          label="Quantity when none is picked"
          min={1}
          max={MAX_QTY}
          value={settings.checkoutQty}
          problem={
            settings.checkoutQty === STANDARD_QTY
              ? undefined
              : `Members are told it’s ${STANDARD_QTY}.`
          }
          onChange={(value) => onChange({ checkoutQty: runnableQty(value, settings.checkoutQty) })}
        />
        <NumberField
          label="Remote watchdogs"
          min={0}
          max={3}
          value={settings.remoteWatchdogs}
          onChange={(remoteWatchdogs) => onChange({ remoteWatchdogs })}
        />
        {proxies("Checkout proxies", "checkoutProxyGroupId")}
        {proxies("Watchdog proxies", "watchdogProxyGroupId")}
        <DelaysField
          delays={settings.watchdogIntervals}
          onChange={(watchdogIntervals) => onChange({ watchdogIntervals })}
        />
        <NumberField
          label="Products per watchdog"
          min={1}
          max={30}
          value={settings.skusPerWatchdog}
          onChange={(skusPerWatchdog) => onChange({ skusPerWatchdog })}
        />
      </div>
    </SettingGroup>
  );
}

/** Typed freely, and read when the field is left: what can't be used goes back to what it was. */
function NumberField({
  label,
  value,
  min,
  max,
  problem,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  problem?: string;
  onChange: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <Field
      label={label}
      type="number"
      min={min}
      max={max}
      value={text ?? value}
      problem={problem}
      onChange={(event) => setText(event.currentTarget.value)}
      onBlur={() => {
        const typed = Math.floor(Number(text));
        if (text?.trim() && Number.isFinite(typed)) {
          const next = Math.min(max, Math.max(min, typed));
          if (next !== value) onChange(next);
        }
        setText(null);
      }}
    />
  );
}

/** "3333, 4444": a watchdog for each, on every list of products. */
function DelaysField({
  delays,
  onChange,
}: {
  delays: number[];
  onChange: (delays: number[]) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const said = delays.join(", ");
  return (
    <Field
      label="Watchdog delays (ms)"
      inputMode="numeric"
      value={text ?? said}
      onChange={(event) => setText(event.currentTarget.value)}
      onBlur={() => {
        const next = (text ?? "")
          .split(/[\s,]+/)
          .map((v) => Math.floor(Number(v)))
          .filter((v) => Number.isFinite(v) && v > 0)
          .slice(0, 6);
        if (next.length > 0 && next.join(", ") !== said) onChange(next);
        setText(null);
      }}
    />
  );
}

/** Each proxy list in the backup, and a new one for it from a .txt. */
function Proxies({
  instance: { proxyLists, onProxies, onKeepProxies },
  summary,
}: {
  instance: ShikariInstance;
  summary: BackupSummary;
}) {
  return (
    <SettingGroup title="Proxies">
      <ul>
        {summary.proxyGroups.map((group) => {
          const upload = proxyLists[group.id];
          return (
            <li
              key={group.id}
              className="flex min-h-13 flex-wrap items-center gap-x-3 border-b border-[var(--color-edge)] py-2 text-sm"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-white">
                {group.name}
              </span>
              <span className="tabular-nums">
                {count(upload ? upload.proxies.length : group.count, "proxy", "proxies")}
              </span>
              {upload && (
                <button
                  type="button"
                  onClick={() => onKeepProxies(group.id)}
                  className={`${BUTTON_QUIET} min-h-11 px-2 sm:min-h-9`}
                >
                  Undo
                </button>
              )}
              <FileButton
                accept=".txt,text/plain"
                onFile={(file) => onProxies(group.id, file)}
                className={`${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`}
              >
                Replace
              </FileButton>
              {upload && <ProxyProblems upload={upload} />}
            </li>
          );
        })}
      </ul>
    </SettingGroup>
  );
}

function ProxyProblems({ upload: { fileName, proxies, invalid } }: { upload: ProxyUpload }) {
  if (invalid.length === 0 && proxies.length > 0) return null;
  const lines = invalid.slice(0, 5).join(", ") + (invalid.length > 5 ? ", …" : "");
  return (
    <p role="alert" className="basis-full text-xs text-[var(--color-warn)]">
      {proxies.length === 0
        ? `No proxies could be read in ${fileName}, so this list would be left empty.`
        : `${count(invalid.length, "line")} in ${fileName} couldn’t be read: ${lines}.`}
    </p>
  );
}
