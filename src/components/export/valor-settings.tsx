"use client";

import { SettingTick } from "@/components/export/setting-parts";
import type { ValorInstance } from "@/components/export/use-valor";
import { SelectField } from "@/components/ui/field";
import { FIELD_SM, LIST_ROW } from "@/components/ui/styles";
import type { ValorSkus } from "@/db/queries/valor";
import { MISC_LINE } from "@/lib/products/misc-line";
import { comboKey } from "@/lib/valor/sku-groups";

const COLUMNS = "sm:grid sm:grid-cols-[minmax(0,3fr)_minmax(5rem,1fr)_14rem] sm:gap-x-6";

export function ValorSettings({
  instance: { name, hasBackup, pkc, misc, skuGroups, proxyLists, onProxy },
  products,
}: {
  instance: ValorInstance;
  products: ValorSkus["products"];
}) {
  const nameOf = new Map(products.map((p) => [p.sku, p.name]));
  return (
    <div className="mt-6 space-y-8">
      <div className="space-y-4">
        {pkc && (
          <SelectField
            label="Pokémon Center tasks for"
            className="sm:w-80"
            value={pkc.mode ?? ""}
            onChange={(event) =>
              pkc.onChange(event.currentTarget.value as NonNullable<typeof pkc.mode>)
            }
          >
            {pkc.mode === null && (
              <option value="" disabled>
                Choose one
              </option>
            )}
            <option value="skus">Profiles signed up for a SKU</option>
            <option value="default">Every profile</option>
          </SelectField>
        )}
        {misc && (
          <SettingTick
            label={`${MISC_LINE} tasks`}
            hint="Shikari can run these too. Start them on one bot only."
            checked={misc.on}
            onChange={misc.onChange}
          />
        )}
      </div>

      {hasBackup && skuGroups?.length === 0 && (
        <p className="text-sm">Nobody on {name} has signed up for a SKU.</p>
      )}
      {hasBackup && !!skuGroups?.length && (
        <div>
          <div
            className={`hidden h-11 items-center text-xs font-semibold text-[var(--color-muted)] ${COLUMNS}`}
          >
            <span>Signed up for</span>
            <span>Profiles</span>
            <span>Proxies</span>
          </div>
          <ul>
            {skuGroups.map(({ skus, profiles, proxy }) => {
              const signedUpFor = skus.map((sku) => nameOf.get(sku) ?? sku).join(", ");
              return (
                <li
                  key={comboKey(skus)}
                  className={`${LIST_ROW} min-h-13 flex-wrap gap-y-2 py-2 ${COLUMNS}`}
                >
                  <div className="min-w-0 basis-full">
                    <p className="font-semibold text-white">{signedUpFor}</p>
                    <p className="text-xs text-[var(--color-muted)] sm:hidden">
                      {profiles} {profiles === 1 ? "profile" : "profiles"}
                    </p>
                  </div>
                  <span className="hidden tabular-nums sm:block">{profiles}</span>
                  <select
                    aria-label={`Proxies for ${signedUpFor}`}
                    value={proxy ?? ""}
                    onChange={(event) => onProxy(skus, event.currentTarget.value)}
                    className={`${FIELD_SM} min-h-11 w-full sm:min-h-9`}
                  >
                    {proxy === null && (
                      <option value="" disabled>
                        Pick proxies
                      </option>
                    )}
                    {proxyLists.map((list) => (
                      <option key={list}>{list}</option>
                    ))}
                  </select>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
