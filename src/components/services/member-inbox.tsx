import { PanelFacts } from "@/components/ui/facts";
import { LIST, LIST_LINE, LIST_PAD, SECTION_TITLE } from "@/components/ui/styles";
import { RevealAppPassword } from "@/components/vault/reveal-app-password";
import type { GenMailbox } from "@/db/queries/services";
import { revealGenMailboxPassword } from "@/lib/services/staff-actions";

/**
 * The inbox a request's verification codes arrive in, for whoever is working it. The page shows
 * it only to them (or a full admin) while the request is claimed or paid; the reveal checks the
 * same again and logs every read.
 *
 * It's the one the member picked. A request from before the form asked for one has none, and
 * gets every inbox they've saved.
 */
export function MemberInbox({
  requestId,
  memberName,
  picked,
  mailboxes,
}: {
  requestId: string;
  memberName: string;
  picked: string | null;
  mailboxes: GenMailbox[];
}) {
  const shown = picked ? mailboxes.filter((box) => box.email === picked) : mailboxes;
  const reveal = revealGenMailboxPassword.bind(null, requestId);
  return (
    <section className="mt-10">
      <h2 className={`${SECTION_TITLE} min-h-11`}>
        {memberName}’s {shown.length > 1 ? "inboxes" : "inbox"}
      </h2>
      {shown.length === 0 && (
        <p className="text-sm text-[var(--color-warn)]">
          {picked
            ? `${memberName} removed the app password for ${picked}. Ask them to add it again.`
            : `${memberName} hasn’t saved an app password. Ask them to add one.`}
        </p>
      )}
      {shown.length > 0 && (
        <ul className={LIST}>
          {shown.map((box) => (
            <li key={box.email} className={`py-4 ${LIST_PAD} ${LIST_LINE}`}>
              <PanelFacts
                facts={{
                  Email: <span className="break-all select-all">{box.email}</span>,
                  Server: box.imapHost
                    ? `${box.imapHost}, port ${box.imapPort}`
                    : `In the domain’s mail records, port ${box.imapPort}`,
                  "Also receives mail for":
                    box.aliases.length > 0 ? (
                      <span className="break-all">{box.aliases.join(", ")}</span>
                    ) : null,
                  "Last check": box.lastError ? (
                    <span className="text-[var(--color-warn)]">Failed</span>
                  ) : null,
                  "App password": (
                    // The button's own padding would drop it below the line it's on.
                    <div className="sm:-my-1">
                      <RevealAppPassword email={box.email} mailbox={box.email} action={reveal} />
                    </div>
                  ),
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
