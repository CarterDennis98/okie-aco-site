"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Field } from "@/components/ui/field";
import { OpenRow } from "@/components/ui/open-row";
import { PanelBody, PanelForm, SidePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE_SM } from "@/components/ui/styles";
import { AppPasswordHelp } from "@/components/vault/app-password-help";
import {
  checkMyMailbox,
  removeSellerMailbox,
  saveSellerMailbox,
  type MailboxResult,
} from "@/lib/marketplace/mailbox-actions";

export type MailboxSummary = {
  id: string;
  email: string;
  /** The seller's own IMAP server, when the inbox isn't with one of the providers. */
  ownServer: string | null;
  lastError: string | null;
};

const OFFLINE = { ok: false as const, error: "That didn't go through. Check your connection." };
const tool = `${BUTTON_OUTLINE_SM} min-h-11 sm:min-h-9`;

/**
 * The seller's inboxes: where Fetch orders finds new wins, and what the claims' orders are
 * followed by. Connect one with an app password (or, on their own mail server, its IMAP server
 * and password), one per mail login; change one's password; disconnect one; read them all now.
 */
export function InboxesPanel({
  mailboxes,
  max,
  lastRead,
  onClose,
}: {
  mailboxes: MailboxSummary[];
  /** How many can be connected. */
  max: number;
  /** "Last read 2 hours ago", worded on the server. */
  lastRead: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<"list" | "add" | MailboxSummary>(
    mailboxes.length === 0 ? "add" : "list",
  );
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [reading, start] = useTransition();

  const back = () => (mailboxes.length === 0 ? onClose() : setOpen("list"));
  const saved = (text: string) => {
    setMessage({ ok: true, text });
    setOpen("list");
    router.refresh();
  };

  if (open !== "list") {
    const mailbox = open === "add" ? null : open;
    return (
      <SidePanel title={mailbox ? mailbox.email : "Connect an inbox"} onClose={onClose}>
        <MailboxForm key={mailbox?.id ?? "new"} mailbox={mailbox} onSaved={saved} onCancel={back} />
      </SidePanel>
    );
  }

  return (
    <SidePanel title="Inboxes" onClose={onClose}>
      <PanelBody>
        {/* Rows as wide as the panel, their text in line with the rest of it. */}
        <ul className="-mx-5 sm:-mx-4">
          {mailboxes.map((mailbox) => (
            <OpenRow
              key={mailbox.id}
              title={mailbox.email}
              detail={
                mailbox.lastError && (
                  <span className="text-[var(--color-warn)]">
                    Can’t be read, enter a new password
                  </span>
                )
              }
              onOpen={() => {
                setMessage(null);
                setOpen(mailbox);
              }}
            />
          ))}
        </ul>
        <div className="mt-4 flex flex-wrap gap-2">
          {mailboxes.length < max && (
            <button type="button" onClick={() => setOpen("add")} className={tool}>
              Connect an inbox
            </button>
          )}
          <button
            type="button"
            disabled={reading}
            data-tip={`Checks the orders you’ve placed for buyers.${lastRead ? ` ${lastRead}.` : ""}`}
            onClick={() => {
              setMessage(null);
              start(async () => {
                const result = await checkMyMailbox().catch(() => OFFLINE);
                setMessage({ ok: result.ok, text: result.ok ? result.message : result.error });
                if (result.ok) router.refresh();
              });
            }}
            className={tool}
          >
            {reading ? "Reading…" : "Update tracking"}
          </button>
        </div>
        {message && (
          <p
            role={message.ok ? "status" : "alert"}
            className={`mt-4 text-sm break-words ${message.ok ? "" : "text-[var(--color-warn)]"}`}
          >
            {message.text}
          </p>
        )}
      </PanelBody>
    </SidePanel>
  );
}

/** Connecting an inbox, or a new password for one: its address stays, since another is another inbox. */
function MailboxForm({
  mailbox,
  onSaved,
  onCancel,
}: {
  mailbox: MailboxSummary | null;
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const [email, setEmail] = useState(mailbox?.email ?? "");
  const [ownServer, setOwnServer] = useState(Boolean(mailbox?.ownServer));

  async function save(form: FormData): Promise<MailboxResult> {
    const result: MailboxResult = await saveSellerMailbox({
      email,
      appPassword: String(form.get("appPassword") ?? ""),
      imapHost: ownServer ? String(form.get("imapHost") ?? "") : "",
    }).catch(() => OFFLINE);
    if (!result.ok && result.needsServer) setOwnServer(true);
    return result;
  }

  return (
    <PanelForm
      action={save}
      onDone={(result) => onSaved(result.message)}
      submit={mailbox ? "Save password" : "Connect inbox"}
      submitting="Testing…"
      onCancel={onCancel}
      cancelLabel={mailbox ? "Back" : "Cancel"}
      remove={
        mailbox
          ? {
              label: "Disconnect",
              pending: "Disconnecting…",
              question: `Disconnect ${mailbox.email}? Its password is deleted.`,
              action: () => removeSellerMailbox({ id: mailbox.id }),
              onDone: () => onSaved(`Disconnected ${mailbox.email}.`),
            }
          : undefined
      }
    >
      {mailbox?.lastError && (
        <p className="mb-5 text-sm break-words text-[var(--color-warn)]">
          This inbox can’t be read: {mailbox.lastError}
        </p>
      )}
      <div className="flex flex-col gap-3">
        {!mailbox && (
          <Field
            label="Email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
            required
          />
        )}
        <Field
          name="appPassword"
          label={`${mailbox ? "New " : ""}${ownServer ? "password" : "app password"}`.replace(
            /^./,
            (first) => first.toUpperCase(),
          )}
          type="password"
          required
        />
        {ownServer ? (
          <Field
            name="imapHost"
            label="IMAP server"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="imap.example.com"
            defaultValue={mailbox?.ownServer ?? ""}
          />
        ) : (
          <>
            <AppPasswordHelp email={email} />
            <button
              type="button"
              onClick={() => setOwnServer(true)}
              className={`${tool} self-start`}
            >
              Use another mail server
            </button>
          </>
        )}
        {!mailbox && (
          <p className="mt-2 text-sm text-[var(--color-muted)]">
            Only Target, Pokémon Center and Premium Bandai emails are read, in the inbox and its
            spam folder, and they’re left unread.
          </p>
        )}
      </div>
    </PanelForm>
  );
}
