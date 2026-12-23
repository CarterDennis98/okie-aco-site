import { notFound } from "next/navigation";
import { MemberHeader } from "@/components/member-header";
import { SiteFooter } from "@/components/site-shell";
import type { PageTab } from "@/components/ui/page-tabs";
import { MEMBER_PAGE } from "@/components/ui/styles";
import {
  AppPasswordsView,
  MemberAppPasswords,
  type Box,
} from "@/components/vault/admin-app-passwords";
import {
  getMailboxesForAdmin,
  getMemberIdentity,
  type AdminMailbox,
  type AdminMailboxes,
} from "@/db/queries/admin-vault";
import { requireAdmin } from "@/lib/auth/guard";
import { relativeTime } from "@/lib/format";
import { resolveSiteLogo } from "@/lib/site-logo";
import { searchTerms } from "@/lib/vault/profile-search";

/**
 * Every app password on file, what each one covers, and the addresses that need one.
 *
 * ITS OWN PAGE, not a panel under a retailer. A mailbox belongs to a PERSON: one Gmail
 * routinely reads the verification codes for the same member's Target, Walmart and
 * Pokémon Center accounts, so scoping app passwords by retailer answered a question
 * nobody asked and split the export into overlapping per-site files.
 *
 * `requireAdmin()` is called here, in the page, not in a layout: a layout doesn't
 * re-render on client navigation and doesn't wrap Server Actions. It 404s rather than
 * 403s, so a non-admin can't tell this route exists.
 *
 * NOTHING HERE DECRYPTS ON RENDER. Passwords arrive only through the reveal controls,
 * which write a `vault_reveals` row per read, or through the audited export.
 */
export const dynamic = "force-dynamic";

export const metadata = { robots: { index: false, follow: false } };

const PATH = "/admin/imap";
const FILE = "/api/admin/vault/export?format=imap";

export default async function AdminAppPasswordsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; q?: string; member?: string }>;
}) {
  const viewer = await requireAdmin();
  const params = await searchParams;
  const memberId = params.member?.trim();
  return (
    <>
      <MemberHeader viewer={viewer} />
      <main className={MEMBER_PAGE}>
        {memberId ? (
          <OneMember id={memberId} />
        ) : (
          <Everyone search={params.q} onMissing={params.tab === "missing"} />
        )}
      </main>
      <SiteFooter />
    </>
  );
}

async function Everyone({
  search,
  onMissing: asked,
}: {
  search: string | undefined;
  onMissing: boolean;
}) {
  const terms = searchTerms(search);
  const view = await getMailboxesForAdmin({ terms });
  // The tab goes once nothing is.
  const onMissing = asked && view.missingCount > 0;
  const tabs: PageTab[] = [
    { href: PATH, label: "App passwords", current: !onMissing, waiting: view.failingCount },
  ];
  if (view.missingCount > 0) {
    tabs.push({
      href: `${PATH}?tab=missing`,
      label: "Missing",
      current: onMissing,
      waiting: view.missingCount,
    });
  }
  return (
    <AppPasswordsView
      tabs={tabs}
      boxes={view.mailboxes.map(toBox)}
      missing={onMissing ? view.missing : null}
      searched={terms.length > 0}
      logos={logosFor(view)}
      download={FILE}
    />
  );
}

async function OneMember({ id }: { id: string }) {
  const [view, member] = await Promise.all([
    getMailboxesForAdmin({ discordUserId: id }),
    getMemberIdentity(id),
  ]);
  // An id that isn't a member at all is a typed URL, not a state to render. A member with
  // no app passwords IS worth rendering: that's the answer somebody came here for.
  if (!member) notFound();

  const { displayName: name, username } = member;
  return (
    <MemberAppPasswords
      key={id}
      member={{
        id,
        name,
        username: username.toLowerCase() === name.toLowerCase() ? null : username,
      }}
      boxes={view.mailboxes.map(toBox)}
      missing={view.missing.flatMap((row) => row.addresses)}
      logos={logosFor(view)}
      download={`${FILE}&member=${encodeURIComponent(id)}`}
    />
  );
}

/** Times as words, said here so the browser can't disagree about them. */
function toBox(mailbox: AdminMailbox): Box {
  const { id, email, memberId, member, imapHost, imapPort, lastError, covers } = mailbox;
  return {
    id,
    email,
    memberId,
    member,
    server: imapHost && `${imapHost}:${imapPort ?? 993}`,
    error: lastError,
    checked: mailbox.lastCheckedAt && relativeTime(mailbox.lastCheckedAt),
    changed: mailbox.pendingSince && relativeTime(mailbox.pendingSince),
    covers,
  };
}

function logosFor({ mailboxes, missing }: AdminMailboxes): Record<string, string | null> {
  const addresses = [
    ...mailboxes.flatMap((mailbox) => mailbox.covers),
    ...missing.flatMap((row) => row.addresses),
  ];
  const sites = new Set(addresses.flatMap((address) => address.siteKeys));
  return Object.fromEntries([...sites].map((site) => [site, resolveSiteLogo(site)]));
}
