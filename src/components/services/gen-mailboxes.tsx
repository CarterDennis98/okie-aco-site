import { Status } from "@/components/ui/status";
import { PANEL } from "@/components/ui/styles";
import { RevealAppPassword } from "@/components/vault/reveal-app-password";
import type { GenMailbox } from "@/db/queries/services";
import { relativeTime } from "@/lib/format";
import { revealGenMailboxPassword } from "@/lib/services/staff-actions";

/**
 * The requester's IMAP settings, for whoever is working their request: the inboxes the new
 * accounts' verification codes land in. The page shows it only to the claimer (or a full admin)
 * while the request is claimed or paid; the reveal checks the same again and logs every read.
 */
export function GenMailboxes({
  requestId,
  memberName,
  mailboxes,
}: {
  requestId: string;
  memberName: string;
  mailboxes: GenMailbox[];
}) {
  if (mailboxes.length === 0) {
    return (
      <p className={`${PANEL} px-5 py-4 text-sm text-[var(--color-fg)]`}>
        {memberName} has no IMAP mailboxes saved. Ask them to add one under Profiles → Email app passwords, so
        the codes for these accounts can be read.
      </p>
    );
  }
  const reveal = revealGenMailboxPassword.bind(null, requestId);
  return (
    <div className={`${PANEL} divide-y divide-[var(--color-edge)]`}>
      {mailboxes.map((box) => (
        <div key={box.email} className="space-y-1.5 px-5 py-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="font-medium break-all text-white">{box.email}</span>
            {box.lastError ? (
              <Status tone="warn">Last check failed</Status>
            ) : box.verifiedAt ? (
              <Status tone="good">Worked {relativeTime(box.verifiedAt)}</Status>
            ) : (
              <Status tone="neutral">Not checked yet</Status>
            )}
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
            <dt className="text-[var(--color-muted)]">Server</dt>
            <dd className="font-mono break-all text-[var(--color-fg)]">
              {box.imapHost ? `${box.imapHost}:${box.imapPort}` : `From the domain's mail records, port ${box.imapPort}`}
            </dd>
            <dt className="text-[var(--color-muted)]">Username</dt>
            <dd className="font-mono break-all text-[var(--color-fg)]">{box.email}</dd>
            {box.aliases.length > 0 && (
              <>
                <dt className="text-[var(--color-muted)]">Also gets</dt>
                <dd className="break-all text-[var(--color-fg)]">{box.aliases.join(", ")}</dd>
              </>
            )}
            <dt className="self-center text-[var(--color-muted)]">App password</dt>
            <dd>
              <RevealAppPassword email={box.email} mailbox={box.email} action={reveal} compact />
            </dd>
          </dl>
        </div>
      ))}
    </div>
  );
}
