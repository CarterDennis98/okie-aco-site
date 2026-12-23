"use client";

import { useState, type ReactNode } from "react";
import { SiteLogo } from "@/components/site-logo";
import { Chevron } from "@/components/ui/chevron";
import { SelectField } from "@/components/ui/field";
import { ShowMoreList } from "@/components/ui/show-more-list";
import { PanelBody, SidePanel } from "@/components/ui/side-panel";
import { BUTTON_OUTLINE, BUTTON_OUTLINE_SM, FIELD_SM } from "@/components/ui/styles";
import { rememberedPerSite } from "@/components/vault/remembered-choice";
import type { BillsElsewhere } from "@/db/queries/products";
import { plural } from "@/lib/format";
import { siteMembership, siteStoresPassword, siteStyle, siteUsesProfiles } from "@/lib/sites";
import {
  ACCOUNT_FORMAT_KEYS,
  accountFormatLabel,
  DEFAULT_ACCOUNT_FORMAT,
  isAccountFormat,
} from "@/lib/vault/account-format";
import {
  DEFAULT_MAILBOX_FORMAT,
  DEFAULT_PROFILE_FORMAT,
  isMailboxFormat,
  isProfileFormat,
  MAILBOX_FORMATS,
  profileFormatLabel,
  siteMailboxFormats,
  siteProfileFormats,
} from "@/lib/vault/profile-format";

/**
 * A retailer's files for a bot, behind one Download button: everyone's in view, the ticked
 * members', or one member's. One file with nothing to choose about it downloads straight away;
 * otherwise a panel lists them.
 *
 * How each file is written is remembered per retailer, in this browser: it goes onto the same bot
 * every time. Nothing here decides who may have one. The route does (api/admin/vault/export), and
 * it takes only active profiles without an open error.
 */

/** The most members the route puts in one file. */
const MAX_MEMBERS = 200;

const profileFormat = rememberedPerSite("okie:profiles:format", isProfileFormat);
const loginFormat = rememberedPerSite("okie:accounts:format", isAccountFormat);
const mailboxFormat = rememberedPerSite("okie:imap:format", isMailboxFormat);

/** Who the files can be narrowed to, where members sign up for what's run. */
export type SignupOption = { value: string; label: string; profiles: number };

export type DownloadSource = {
  siteKey: string;
  logo: string | null;
  /** The route, with the retailer and whose profiles. */
  base: string;
  /** Said first, when they aren't all the viewer's own: "Every runner’s profiles". */
  whose: string | null;
  /** A full admin gets everyone's app passwords on their own page, and only Makebot's here. */
  fullAdmin: boolean;
  signups: SignupOption[];
  /** Every one of `whose` that bills to another address, where a bot can't hold two. */
  billsElsewhere: BillsElsewhere[];
};

type File = {
  name: string;
  query: string;
  /** Another way of writing it, where there is one. */
  pick?: { label: string; value: string; options: [string, string][]; onPick: (v: string) => void };
  /** The profiles in it whose billing address it leaves out. */
  billsElsewhere?: BillsElsewhere[];
};

function useFiles(
  { siteKey, fullAdmin }: DownloadSource,
  billsElsewhere: BillsElsewhere[],
  /** One member's own, and what each half of a membership split holds of theirs. */
  one: { with: number; without: number } | null,
): File[] {
  const profileFormats = siteProfileFormats(siteKey);
  const mailboxFormats = siteMailboxFormats(siteKey);
  const pickedProfile = profileFormat.useChoice(siteKey, profileFormats[0]);
  const pickedLogin = loginFormat.useChoice(siteKey, DEFAULT_ACCOUNT_FORMAT);
  const pickedMailbox = mailboxFormat.useChoice(siteKey, mailboxFormats[0]);
  // One remembered for a format the retailer no longer has falls back to its first.
  const profileAs = profileFormats.includes(pickedProfile) ? pickedProfile : profileFormats[0];
  const mailboxAs = mailboxFormats.includes(pickedMailbox) ? pickedMailbox : mailboxFormats[0];

  const files: File[] = [];
  const membership = siteMembership(siteKey);
  if (siteUsesProfiles(siteKey)) {
    if (membership) {
      if (!one || one.with > 0) {
        files.push({ name: `With ${membership.name}`, query: "bot=all&membership=with" });
      }
      if (!one || one.without > 0) {
        files.push({ name: `Without ${membership.name}`, query: "bot=all&membership=without" });
      }
    } else if (!one && siteStyle(siteKey).profileSoftCap !== undefined) {
      files.push(
        { name: "Main bot’s profiles", query: "bot=main" },
        { name: "Backup bot’s profiles", query: "bot=backup" },
      );
    } else {
      files.push({
        name: "Profiles",
        query: `bot=all${profileAs === DEFAULT_PROFILE_FORMAT ? "" : `&format=${profileAs}`}`,
        pick:
          profileFormats.length > 1
            ? {
                label: "Bot",
                value: profileAs,
                options: profileFormats.map((key) => [key, profileFormatLabel(key)]),
                onPick: (v) => isProfileFormat(v) && profileFormat.save(siteKey, v),
              }
            : undefined,
        // Its file has one address to a profile.
        billsElsewhere: profileAs === "makebot" ? billsElsewhere : undefined,
      });
    }
  }
  if (siteStoresPassword(siteKey)) {
    files.push({
      name: "Logins",
      query: `format=accounts${pickedLogin === DEFAULT_ACCOUNT_FORMAT ? "" : `&sep=${pickedLogin}`}`,
      pick: {
        label: "Written as",
        value: pickedLogin,
        options: ACCOUNT_FORMAT_KEYS.map((key) => [key, accountFormatLabel(key)]),
        onPick: (v) => isAccountFormat(v) && loginFormat.save(siteKey, v),
      },
    });
  }
  if (siteStyle(siteKey).usesEmailCodes !== false) {
    const several = mailboxFormats.length > 1;
    if (!fullAdmin) {
      files.push({
        name: "App passwords",
        query: `format=imap${mailboxAs === DEFAULT_MAILBOX_FORMAT ? "" : `&lines=${mailboxAs}`}`,
        pick: several
          ? {
              label: "Bot",
              value: mailboxAs,
              options: mailboxFormats.map((key) => [key, MAILBOX_FORMATS[key]]),
              onPick: (v) => isMailboxFormat(v) && mailboxFormat.save(siteKey, v),
            }
          : undefined,
      });
    } else if (several) {
      files.push({ name: "App passwords for Makebot", query: "format=imap&lines=makebot" });
    }
  }
  return files;
}

