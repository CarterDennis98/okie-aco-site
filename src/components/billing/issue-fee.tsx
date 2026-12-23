"use client";

import { useEffect, useState } from "react";
import { PanelFacts } from "@/components/ui/facts";
import { Field, SelectField } from "@/components/ui/field";
import { PanelForm, SidePanel, usePanelChanged } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM, FIELD, LABEL } from "@/components/ui/styles";
import { OFFLINE } from "@/components/ui/use-run";
import type { AdHocProfileOption, AdHocSite } from "@/db/queries/ad-hoc";
import {
  adHocDropLabel,
  MAX_LINES,
  parseAdHocLines,
  parseDropDate,
  priceAdHocBill,
  todayInDropZone,
  type AdHocLine,
  type AdHocLineInput,
  type AdHocTotals,
} from "@/lib/billing/ad-hoc";
import { issueAdHocFee, loadAdHocProfiles } from "@/lib/billing/ad-hoc-actions";
import { dropName } from "@/lib/format";
import { money } from "@/lib/money";

/**
 * Billing a member by hand, for a retailer `/pas run` can't see. See lib/billing/ad-hoc.ts.
 *
 * Filled in, then reviewed. The review is worked out by the functions the action stores with, and
 * the action refuses any total but the one reviewed: what was on screen when it was issued is
 * the bill.
 *
 * One key per bill, made as the panel opens, so a double press or a retried request lands on the
 * same charge.
 */

export type FeeSite = AdHocSite & {
  /** Who a fee here is owed to, as the viewer should read it: "you", a name, "Okie ACO". */
  owedTo: string;
};

type Review = {
  profile: AdHocProfileOption;
  drop: string;
  lines: AdHocLine[];
  totals: AdHocTotals;
};

type Row = AdHocLineInput & { id: number };

const row = (id: number): Row => ({ id, product: "", fee: "", qty: "1" });

export function IssueFee({
  sites,
  last,
  onIssued,
  onClose,
}: {
  sites: FeeSite[];
  /** The retailer and date of the last one issued. */
  last: { siteKey: string; date: string } | null;
  onIssued: (fee: { siteKey: string; date: string; message: string }) => void;
  onClose: () => void;
}) {
  const [key] = useState(() => crypto.randomUUID());
  const [siteKey, setSiteKey] = useState(last?.siteKey ?? sites[0].siteKey);
  const [date, setDate] = useState(last?.date ?? todayInDropZone());
  const [profiles, setProfiles] = useState<AdHocProfileOption[] | "failed" | null>(null);
  const [memberId, setMemberId] = useState("");
  const [profileId, setProfileId] = useState("");
  const [rows, setRows] = useState<Row[]>([row(0)]);
  const [review, setReview] = useState<Review | null>(null);
  const site = sites.find((s) => s.siteKey === siteKey) ?? sites[0];

  useEffect(() => {
    let current = true;
    loadAdHocProfiles(siteKey)
      .catch(() => null)
      .then((list) => {
        if (current) setProfiles(list ?? "failed");
      });
    return () => {
      current = false;
    };
  }, [siteKey]);

  const list = Array.isArray(profiles) ? profiles : [];
  const members = [...new Map(list.map((p) => [p.memberId, p.memberName]))].sort((a, b) =>
    a[1].localeCompare(b[1]),
  );
  const theirs = list.filter((p) => p.memberId === memberId);

  function pickMember(id: string) {
    setMemberId(id);
    const of = list.filter((p) => p.memberId === id);
    // The only one is the one.
    setProfileId(of.length === 1 ? of[0].id : "");
  }

  async function toReview() {
    const profile = list.find((p) => p.id === profileId);
    if (!profile) return { ok: false as const, error: "Pick the profile that checked out." };
    const day = parseDropDate(date);
    if (!day) return { ok: false as const, error: "Pick a drop date in the last 90 days." };
    const parsed = parseAdHocLines(rows);
    if (!parsed.ok) return parsed;
    setReview({
      profile,
      drop: dropName(adHocDropLabel(site.label, day)),
      lines: parsed.lines,
      totals: priceAdHocBill(parsed.lines, profile.discounted),
    });
    return { ok: true as const };
  }

  async function issue({ profile, totals }: Review) {
    // What was typed, not the review: the action reads and prices it again for itself, and
    // checks its total against the one reviewed.
    const form = new FormData();
    form.set("key", key);
    form.set("siteKey", siteKey);
    form.set("profileId", profile.id);
    form.set("date", date);
    form.set("reviewedTotal", String(totals.totalCents));
    for (const { product, fee, qty } of rows) {
      form.append("product", product);
      form.append("fee", fee);
      form.append("qty", qty);
    }
    return issueAdHocFee(form).catch(() => OFFLINE);
  }

  if (review) {
    const { profile, lines, totals } = review;
    return (
      <SidePanel title="Review the fee" onClose={onClose}>
        <PanelForm
          key="review"
          action={() => issue(review)}
          onDone={(result) =>
            onIssued({
              siteKey,
              date,
              message: `${result.memberName} owes ${money(result.totalCents)}. It’s on their dashboard, but we don’t message them about it.`,
            })
          }
          submit={`Issue ${money(totals.totalCents)}`}
          submitting="Issuing…"
          cancelLabel="Back"
          onCancel={() => setReview(null)}
        >
          <PanelFacts
            facts={{
              Member: profile.memberName,
              Profile: profile.name,
              Charge: review.drop,
              "Owed to": site.owedTo === "you" ? "You" : site.owedTo,
            }}
          />
          <ul className="mt-7 flex flex-col gap-2 text-sm">
            {lines.map((line) => (
              <li key={line.productKey} className="flex justify-between gap-4">
                <span className="min-w-0 break-words">
                  {line.qty > 1 && `${line.qty} × `}
                  {line.label}
                </span>
                <span className="tabular-nums">{money(line.subtotalCents)}</span>
              </li>
            ))}
            {totals.discountCents > 0 && (
              <li className="flex justify-between gap-4">
                <span>OG discount</span>
                <span className="tabular-nums">−{money(totals.discountCents)}</span>
              </li>
            )}
            <li className="flex justify-between gap-4 border-t border-[var(--color-edge)] pt-3 text-base font-bold text-white">
              <span>Total</span>
              <span className="tabular-nums">{money(totals.totalCents)}</span>
            </li>
          </ul>
        </PanelForm>
      </SidePanel>
    );
  }

  return (
    <SidePanel title="Issue a fee" onClose={onClose}>
      <PanelForm key="form" action={toReview} submit="Review" onCancel={onClose}>
        <div className="grid grid-cols-2 gap-3">
          <SelectField
            label="Retailer"
            value={siteKey}
            onChange={(event) => {
              setSiteKey(event.currentTarget.value);
              setProfiles(null);
              setMemberId("");
              setProfileId("");
            }}
          >
            {sites.map((s) => (
              <option key={s.siteKey} value={s.siteKey}>
                {s.label}
              </option>
            ))}
          </SelectField>
          <Field
            label="Drop date"
            type="date"
            value={date}
            max={todayInDropZone()}
            onChange={(event) => setDate(event.currentTarget.value)}
            required
          />
          <SelectField
            label="Member"
            value={memberId}
            onChange={(event) => pickMember(event.currentTarget.value)}
            disabled={list.length === 0}
            problem={profiles === "failed" ? "Couldn’t load your members. Open this again." : ""}
            required
          >
            <option value="">{profiles === null ? "Loading…" : "Pick a member"}</option>
            {members.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Profile"
            value={profileId}
            onChange={(event) => setProfileId(event.currentTarget.value)}
            disabled={theirs.length === 0}
            required
          >
            <option value="">Pick a profile</option>
            {theirs.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
                {!profile.active && " (off)"}
              </option>
            ))}
          </SelectField>
        </div>
        <Products rows={rows} onChange={setRows} />
      </PanelForm>
    </SidePanel>
  );
}

