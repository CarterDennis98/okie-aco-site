"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { SiteLogo } from "@/components/site-logo";
import { LineForm } from "@/components/products/line-form";
import { ProductForm } from "@/components/products/product-form";
import { ProductImage, SetLogo } from "@/components/products/product-image";
import { ProductPanel, type ProductSite } from "@/components/products/product-panel";
import type { PickProfile } from "@/components/products/profile-picks";
import { SetArranger } from "@/components/products/set-arranger";
import { SetForm } from "@/components/products/set-form";
import { SkuForm } from "@/components/products/sku-form";
import { useFolded } from "@/components/products/use-folded";
import { usePicks } from "@/components/products/use-picks";
import { Chevron } from "@/components/ui/chevron";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { SidePanel } from "@/components/ui/side-panel";
import {
  BUTTON_OUTLINE_SM,
  BUTTON_PRIMARY,
  BUTTON_QUIET,
  FIELD,
  LIST_ROW,
  LIST_ROW_OFF,
  LIST_ROW_ON,
} from "@/components/ui/styles";
import { Switch } from "@/components/ui/switch";
import { TILE, TILE_LOGO, TILE_OFF, TILE_ON } from "@/components/vault/retailer-picker";
import type { CatalogProduct, ProductLine, SetDetails } from "@/db/queries/products";
import { money } from "@/lib/money";
import { saveProductChoice } from "@/lib/products/actions";
import { TARGET_PRODUCTS_PATH } from "@/lib/products/paths";
import { draftOf, qtyIn, runsOn, sharedQty } from "@/lib/products/pick-draft";
import { overLimit } from "@/lib/products/qty";
import type { Choice } from "@/lib/products/selection";
import { groupByLine, groupBySet, searchGroups, searchTerms } from "@/lib/products/sets";
import { SKU_LISTS } from "@/lib/products/sku-lists";
import { siteStyle } from "@/lib/sites";

/**
 * One retailer's products, by set, and which the member is run for.
 *
 * A switch saves on the press: every profile they hold there, any added later included, at the
 * product's own qty. The row opens the product's panel, which narrows it to some of them and sets
 * how many each buys. Whoever posts the products gets their forms from here too.
 */

type Panel =
  | { kind: "add" | "lines" | "order" }
  | { kind: "product" | "edit"; id: string }
  | { kind: "set"; name: string };

/** A product just switched on, which is what the server makes of it. */
const SWITCHED_ON: Choice = { all: true, profileIds: [], qty: null, profileQty: {} };

/** Fewer than this are all in view already. */
const SEARCHABLE = 9;