export function DownloadButton({
  source,
  members = [],
  one = null,
  small = false,
}: {
  source: DownloadSource;
  /** Only these members'. None: everyone's in view. */
  members?: string[];
  one?: { with: number; without: number } | null;
  /** Among a row of small buttons. */
  small?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Members named are asked for whatever they signed up for.
  const signups = members.length > 0 ? [] : source.signups;
  const [picked, setPicked] = useState("");
  const signup = signups.find((option) => option.value === picked) ?? signups[0];
  const billsElsewhere = source.billsElsewhere.filter(
    ({ memberId, productIds }) =>
      (members.length === 0 || members.includes(memberId)) &&
      (!signup ||
        signup.value === "all" ||
        (signup.value === "any" ? productIds.length > 0 : productIds.includes(signup.value))),
  );
  const files = useFiles(source, billsElsewhere, one);

  if (files.length === 0) return null;
  const className = small
    ? `${BUTTON_OUTLINE_SM} inline-flex min-h-11 items-center sm:min-h-9`
    : `${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-10`;
  if (members.length > MAX_MEMBERS) {
    return (
      <button type="button" disabled className={className}>
        Download {MAX_MEMBERS} or fewer
      </button>
    );
  }

  const named = members.map((id) => `&member=${encodeURIComponent(id)}`).join("");
  const href = (file: File) =>
    `${source.base}&${file.query}${named}` +
    (signup && signup.value !== "all" ? `&signup=${encodeURIComponent(signup.value)}` : "");

  if (files.length === 1 && !files[0].pick && signups.length === 0) {
    return (
      <a href={href(files[0])} download className={className}>
        Download
      </a>
    );
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        Download
      </button>
      {open && (
        <SidePanel
          title="Download"
          lead={<SiteLogo site={source.siteKey} logo={source.logo} height={24} />}
          onClose={() => setOpen(false)}
        >
          <PanelBody>
            {source.whose && <p className="mb-5 text-sm text-white">{source.whose}</p>}
            {signups.length > 0 && (
              <SelectField
                label="Signed up for"
                value={signup.value}
                onChange={(event) => setPicked(event.currentTarget.value)}
                className="mb-4"
              >
                {signups.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label} ({option.profiles})
                  </option>
                ))}
              </SelectField>
            )}
            {signup && signup.value !== "all" && signup.profiles === 0 ? (
              // An empty file would load, and run nobody.
              <p role="status" className="py-10 text-center text-sm text-[var(--color-muted)]">
                Nobody has signed up yet
              </p>
            ) : (
              <>
                <ul>
                  {files.map((file) => (
                    <FileRow key={file.name} file={file} href={href(file)} />
                  ))}
                </ul>
                <p className="mt-4 text-xs text-[var(--color-muted)]">
                  Profiles that are off or have an error are left out.
                </p>
              </>
            )}
          </PanelBody>
        </SidePanel>
      )}
    </>
  );
}

function FileRow({ file, href }: { file: File; href: string }): ReactNode {
  const { name, pick, billsElsewhere = [] } = file;
  return (
    <li className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--color-edge)] py-3 text-sm">
      <span className="min-w-32 flex-1 font-semibold text-white">{name}</span>
      {pick && (
        <select
          aria-label={`${name}: ${pick.label.toLowerCase()}`}
          value={pick.value}
          onChange={(event) => pick.onPick(event.currentTarget.value)}
          className={`${FIELD_SM} min-h-11 sm:min-h-9`}
        >
          {pick.options.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      )}
      <a
        href={href}
        // A plain link: it's a file, not a page.
        download
        aria-label={`Download ${name}`}
        className={`${BUTTON_OUTLINE_SM} inline-flex min-h-11 items-center sm:min-h-9`}
      >
        Download
      </a>
      {billsElsewhere.length > 0 && (
        <details className="group basis-full">
          <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 text-xs text-[var(--color-warn)] sm:min-h-8 [&::-webkit-details-marker]:hidden">
            {billsElsewhere.length} {plural(billsElsewhere.length, "bills", "bill")} to another
            address, which Makebot can’t hold
            <Chevron className="transition-transform group-open:rotate-90" />
          </summary>
          <ShowMoreList
            first={10}
            step={25}
            label="Show more"
            rows={billsElsewhere.map((profile) => (
              <li key={profile.id} className="py-2 [overflow-wrap:anywhere]">
                <span className="font-semibold text-white">{profile.name}</span>{" "}
                <span className="ml-1 text-[var(--color-muted)]">{profile.member}</span>
                <span className="mt-0.5 block text-xs">{profile.billing}</span>
              </li>
            ))}
          />
        </details>
      )}
    </li>
  );
}
