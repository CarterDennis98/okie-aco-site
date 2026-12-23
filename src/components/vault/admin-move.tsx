"use client";

import { useRef } from "react";
import { SiteLogo } from "@/components/site-logo";
import { SelectField } from "@/components/ui/field";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import { plural } from "@/lib/format";
import { siteUsesProfiles } from "@/lib/sites";
import { assignProfiles } from "@/lib/vault/assign-actions";

/**
 * Moving profiles to another runner's bot: full admins only, which the action checks for itself.
 * Never on picking a name alone, since each move is work for two runners.
 */

export type RunnerOption = { id: string; name: string };

export function MoveProfiles({
  title,
  siteKey,
  logo,
  runners,
  which,
  onMoved,
  onClose,
}: {
  title: string;
  siteKey: string;
  logo: string | null;
  runners: RunnerOption[];
  /** What moves, as the action's own fields: logins, or whole members and whose share of them. */
  which: [string, string][];
  onMoved: (message: string) => void;
  onClose: () => void;
}) {
  const to = useRef("");
  return (
    <SidePanel
      title={title}
      lead={<SiteLogo site={siteKey} logo={logo} height={24} />}
      onClose={onClose}
    >
      <PanelForm
        action={(form) => {
          to.current = String(form.get("assigneeId"));
          return assignProfiles(form);
        }}
        onDone={({ moved }) => {
          const picked = runners.find((runner) => runner.id === to.current)?.name ?? "them";
          const name = picked === "You" ? "you" : picked;
          const noun = plural(moved, siteUsesProfiles(siteKey) ? "profile" : "login");
          onMoved(moved === 0 ? `Already with ${name}.` : `Moved ${moved} ${noun} to ${name}.`);
        }}
        submit="Move"
        submitting="Moving…"
        onCancel={onClose}
      >
        <input type="hidden" name="siteKey" value={siteKey} />
        {which.map(([name, value]) => (
          <input key={`${name} ${value}`} type="hidden" name={name} value={value} />
        ))}
        <SelectField label="Runner" name="assigneeId" required defaultValue="">
          <option value="" disabled>
            Pick a runner
          </option>
          {runners.map((runner) => (
            <option key={runner.id} value={runner.id}>
              {runner.name}
            </option>
          ))}
        </SelectField>
      </PanelForm>
    </SidePanel>
  );
}
