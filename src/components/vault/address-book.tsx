"use client";

import { useState, type ReactNode } from "react";
import {
  addressLine,
  addressTitle,
  cardTitle,
  type AddressBook as Book,
} from "@/lib/vault/address-book";
import { saveProfileToAddressBook } from "@/lib/vault/address-book-actions";
import { siteStyle } from "@/lib/sites";
import { SelectField } from "@/components/ui/field";
import { OpenRow } from "@/components/ui/open-row";
import { PageTabs, type PageTab } from "@/components/ui/page-tabs";
import { PanelForm, SidePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM, LIST, SECTION_TITLE } from "@/components/ui/styles";
import { AddressForm, CardForm } from "@/components/vault/address-book-forms";

/**
 * The member's addresses and cards, kept once, to fill a profile on any retailer from.
 *
 * A convenience and nothing else: editing an entry changes none of their profiles, and none of it
 * ever reaches a bot. "Copy from a profile" is the fast way in for a member who has some already:
 * its address and card go into the book on the server, with nothing retyped.
 */

type Panel = { kind: "address" | "card"; id?: string } | { kind: "copy" };

/** One of the member's profiles, as the copy picker lists it. */
export type CopyableProfile = { id: string; name: string; siteKey: string };

const button = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`;

export function AddressBook({
  tabs,
  book,
  profiles,
}: {
  tabs: PageTab[];
  book: Book;
  /** Their profiles on every retailer. */
  profiles: CopyableProfile[];
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  // What the last copy did, said where it was asked for.
  const [copied, setCopied] = useState<string | null>(null);
  const close = () => setPanel(null);

  const address = panel?.kind === "address" && book.addresses.find((a) => a.id === panel.id);
  const card = panel?.kind === "card" && book.cards.find((c) => c.id === panel.id);
  // One removed in another tab has nothing to edit.
  const gone = panel && "id" in panel && panel.id && !address && !card;

  return (
    <>
      <PageTabs title="Profiles" tabs={tabs} />

      <div className="mt-7 grid gap-x-16 gap-y-10 lg:grid-cols-2">
        <Entries
          title="Addresses"
          empty="No saved addresses"
          add={
            <button type="button" onClick={() => setPanel({ kind: "address" })} className={button}>
              Add address
            </button>
          }
          rows={book.addresses.map((entry) => (
            <OpenRow
              key={entry.id}
              title={addressTitle(entry)}
              detail={addressLine(entry)}
              onOpen={() => setPanel({ kind: "address", id: entry.id })}
            />
          ))}
        />
        <Entries
          title="Cards"
          empty="No saved cards"
          add={
            <button type="button" onClick={() => setPanel({ kind: "card" })} className={button}>
              Add card
            </button>
          }
          rows={book.cards.map((entry) => (
            <OpenRow
              key={entry.id}
              title={cardTitle(entry)}
              detail={
                <span className={entry.cardExpired ? "text-[var(--color-warn)]" : undefined}>
                  {entry.cardExpired ? "Expired" : "Expires"} {entry.cardExpMonth}/
                  {entry.cardExpYear.slice(-2)}
                </span>
              }
              onOpen={() => setPanel({ kind: "card", id: entry.id })}
            />
          ))}
        />
      </div>

      {profiles.length > 0 && (
        <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button
            type="button"
            onClick={() => {
              setCopied(null);
              setPanel({ kind: "copy" });
            }}
            className={button}
          >
            Copy from a profile
          </button>
          {copied && (
            <p role="status" className="text-sm">
              {copied}
            </p>
          )}
        </div>
      )}

      {panel?.kind === "address" && !gone && (
        <SidePanel title={address ? addressTitle(address) : "Add address"} onClose={close}>
          <AddressForm
            entry={address || undefined}
            title={address ? addressTitle(address) : undefined}
            onDone={close}
          />
        </SidePanel>
      )}
      {panel?.kind === "card" && !gone && (
        <SidePanel title={card ? cardTitle(card) : "Add card"} onClose={close}>
          <CardForm
            card={card || undefined}
            title={card ? cardTitle(card) : undefined}
            onDone={close}
          />
        </SidePanel>
      )}
      {panel?.kind === "copy" && (
        <SidePanel title="Copy from a profile" onClose={close}>
          <CopyForm
            profiles={profiles}
            onCopied={(message) => {
              setCopied(message);
              close();
            }}
            onCancel={close}
          />
        </SidePanel>
      )}
    </>
  );
}

function Entries({
  title,
  empty,
  add,
  rows,
}: {
  title: string;
  empty: string;
  add: ReactNode;
  rows: ReactNode[];
}) {
  return (
    <section className="min-w-0">
      <div className="flex items-center justify-between gap-4">
        <h2 className={SECTION_TITLE}>{title}</h2>
        {add}
      </div>
      {rows.length > 0 ? (
        <ul className={LIST}>{rows}</ul>
      ) : (
        <p className="py-3 text-sm text-[var(--color-muted)]">{empty}</p>
      )}
    </section>
  );
}

function CopyForm({
  profiles,
  onCopied,
  onCancel,
}: {
  profiles: CopyableProfile[];
  onCopied: (message: string) => void;
  onCancel: () => void;
}) {
  const bySite = new Map<string, CopyableProfile[]>();
  for (const profile of profiles) {
    bySite.set(profile.siteKey, [...(bySite.get(profile.siteKey) ?? []), profile]);
  }

  return (
    <PanelForm
      action={saveProfileToAddressBook}
      onDone={(result) => onCopied(result.message)}
      submit="Copy address and card"
      submitting="Copying…"
      onCancel={onCancel}
    >
      <SelectField label="Profile" name="profileId" required defaultValue="">
        <option value="" disabled>
          Choose a profile
        </option>
        {[...bySite].map(([siteKey, list]) => (
          <optgroup key={siteKey} label={siteStyle(siteKey).label}>
            {list.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
              </option>
            ))}
          </optgroup>
        ))}
      </SelectField>
    </PanelForm>
  );
}
