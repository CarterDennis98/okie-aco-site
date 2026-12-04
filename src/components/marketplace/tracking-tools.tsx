"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Status } from "@/components/ui/status";
import { BUTTON_OUTLINE_SM, BUTTON_PRIMARY, BUTTON_QUIET, FIELD, LABEL, PANEL } from "@/components/ui/styles";
import {
  checkMyMailbox,
  refreshClaimTracking,
  removeSellerMailbox,
  saveSellerMailbox,
  type MailboxResult,
} from "@/lib/marketplace/mailbox-actions";

type Message = { tone: "ok" | "error"; text: string } | null;

export type MailboxSummary = {
  email: string;
  providerLabel: string | null;
  /** The seller's own IMAP server, when the mailbox isn't on one of the providers. */
  ownServer: string | null;
  /** Worded on the server, so it reads the same before and after hydration. */
  checkedLabel: string | null;
  lastError: string | null;
};

/** The providers a seller can connect, and where each makes an app password. */
export type ProviderHelp = { label: string; setupUrl: string };

/**
 * The seller's order-tracking inbox, on the Selling tab: connect it with an app password (or,
 * on their own mail server, its IMAP server and password), read it now, or disconnect it.
 */
export function SellerMailbox({ mailbox, providers }: { mailbox: MailboxSummary | null; providers: ProviderHelp[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(!mailbox);
  const [email, setEmail] = useState(mailbox?.email ?? "");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(mailbox?.ownServer ?? "");
  const [showServer, setShowServer] = useState(Boolean(mailbox?.ownServer));
  const [message, setMessage] = useState<Message>(null);
  const [busy, start] = useTransition();

  function run(action: () => Promise<MailboxResult>, after?: () => void) {
    setMessage(null);
    start(async () => {
      const result = await action();
      setMessage(result.ok ? { tone: "ok", text: result.message } : { tone: "error", text: result.error });
      if (result.ok) {
        after?.();
        router.refresh();
      } else if (result.needsServer) {
        setShowServer(true);
      }
    });
  }

  const note = message && (
    <p role={message.tone === "error" ? "alert" : "status"} className={`text-xs ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}>
      {message.text}
    </p>
  );

  if (mailbox && !editing) {
    return (
      <div className={`${PANEL} space-y-2 px-5 py-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-[var(--color-muted)]">Order emails</p>
            <p className="mt-0.5 truncate text-sm text-[var(--color-fg)]">
              {mailbox.email}
              {mailbox.providerLabel ? ` · ${mailbox.providerLabel}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {mailbox.lastError ? <Status tone="warn">Not reading</Status> : <Status tone="good">Connected</Status>}
            <button type="button" disabled={busy} onClick={() => run(checkMyMailbox)} className={BUTTON_OUTLINE_SM}>
              {busy ? "Reading…" : "Check now"}
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(true)} className={BUTTON_QUIET}>
              Change
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(removeSellerMailbox, () => setEditing(true))}
              className={BUTTON_QUIET}
            >
              Disconnect
            </button>
          </div>
        </div>
        {mailbox.lastError ? (
          <p className="text-xs text-[var(--color-warn)]">
            The last read failed: {mailbox.lastError} Enter a new {mailbox.ownServer ? "password" : "app password"} with
            Change.
          </p>
        ) : (
          <p className="text-xs text-[var(--color-muted)]">
            {mailbox.checkedLabel ? `Last read ${mailbox.checkedLabel}. ` : ""}Read every hour while you have orders open, and
            whenever you press Check now or anyone presses Check for updates on a claim.
          </p>
        )}
        {note}
      </div>
    );
  }

  return (
    <div className={`${PANEL} px-5 py-5`}>
      <p className="text-sm font-semibold text-white">Order emails</p>
      <p className="mt-1 text-xs text-[var(--color-muted)]">
        Connect the inbox your winning accounts&rsquo; Target and Pokémon Center emails land in, and each claim follows its
        order by itself: ordered, shipped, delivered, with tracking. Only those two retailers&rsquo; emails since your oldest
        open claim are read — never anything else — and they&rsquo;re left unread. The order number, tracking, status, the
        date it&rsquo;s due, whether it&rsquo;s a preorder, and the subject line are all that&rsquo;s kept.
      </p>

      <form
        className="mt-4 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => saveSellerMailbox({ email, appPassword: password, imapHost: showServer ? server : "" }),
            () => {
              setPassword("");
              setEditing(false);
            },
          );
        }}
      >
        <div>
          <label htmlFor="mailbox-email" className={LABEL}>
            Email address
          </label>
          <input
            id="mailbox-email"
            type="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={FIELD}
            required
          />
        </div>
        <div>
          <label htmlFor="mailbox-password" className={LABEL}>
            {showServer ? "Password" : "App password"}
          </label>
          <input
            id="mailbox-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className={FIELD}
            required
          />
        </div>
        <p className="text-xs text-[var(--color-muted)] sm:col-span-2">
          An app password, not your normal one —{" "}
          {providers.map((p, i) => (
            <span key={p.label}>
              {i > 0 ? ", " : ""}
              <a href={p.setupUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-white">
                {p.label}
              </a>
            </span>
          ))}
          . It&rsquo;s tested before it&rsquo;s saved, kept encrypted, and never shown again.
          {!showServer && (
            <>
              {" "}
              <button
                type="button"
                onClick={() => setShowServer(true)}
                className="underline underline-offset-2 hover:text-white"
              >
                Mail somewhere else? Add your IMAP server.
              </button>
            </>
          )}
        </p>
        {showServer && (
          <div className="sm:col-span-2">
            <label htmlFor="mailbox-server" className={LABEL}>
              IMAP server
            </label>
            <input
              id="mailbox-server"
              type="text"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="imap.yourdomain.com"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              className={FIELD}
            />
            <p className="mt-1 text-xs text-[var(--color-muted)]">
              For an inbox on your own domain&rsquo;s mail host: its IMAP server (SSL/TLS, port 993) and the password your
              mail host gave that mailbox. Leave it empty for Gmail, Outlook, Yahoo, AOL and iCloud.
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button type="submit" disabled={busy} className={BUTTON_PRIMARY}>
            {busy ? "Testing…" : "Connect"}
          </button>
          {mailbox && (
            <button type="button" disabled={busy} onClick={() => setEditing(false)} className={BUTTON_QUIET}>
              Cancel
            </button>
          )}
          {note}
        </div>
      </form>
    </div>
  );
}

/** "Check for updates" on a claim: reads its seller's order emails now. */
export function RefreshTracking({ claimBatchId }: { claimBatchId: string }) {
  const router = useRouter();
  const [message, setMessage] = useState<Message>(null);
  const [busy, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setMessage(null);
          start(async () => {
            const result = await refreshClaimTracking({ claimBatchId });
            setMessage(result.ok ? { tone: "ok", text: result.message } : { tone: "error", text: result.error });
            if (result.ok) router.refresh();
          });
        }}
        className={BUTTON_OUTLINE_SM}
      >
        {busy ? "Reading…" : "Check for updates"}
      </button>
      {message && (
        <span role={message.tone === "error" ? "alert" : "status"} className={`text-xs ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}>
          {message.text}
        </span>
      )}
    </div>
  );
}