const tool = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`;
const quiet = `${BUTTON_QUIET} min-h-11 whitespace-nowrap sm:min-h-8`;

export function ProductsView({
  site,
  tabs,
  retailers,
  products,
  retired,
  profiles,
  initialChoices,
  canPost,
  counts,
  ownCounts,
  picks,
  setOrder,
  setDetails,
  lines,
  notice,
}: {
  site: ProductSite;
  tabs: PageTab[];
  /** Every retailer with a list, and its logo. */
  retailers: { site: ProductSite; logo: string | null }[];
  products: CatalogProduct[];
  /** Only for whoever posts here. */
  retired: CatalogProduct[];
  profiles: PickProfile[];
  initialChoices: Record<string, Choice>;
  canPost: boolean;
  /** Who each product runs for, for whoever posts here. */
  counts: Record<string, { members: number; profiles: number }> | null;
  /** The counts cover the viewer's own members alone: a runner's. */
  ownCounts: boolean;
  /** Sign-ups on file for each, whatever their profiles. Not kept for Target. */
  picks: Record<string, number> | null;
  /** The sets as arranged, by name. */
  setOrder: string[];
  setDetails: Record<string, SetDetails>;
  lines: ProductLine[];
  /** Why nothing here can run for this member, if nothing can. */
  notice: ReactNode;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  const { picks: choices, saving, errors, put, save } = usePicks(initialChoices);
  const [folded, setFolded] = useFolded(site);
  const [retiredOpen, setRetiredOpen] = useState(false);
  const [query, setQuery] = useQuery();

  const isTarget = site === "target";
  const terms = useMemo(() => searchTerms(query), [query]);
  const groups = useMemo(() => {
    const byLine = groupByLine(
      groupBySet(products, setOrder),
      lines,
      (name) => setDetails[name]?.lineId ?? null,
    );
    // Products in no set, which only Topps has, come after every set.
    return byLine
      .flatMap(({ line, sets }) => sets.map((set) => ({ ...set, line })))
      .sort((a, b) => Number(a.setName === "") - Number(b.setName === ""));
  }, [products, setOrder, lines, setDetails]);
  const lineNames = new Map(groups.map((g) => [g.setName, g.line?.name ?? ""]));
  const lineOf = new Map(groups.map((g) => [g.setName, g.line]));
  const lineName = (set: string) => lineNames.get(set) ?? "";
  const shown = searchGroups(groups, terms, lineName);
  const [found] = searchGroups([{ setName: "", products: retired }], terms, lineName);
  const searching = terms.length > 0;

  const listed = profiles.filter((p) => p.active);
  const sets = [...new Set([...products, ...retired].map((p) => p.setName).filter(Boolean))].sort();

  const switchAll = (ids: string[], on: boolean) =>
    save(ids, on ? SWITCHED_ON : null, () =>
      saveProductChoice({ productIds: ids, mode: on ? "all" : "off" }),
    );

  const columns = [
    "2.5rem 2.75rem minmax(14rem,3.2fr) repeat(2,minmax(4rem,.7fr))",
    isTarget && "minmax(4rem,.7fr)",
    "minmax(7rem,1fr)",
    isTarget && "minmax(7rem,.8fr)",
    counts && "minmax(5.5rem,.6fr)",
    "1rem",
  ]
    .filter(Boolean)
    .join(" ");
  const row = (product: CatalogProduct) => (
    <ProductRow
      key={product.id}
      product={product}
      columns={columns}
      isTarget={isTarget}
      choice={choices[product.id]}
      listed={listed}
      count={counts && (counts[product.id] ?? { members: 0, profiles: 0 })}
      open={panel !== null && "id" in panel && panel.id === product.id}
      saving={saving.has(product.id)}
      error={errors[product.id]}
      onSwitch={() => switchAll([product.id], !choices[product.id])}
      onOpen={() => setPanel({ kind: "product", id: product.id })}
    />
  );

  const add = canPost && (
    <button
      type="button"
      onClick={() => setPanel({ kind: "add" })}
      className={`${BUTTON_PRIMARY} min-h-11 sm:min-h-10`}
    >
      {isTarget ? "Add products" : "Add product"}
    </button>
  );
  const opened =
    panel && "id" in panel ? [...products, ...retired].find((p) => p.id === panel.id) : undefined;

  return (
    <>
      <PageTabs title="Products" tabs={tabs} action={add} />

      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <nav aria-label="Retailer" className="flex gap-2">
          {retailers.map((retailer) => (
            <Link
              key={retailer.site}
              href={
                retailer.site === "target" ? TARGET_PRODUCTS_PATH : SKU_LISTS[retailer.site].path
              }
              aria-current={retailer.site === site ? "page" : undefined}
              className={`${TILE} ${retailer.site === site ? TILE_ON : TILE_OFF}`}
            >
              <SiteLogo site={retailer.site} logo={retailer.logo} height={TILE_LOGO} />
            </Link>
          ))}
        </nav>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {add && <div className="sm:hidden">{add}</div>}
          {canPost && isTarget && (
            <>
              <button type="button" onClick={() => setPanel({ kind: "lines" })} className={tool}>
                Product lines
              </button>
              {groups.length > 1 && (
                <button type="button" onClick={() => setPanel({ kind: "order" })} className={tool}>
                  Arrange sets
                </button>
              )}
            </>
          )}
          {(products.length >= SEARCHABLE || searching) && (
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder="Search"
              aria-label="Search products"
              className={`${FIELD} min-h-11 w-full sm:min-h-0 sm:w-72`}
            />
          )}
        </div>
      </div>

      {products.length > 0 && notice}

      {products.length === 0 ? (
        <div className="py-20 text-center">
          <p className="text-xl font-bold tracking-tight text-white">No products yet</p>
          {/* Only what's switched on is run, but only once something is listed. */}
          {!isTarget && listed.length > 0 && (
            <p className="mt-2 text-sm text-[var(--color-muted)]">
              Your {siteStyle(site).label} profiles run as usual until some are added.
            </p>
          )}
        </div>
      ) : shown.length === 0 && !found ? (
        <p role="status" className="py-14 text-center text-sm text-[var(--color-muted)]">
          Nothing matches “{query.trim()}”
        </p>
      ) : (
        <div
          aria-hidden
          style={{ gridTemplateColumns: columns }}
          className="mt-2 hidden h-12 items-center gap-x-4 text-xs font-semibold text-[var(--color-muted)] lg:grid"
        >
          <span className="col-start-3">Product</span>
          <span className="text-right">Price</span>
          <span className="text-right" title="Per unit">
            PAS fee
          </span>
          {isTarget && (
            <span className="text-right" title="Per checkout">
              Limit
            </span>
          )}
          <span className="pl-3">Runs on</span>
          {isTarget && <span title="How many each checkout buys">Qty</span>}
          {counts && <span className="text-right">{ownCounts ? "Your members" : "Members"}</span>}
        </div>
      )}

      <div className="mt-5 space-y-8 lg:mt-1">
        {shown.map(({ setName, products: inSet }) => {
          const ids = inSet.map((p) => p.id);
          const on = ids.filter((id) => choices[id]);
          const off = ids.filter((id) => !choices[id]);
          const busy = ids.some((id) => saving.has(id));
          const line = lineOf.get(setName) ?? null;
          const logo = setDetails[setName]?.logoUrl ?? line?.logoUrl ?? null;
          // A search opens every set it finds something in: a match folded away is no match.
          const isFolded = !searching && folded.has(setName);
          return (
            <Section
              key={setName}
              // Nothing to call the only group there is.
              title={setName || (groups.length > 1 ? "Other products" : null)}
              lead={
                logo ? (
                  <span title={line?.name}>
                    <SetLogo src={logo} />
                  </span>
                ) : (
                  canPost &&
                  line && (
                    <span className="text-sm font-normal tracking-normal text-[var(--color-muted)]">
                      {line.name}
                    </span>
                  )
                )
              }
              folded={isFolded}
              // Only what's still listed is remembered: a deleted set's fold needn't outlive it.
              onFold={() =>
                setFolded(
                  groups
                    .map((g) => g.setName)
                    .filter((name) => folded.has(name) !== (name === setName)),
                )
              }
              canFold={!searching}
              actions={
                <>
                  {canPost && isTarget && (
                    <button
                      type="button"
                      onClick={() => setPanel({ kind: "set", name: setName })}
                      className={quiet}
                    >
                      Edit set
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || off.length === 0}
                    onClick={() => switchAll(off, true)}
                    className={quiet}
                  >
                    All on
                  </button>
                  <button
                    type="button"
                    disabled={busy || on.length === 0}
                    onClick={() => switchAll(on, false)}
                    className={quiet}
                  >
                    All off
                  </button>
                </>
              }
            >
              {inSet.map(row)}
            </Section>
          );
        })}
        {found && found.products.length > 0 && (
          <Section
            title="Retired"
            folded={!searching && !retiredOpen}
            onFold={() => setRetiredOpen(!retiredOpen)}
            canFold={!searching}
          >
            {found.products.map(row)}
          </Section>
        )}
      </div>

      {panel?.kind === "add" && (
        <SidePanel title={isTarget ? "Add products" : "Add product"} onClose={close}>
          {isTarget ? (
            <SetForm {...{ products, retired, sets, setDetails, lines }} onDone={close} />
          ) : (
            <SkuForm site={site} product={null} sets={sets} onDone={close} />
          )}
        </SidePanel>
      )}
      {panel?.kind === "set" && (
        <SidePanel title="Edit set" onClose={close}>
          <SetForm
            setName={panel.name}
            {...{ products, retired, sets, setDetails, lines }}
            onDone={close}
          />
        </SidePanel>
      )}
      {panel?.kind === "lines" && (
        <SidePanel title="Product lines" onClose={close}>
          <LineForm lines={lines} onDone={close} />
        </SidePanel>
      )}
      {panel?.kind === "order" && (
        <SidePanel title="Arrange sets" onClose={close}>
          <SetArranger lines={setsByLine(groups)} onDone={close} />
        </SidePanel>
      )}
      {opened && panel?.kind === "product" && (
        <ProductPanel
          key={opened.id}
          site={site}
          product={opened}
          profiles={profiles}
          choice={choices[opened.id]}
          canPost={canPost}
          onEdit={() => setPanel({ kind: "edit", id: opened.id })}
          onSaved={(choice) => put([opened.id], () => choice)}
          onClose={close}
        />
      )}
      {opened && panel?.kind === "edit" && (
        <SidePanel title="Edit product" onClose={close}>
          {isTarget ? (
            <ProductForm product={opened} sets={sets} onDone={close} />
          ) : (
            <SkuForm
              site={site}
              product={opened}
              sets={sets}
              picks={picks?.[opened.id] ?? 0}
              onDone={close}
            />
          )}
        </SidePanel>
      )}
    </>
  );
}

/** What's being searched for, kept in the address (`?q=`) once the typing stops. */
function useQuery(): [string, (query: string) => void] {
  const asked = useSearchParams().get("q") ?? "";
  const [query, setQuery] = useState(asked);
  useEffect(() => {
    // Not on every key: Safari refuses a page that changes its address too often.
    const timer = setTimeout(() => {
      const url = new URL(window.location.href);
      if ((url.searchParams.get("q") ?? "") === query) return;
      if (query) url.searchParams.set("q", query);
      else url.searchParams.delete("q");
      window.history.replaceState(null, "", url);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  return [query, setQuery];
}

/** The sets under their lines, to arrange: one untitled list while no set is in a line. */
function setsByLine(groups: { setName: string; line: ProductLine | null }[]) {
  const lined = groups.some((g) => g.line !== null);
  const lists: { title: string | null; sets: string[] }[] = [];
  for (const { setName, line } of groups) {
    const title = lined ? (line?.name ?? "No product line") : null;
    const list = lists.find((l) => l.title === title);
    if (list) list.sets.push(setName);
    else lists.push({ title, sets: [setName] });
  }
  return lists;
}

/** A set's heading and its rows. The heading folds them away. */
function Section({
  title,
  lead,
  folded,
  canFold,
  onFold,
  actions,
  children,
}: {
  /** Null for no heading. */
  title: string | null;
  lead?: ReactNode;
  folded: boolean;
  canFold: boolean;
  onFold: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
        {title && (
          <h2 className="min-w-0 text-lg font-bold tracking-tight text-white">
            <button
              type="button"
              onClick={onFold}
              disabled={!canFold}
              aria-expanded={!folded}
              className="flex min-h-11 items-center gap-2.5 text-left"
            >
              <Chevron className={`text-[var(--color-muted)] ${folded ? "" : "rotate-90"}`} />
              {lead}
              <span className="min-w-0 leading-6 [overflow-wrap:anywhere]">{title}</span>
            </button>
          </h2>
        )}
        {actions && <div className="ml-auto flex gap-4">{actions}</div>}
      </div>
      {!folded && <ul>{children}</ul>}
    </section>
  );
}

function ProductRow({
  product,
  columns,
  isTarget,
  choice,
  listed,
  count,
  open,
  saving,
  error,
  onSwitch,
  onOpen,
}: {
  product: CatalogProduct;
  /** From `lg`, shared with the headings so they line up. */
  columns: string;
  isTarget: boolean;
  choice: Choice | undefined;
  /** The member's switched-on profiles. */
  listed: PickProfile[];
  count: { members: number; profiles: number } | null;
  open: boolean;
  saving: boolean;
  error: string | undefined;
  onSwitch: () => void;
  onOpen: () => void;
}) {
  const { active, maxQty } = product;
  const draft = draftOf(
    choice,
    listed.map((p) => p.id),
    maxQty,
  );
  const runs = active && choice ? runsOn(draft.picked.length, listed) : null;
  const running = runs !== null && draft.picked.length > 0;
  const over =
    isTarget && running && draft.picked.some((id) => overLimit(qtyIn(draft, id), maxQty));
  const qty = isTarget && running ? (sharedQty(draft) ?? "Mixed") : null;
  const price = product.priceCents === null ? null : money(product.priceCents);
  const pasFee = product.pasFeeCents === null ? null : money(product.pasFeeCents);
  const muted = active ? "" : "text-[var(--color-muted)]";
  const noneRun = runs !== null && !running && listed.length > 0;

  return (
    <li>
      <div
        style={{ gridTemplateColumns: columns }}
        className={`${LIST_ROW} min-h-[4.5rem] py-2 lg:grid lg:min-h-15 lg:gap-x-4 lg:py-1 ${open ? LIST_ROW_ON : LIST_ROW_OFF}`}
      >
        {/* Over the row's own button, which covers the rest of it. */}
        <span className={`relative z-10 -mx-1 lg:mx-0 lg:block ${active ? "" : "hidden"}`}>
          {active && (
            <Switch
              on={Boolean(choice)}
              disabled={saving}
              label={`Run ${product.name}`}
              onChange={onSwitch}
            />
          )}
        </span>
        <ProductImage src={product.imageUrl} />
        <span className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onOpen}
            title={product.name}
            className={`block max-w-full text-left font-semibold [overflow-wrap:anywhere] after:absolute after:inset-0 lg:line-clamp-2 ${muted || "text-white"}`}
          >
            {product.name}
          </button>
          <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-[var(--color-muted)] lg:hidden">
            {price && <span>{price}</span>}
            {pasFee && <span>PAS fee {pasFee}</span>}
          </span>
        </span>
        <span className={`hidden text-right tabular-nums lg:block ${muted}`}>{price}</span>
        <span className={`hidden text-right tabular-nums lg:block ${muted}`}>{pasFee}</span>
        {isTarget && (
          <span className={`hidden text-right tabular-nums lg:block ${muted}`}>{maxQty}</span>
        )}
        <span
          className={`hidden truncate pl-3 lg:block ${noneRun ? "text-[var(--color-warn)]" : ""}`}
        >
          {runs}
        </span>
        {isTarget && (
          <span className={`hidden lg:block ${over ? "text-[var(--color-warn)]" : ""}`}>
            {qty}
            {over && ", over limit"}
          </span>
        )}
        {count && (
          <span
            title={`${count.profiles.toLocaleString("en-US")} profile${count.profiles === 1 ? "" : "s"}`}
            className={`relative hidden text-right tabular-nums lg:block ${muted}`}
            onClick={onOpen}
          >
            {active ? count.members.toLocaleString("en-US") : null}
          </span>
        )}
        {runs && (
          <span
            className={`max-w-24 shrink-0 text-right text-xs lg:hidden ${over || noneRun ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
          >
            <span className="block truncate">{runs}</span>
            {qty !== null && <span className="block">Qty {qty}</span>}
          </span>
        )}
        <Chevron className="text-[var(--color-muted)]" />
      </div>
      {error && (
        <p role="alert" className="py-2 text-sm text-[var(--color-warn)]">
          {error}
        </p>
      )}
    </li>
  );
}
