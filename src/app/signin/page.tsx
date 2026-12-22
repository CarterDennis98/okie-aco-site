import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DiscordMark } from "@/components/discord-mark";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { PAGE_TITLE } from "@/components/ui/styles";
import { signInWithDiscord } from "@/lib/auth/actions";
import { currentViewer } from "@/lib/auth/guard";

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

/**
 * Auth.js redirects here with `?error=` when the OAuth round trip fails. The codes are
 * terse and mostly mean something the member can't act on, so they map to plain
 * language rather than being printed raw.
 */
const ERRORS: Record<string, string> = {
  AccessDenied: "Discord sign-in was cancelled, or that account isn't in the server.",
  Configuration: "Sign-in isn't configured correctly yet. Let Okie staff know.",
  Verification: "That sign-in link has expired. Try again.",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  // Already signed in: skip the button entirely.
  if (await currentViewer()) redirect("/dashboard");

  const { error } = await searchParams;
  const message = error ? (ERRORS[error] ?? "Sign-in didn't complete. Try again.") : null;

  return (
    <>
      <SiteHeader accountLink={false} />

      <main className="mx-auto flex max-w-md flex-col px-5 py-20 sm:py-28">
        <h1 className={PAGE_TITLE}>Sign in</h1>
        <p className="mt-3 text-[var(--color-muted)]">
          Use the Discord account that is in the Okie ACO server.
        </p>

        {message && (
          <p
            role="alert"
            className="mt-6 rounded-panel border border-[var(--color-brand)]/40 bg-[var(--color-brand)]/10 px-4 py-3 text-sm text-[var(--color-fg)]"
          >
            {message}
          </p>
        )}

        <form action={signInWithDiscord} className="mt-8">
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2.5 rounded-control bg-[var(--color-brand)] px-5 py-3.5 font-semibold text-[var(--color-on-brand)] transition-colors hover:bg-[var(--color-brand-dark)]"
          >
            <DiscordMark />
            Sign in with Discord
          </button>
        </form>
      </main>

      <SiteFooter />
    </>
  );
}
