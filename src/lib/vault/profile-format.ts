import { siteHiddenGroup, siteUsesMakebot } from "@/lib/sites";

/**
 * The files the operator's profile export can write: the same profiles, in whichever shape the
 * bot loading them reads.
 *
 *   aycd     AYCD's profile JSON. Every retailer, and what a URL with no `format` gets.
 *   hidden   Hidden AIO's profile CSV. Only where the retailer names a Hidden group to file the
 *            rows under -- Costco. See hidden.ts and `hiddenGroup` in sites.ts.
 *   makebot  Makebot's profile CSV. Only where Makebot runs the retailer -- Topps. See
 *            makebot.ts.
 *
 * Shared by the export route, which writes them and refuses one a retailer doesn't offer, and
 * the profiles page, which offers the choice. Pure, so a client component can import it.
 */
export const PROFILE_FORMATS = {
  aycd: "AYCD",
  hidden: "Hidden",
  makebot: "Makebot",
} as const satisfies Record<string, string>;

export type ProfileFormat = keyof typeof PROFILE_FORMATS;

/** What a profile URL with no `format` gets: the file every bot was loaded with before the choice. */
export const DEFAULT_PROFILE_FORMAT: ProfileFormat = "aycd";

export function isProfileFormat(value: unknown): value is ProfileFormat {
  return typeof value === "string" && Object.hasOwn(PROFILE_FORMATS, value);
}

/** The bot's own name -- "AYCD", "Hidden" -- which is how a runner knows the file. */
export function profileFormatLabel(format: ProfileFormat): string {
  return PROFILE_FORMATS[format];
}

/**
 * The formats this retailer's export offers, in the order the picker lists them. It opens on the
 * first: AYCD's, except on Topps, where Makebot's is the file that gets loaded.
 */
export function siteProfileFormats(site: string | null | undefined): ProfileFormat[] {
  if (siteUsesMakebot(site)) return ["makebot", "aycd"];
  return siteHiddenGroup(site) ? ["aycd", "hidden"] : ["aycd"];
}

/**
 * The app-password files, by how each mailbox is written:
 *
 *   csv      imap_server,port,username,password under a header, as Shikari exports and reads
 *            them. What a URL with no `lines` gets.
 *   makebot  host:port:email:password, one per line, as Makebot takes a mailbox. Only where
 *            Makebot runs the retailer. See makebot.ts.
 */
export const MAILBOX_FORMATS = {
  csv: "CSV",
  makebot: "Makebot",
} as const satisfies Record<string, string>;

export type MailboxFormat = keyof typeof MAILBOX_FORMATS;

/** What an app-password URL with no `lines` gets: the file there was before the choice. */
export const DEFAULT_MAILBOX_FORMAT: MailboxFormat = "csv";

export function isMailboxFormat(value: unknown): value is MailboxFormat {
  return typeof value === "string" && Object.hasOwn(MAILBOX_FORMATS, value);
}

/** The app-password files this retailer's export offers, the one its bot loads first. */
export function siteMailboxFormats(site: string | null | undefined): MailboxFormat[] {
  return siteUsesMakebot(site) ? ["makebot", "csv"] : ["csv"];
}
