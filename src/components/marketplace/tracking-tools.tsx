"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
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
  id: string;
  email: string;
  providerLabel: string | null;
  /** The seller's own IMAP server, when the mailbox isn't on one of the providers. */
  ownServer: string | null;
  lastError: string | null;
};

/** The providers a seller can connect, and where each makes an app password. */
export type ProviderHelp = { label: string; setupUrl: string };

/** Which form is open: a new inbox, or a new password for one that's connected. */
type Editing = { kind: "add" } | { kind: "change"; mailbox: MailboxSummary } | null;

/**
 * The seller's inboxes, on the Selling tab: connect one with an app password (or, on their own
 * mail server, its IMAP server and password) -- up to `max`, one per mail login -- change one's
 * password, disconnect one, and read them all now.
 *
 * Two buttons, for the two jobs the inboxes do, since "Check now" read as the first to sellers
 * when it did the second: Fetch orders (passed in -- it brings its own dialog) finds new wins to
 * list; Update tracking follows the claims' orders, which also happens every hour.
 */
export function SellerMailboxes({
  mailboxes,
  providers,
  max,
  checkedLabel,
  fetchOrders,
}: {
  mailboxes: MailboxSummary[];
  providers: ProviderHelp[];
  max: number;
  /** When the inboxes were last read for tracking, worded on the server so it reads the same before and after hydration. */
  checkedLabel: string | null;
  fetchOrders?: ReactNode;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Editing>(null);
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
      }
    });
  }

  const note = message && (
    <p
      role={message.tone === "error" ? "alert" : "status"}
      className={`text-xs ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
    >
      {message.text}
    </p>
  );

  if (mailboxes.length === 0) {
    return (
      <div className={`${PANEL} px-5 py-5`}>
        <p className="text-sm font-semibold text-white">Your inboxes</p>
        <p className="mt-1 text-xs text-[var(--color-muted)]">
          Connect the inboxes your winning accounts&rsquo; emails land in — up to {max}, one per mail login. Then Fetch
          orders finds your new raffle wins and invites in them, ready to list in a few clicks, and each claim follows its
          order by itself: ordered, shipped, delivered, with tracking. Only Target, Pokémon Center and Premium Bandai emails
          are read, in each inbox and its spam folder — never anything else — and they&rsquo;re left unread.
        </p>
        <MailboxForm providers={providers} onSaved={(text) => setMessage({ tone: "ok", text })} />
        {note && <div className="mt-2">{note}</div>}
      </div>
    );
  }

  return (
    <div className={`${PANEL} space-y-3 px-5 py-4`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* A real basis, so on a phone the buttons wrap below rather than squeeze this to a sliver. */}
        <div className="min-w-0 flex-[1_1_20rem]">
          <p className="text-sm font-semibold text-white">Your inboxes</p>
          <p className="mt-0.5 max-w-xl text-xs text-[var(--color-muted)]">
            <span className="text-[var(--color-fg)]">Fetch orders</span> finds new wins and invites in them for you to list.{" "}
            <span className="text-[var(--color-fg)]">Update tracking</span> follows your claims&rsquo; orders — it also runs
            every hour while you have orders open{checkedLabel ? `, last ${checkedLabel}` : ""}. Both look in each
            inbox&rsquo;s spam folder too.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {fetchOrders}
          <button type="button" disabled={busy} onClick={() => run(checkMyMailbox)} className={BUTTON_OUTLINE_SM}>
            {busy ? "Reading…" : "Update tracking"}
          </button>
        </div>
      </div>

      <ul className="divide-y divide-[var(--color-edge)] overflow-hidden rounded-panel border border-[var(--color-edge)]">
        {mailboxes.map((mailbox) => {
          const changing = editing?.kind === "change" && editing.mailbox.id === mailbox.id;
          return (
            <li key={mailbox.id} className="px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <p className="min-w-0 truncate text-sm text-[var(--color-fg)]">
                  {mailbox.email}
                  <span className="text-[var(--color-muted)]"> · {mailbox.providerLabel ?? mailbox.ownServer}</span>
                </p>
                <div className="flex flex-wrap items-center gap-x-1">
                  {mailbox.lastError ? (
                    <Status tone="warn" className="mr-2">
                      Not reading
                    </Status>
                  ) : (
                    <Status tone="good" className="mr-2">
                      Connected
                    </Status>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditing(changing ? null : { kind: "change", mailbox })}
                    aria-expanded={changing}
                    className={`${BUTTON_QUIET} min-h-11 px-2 sm:min-h-0 sm:py-1`}
                  >
                    Change
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => run(() => removeSellerMailbox({ id: mailbox.id }), () => setEditing(null))}
                    className={`${BUTTON_QUIET} min-h-11 px-2 sm:min-h-0 sm:py-1`}
                  >
                    Disconnect
                  </button>
                </div>
              </div>
              {mailbox.lastError && !changing && (
                <p className="mt-1 text-xs text-[var(--color-warn)]">
                  The last read failed: {mailbox.lastError.replace(/[\s.]+$/, "")}. Enter a new{" "}
                  {mailbox.ownServer ? "password" : "app password"} with Change.
                </p>
              )}
              {changing && (
                <MailboxForm
                  providers={providers}
                  mailbox={mailbox}
                  onSaved={(text) => {
                    setEditing(null);
                    setMessage({ tone: "ok", text });
                  }}
                  onCancel={() => setEditing(null)}
                />
              )}
            </li>
          );
        })}
      </ul>

      {editing?.kind === "add" ? (
        <div className="rounded-panel border border-[var(--color-edge)] px-3 py-3">
          <p className="text-sm text-white">Add an inbox</p>
          <MailboxForm
            providers={providers}
            onSaved={(text) => {
              setEditing(null);
              setMessage({ tone: "ok", text });
            }}
            onCancel={() => setEditing(null)}
          />
        </div>
      ) : (
        mailboxes.length < max && (
          <button type="button" disabled={busy} onClick={() => setEditing({ kind: "add" })} className={BUTTON_QUIET}>
            + Add another inbox
          </button>
        )
      )}
      {note}
    </div>
  );
}

/**
 * Connecting an inbox, or -- given `mailbox` -- a new password for it: the address stays, since
 * another address is another inbox.
 */
function MailboxForm({
  providers,
  mailbox,
  onSaved,
  onCancel,
}: {
  providers: ProviderHelp[];
  mailbox?: MailboxSummary;
  onSaved: (message: string) => void;
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [email, setEmail] = useState(mailbox?.email ?? "");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState(mailbox?.ownServer ?? "");
  const [showServer, setShowServer] = useState(Boolean(mailbox?.ownServer));
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const id = mailbox?.id ?? "new";

  return (
    <form
      className="mt-3 grid gap-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        start(async () => {
          const result = await saveSellerMailbox({ email, appPassword: password, imapHost: showServer ? server : "" }).catch(
            () => ({ ok: false as const, error: "That didn't save. Check your connection." }),
          );
          if (result.ok) {
            setPassword("");
            onSaved(result.message);
            router.refresh();
            return;
          }
          setError(result.error);
          if ("needsServer" in result && result.needsServer) setShowServer(true);
        });
      }}
    >
      <div>
        <label htmlFor={`mailbox-${id}-email`} className={LABEL}>
          Email address
        </label>
        <input
          id={`mailbox-${id}-email`}
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          readOnly={Boolean(mailbox)}
          className={`${FIELD} w-full ${mailbox ? "text-[var(--color-muted)]" : ""}`}
          required
        />
      </div>
      <div>
        <label htmlFor={`mailbox-${id}-password`} className={LABEL}>
          {showServer ? "Password" : "App password"}
        </label>
        <input
          id={`mailbox-${id}-password`}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={`${FIELD} w-full`}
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
            <button type="button" onClick={() => setShowServer(true)} className="underline underline-offset-2 hover:text-white">
              Mail somewhere else? Add your IMAP server.
            </button>
          </>
        )}
      </p>
      {showServer && (
        <div className="sm:col-span-2">
          <label htmlFor={`mailbox-${id}-server`} className={LABEL}>
            IMAP server
          </label>
          <input
            id={`mailbox-${id}-server`}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="imap.yourdomain.com"
            value={server}
            onChange={(e) => setServer(e.target.value)}
            className={`${FIELD} w-full`}
          />
          <p className="mt-1 text-xs text-[var(--color-muted)]">
            For an inbox on your own domain&rsquo;s mail host: its IMAP server (SSL/TLS, port 993) and the password your mail
            host gave that mailbox. Leave it empty for Gmail, Outlook, Yahoo, AOL and iCloud.
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button type="submit" disabled={busy} className={BUTTON_PRIMARY}>
          {busy ? "Testing…" : mailbox ? "Save password" : "Connect"}
        </button>
        {onCancel && (
          <button type="button" disabled={busy} onClick={onCancel} className={BUTTON_QUIET}>
            Cancel
          </button>
        )}
        {error && (
          <p role="alert" className="text-xs text-[var(--color-warn)]">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}

/**
 * "Check for updates" on a claim: reads its seller's order emails now. Takes the line saying
 * where the order's status comes from, and keeps the button on its right: the answer ("nothing
 * new") goes under that line, so pressing it doesn't push the button down onto a row of its own.
 */
export function RefreshTracking({ claimBatchId, children }: { claimBatchId: string; children: ReactNode }) {
  const router = useRouter();
  const [message, setMessage] = useState<Message>(null);
  const [busy, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      {/* A 14rem floor, so on a phone the line wraps above the button rather than to one word a row. */}
      <div className="min-w-56 flex-1">
        {children}
        {message && (
          <p
            role={message.tone === "error" ? "alert" : "status"}
            className={`mt-1 text-xs ${message.tone === "error" ? "text-[var(--color-warn)]" : "text-[var(--color-muted)]"}`}
          >
            {message.text}
          </p>
        )}
      </div>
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
        className={`${BUTTON_OUTLINE_SM} shrink-0`}
      >
        {busy ? "Reading…" : "Check for updates"}
      </button>
    </div>
  );
}