/** What each unit of each product is charged at. */
function Products({ rows, onChange }: { rows: Row[]; onChange: (rows: Row[]) => void }) {
  const changed = usePanelChanged();
  const cell = (
    { id, ...values }: Row,
    index: number,
    name: keyof AdHocLineInput,
    label: string,
    input: { inputMode?: "decimal" | "numeric"; maxLength: number; className?: string },
  ) => {
    const { className = "", ...rest } = input;
    return (
      <label className={className}>
        {/* From `sm` a row is one line, so only the first says what's in it. */}
        <span className={`${LABEL} ${index > 0 ? "sm:sr-only" : ""}`}>{label}</span>
        <input
          {...rest}
          value={values[name]}
          onChange={(event) => {
            const value = event.currentTarget.value;
            onChange(rows.map((r) => (r.id === id ? { ...r, [name]: value } : r)));
          }}
          autoComplete="off"
          required
          className={`${FIELD} w-full`}
        />
      </label>
    );
  };

  return (
    <fieldset className="mt-7">
      <legend className="mb-3 text-base font-semibold text-white">Products</legend>
      <ul className="flex flex-col gap-5 sm:gap-2">
        {rows.map((r, index) => (
          <li
            key={r.id}
            className={`grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_5.5rem_4.5rem_auto] ${rows.length > 1 ? "grid-cols-[1fr_1fr_auto]" : "grid-cols-2"}`}
          >
            {cell(r, index, "product", "Product", {
              maxLength: 200,
              className: "col-span-full sm:col-span-1",
            })}
            {cell(r, index, "fee", "Fee for each", { inputMode: "decimal", maxLength: 12 })}
            {cell(r, index, "qty", "Quantity", { inputMode: "numeric", maxLength: 3 })}
            {rows.length > 1 && (
              <button
                type="button"
                aria-label={`Remove ${r.product || `product ${index + 1}`}`}
                onClick={() => {
                  onChange(rows.filter((other) => other.id !== r.id));
                  changed();
                }}
                className="inline-flex size-11 items-center justify-center rounded-control text-[var(--color-muted)] transition-colors hover:text-white sm:size-10"
              >
                <svg
                  aria-hidden
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  className="size-4"
                >
                  <path d="M5 5l14 14M19 5L5 19" />
                </svg>
              </button>
            )}
          </li>
        ))}
      </ul>
      {rows.length < MAX_LINES && (
        <button
          type="button"
          onClick={() => onChange([...rows, row(Math.max(...rows.map((r) => r.id)) + 1)])}
          className={`${BUTTON_OUTLINE_SM} mt-3 min-h-11 sm:min-h-9`}
        >
          Add product
        </button>
      )}
    </fieldset>
  );
}
