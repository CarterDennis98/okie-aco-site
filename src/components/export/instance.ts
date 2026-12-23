import type { Changes } from "@/lib/export/changes";

/**
 * One bot instance on the Export page: its backup, and what became of the last build. Both bots'
 * hooks (use-shikari.ts, use-valor.ts) give their instances this shape, so the page draws and
 * drives them the same way.
 *
 * A build is of one setup. Change anything it was made from and it's out of date: it can't be
 * downloaded until it's been made, and read, again.
 */
export type Instance = {
  /** In the address: "shikari-1". */
  id: string;
  /** "Shikari 1" */
  name: string;
  bot: "Shikari" | "Valor";
  /** The files its backup comes as. */
  accept: string;
  working: Working | null;
  hasBackup: boolean;
  /** Why there's no build of the setup as it is now, when one was tried. */
  error: string | null;
  /** The tab with a choice its backup can't be built without. */
  needs: Needs | null;
  build: Built | null;
  /** Whether that build is of the setup as it is now. */
  current: boolean;
  downloaded: boolean;
  onBackup: (file: File) => void;
  onReview: () => void;
  onDownload: () => void;
};

export type Needs = "members" | "settings";

export type Working = "Reading…" | "Building…";

/** A rebuilt backup. It holds every card and password, and exists only on this page. */
export type Built = { changes: Changes; file: Blob; fileName: string };

/** What a build was made from, and what came of it. */
export type Result<From> = { from: From; build: Built | null; error: string | null };

export const sameSetup = <From extends Record<string, unknown>>(a: From, b: From) =>
  Object.keys(b).every((key) => Object.is(a[key], b[key]));

/** Gives the browser a frame to paint "Building…" before the main thread goes heads-down. */
export const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 30));

export const today = () => new Date().toISOString().slice(0, 10);

export const said = (failure: unknown, otherwise: string) =>
  failure instanceof Error ? failure.message : otherwise;

export const UNREACHABLE = {
  ok: false as const,
  error: "The site couldn’t be reached. Nothing was exported.",
};

export function saveFile({ file, fileName }: Built) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Long enough for the browser to have started the save; then the plaintext goes.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
