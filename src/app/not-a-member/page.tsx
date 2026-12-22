import type { Metadata } from "next";
import Link from "next/link";
import { DiscordMark } from "@/components/discord-mark";
import { SiteFooter, SiteHeader } from "@/components/site-shell";
import { PAGE_TITLE } from "@/components/ui/styles";

export const metadata: Metadata = {
  title: "Not a member",
  robots: { index: false, follow: false },
};

const DISCORD_INVITE = process.env.DISCORD_INVITE_URL ?? "#";

/**
 * Where the signIn callback sends someone whose Discord account isn't in the guild.
 *
 * Nothing was written for them -- Auth.js runs the membership check before it creates
 * any user, account, or session row -- so this is genuinely a dead end plus an invite,
 * not a half-made account.
 */
export default function NotAMemberPage() {
  return (
    <>
      <SiteHeader accountLink={false} />

      <main className="mx-auto flex max-w-md flex-col px-5 py-20 sm:py-28">
        <h1 className={PAGE_TITLE}>This Discord account isn&rsquo;t a member</h1>
        <p className="mt-3 text-[var(--color-muted)]">
          Join the Okie ACO server, then sign in again.
        </p>

        <a
          href={DISCORD_INVITE}
          className="mt-8 flex items-center justify-center gap-2.5 rounded-control bg-[var(--color-brand)] px-5 py-3.5 font-semibold text-[var(--color-on-brand)] transition-colors hover:bg-[var(--color-brand-dark)]"
        >
          <DiscordMark />
          Join the Discord server
        </a>
        <Link
          href="/signin"
          className="mt-3 rounded-control border border-[var(--color-edge-strong)] px-5 py-3.5 text-center font-semibold text-[var(--color-fg)] transition-colors hover:bg-[var(--color-elevated)] hover:text-white"
        >
          Sign in again
        </Link>
      </main>

      <SiteFooter />
    </>
  );
}
