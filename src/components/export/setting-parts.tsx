import type { ReactNode } from "react";
import { Tick } from "@/components/ui/tick";

/** A heading on an instance's Settings tab, and what it covers. */
export function SettingGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-base font-semibold text-white">{title}</h3>
      {children}
    </section>
  );
}

/** A setting that's on or off. `hint` is a tooltip: what ticking it covers. */
export function SettingTick({
  label,
  hint,
  note,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  note?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex min-h-11 items-center text-sm sm:min-h-10">
      <Tick label={label} checked={checked} disabled={disabled} onChange={onChange}>
        <span data-tip={hint}>
          <span className={disabled ? "" : "text-white"}>{label}</span> {note}
        </span>
      </Tick>
    </div>
  );
}
