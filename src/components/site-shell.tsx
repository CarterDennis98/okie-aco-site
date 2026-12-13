import Link from "next/link";
import { Logo } from "@/components/brand";
import { WIDE_PAGE } from "@/components/ui/styles";

const DISCORD_INVITE = process.env.DISCORD_INVITE_URL ?? "#";

/**
 * The header and footer's width: the admin pages' wide one (`wide`), so the logo and links
 * line up with what's under them, and max-w-5xl everywhere else.
 */
const widthOf = (wide: boolean) => (wide ? WIDE_PAGE : "max-w-5xl");

/**
 * Sign-in and Discord live ONLY here. The hero and closing sections deliberately
 * carry no buttons -- repeating the same two actions three times down the page made
 * it read like a landing-page template rather than a members' club.
 */
export function SiteHeader({
  signedIn = false,
  wide = false,
}: {
  signedIn?: boolean;
  wide?: boolean;
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-[var(--color-edge)] bg-[var(--color-ink)]/90 backdrop-blur-md">
      <nav className={`mx-auto flex ${widthOf(wide)} items-center justify-between gap-4 px-5 py-3`}>
        <Link href="/" aria-label="Okie ACO home" className="rounded-control">
          <Logo height={44} />
        </Link>

        {/* 44px tall on touch, back to the tighter 36 from `sm` up. These two are the only
            way out of any page, so they are the last controls that should need aiming. */}
        <div className="flex items-center gap-2 sm:gap-3">
          <a
            href={DISCORD_INVITE}
            className="inline-flex min-h-11 items-center rounded-control px-3 py-2 text-sm font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-surface)] hover:text-[var(--color-fg)] sm:min-h-0"
          >
            Discord
          </a>
          <Link
            href={signedIn ? "/dashboard" : "/signin"}
            className="inline-flex min-h-11 items-center rounded-control bg-[var(--color-brand)] px-4 py-2 text-sm font-semibold text-[var(--color-on-brand)] transition-colors hover:bg-[var(--color-brand-dark)] sm:min-h-0"
          >
            {signedIn ? "Dashboard" : "Sign in"}
          </Link>
        </div>
      </nav>
    </header>
  );
}

export function SiteFooter({ wide = false }: { wide?: boolean }) {
  return (
    <footer className="mt-24 border-t border-[var(--color-edge)]">
      <div
        className={`mx-auto flex ${widthOf(wide)} flex-col gap-5 px-5 py-9 text-sm sm:flex-row sm:items-center sm:justify-between`}
      >
        <Logo height={34} />

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[var(--color-muted)]">
          <a href={DISCORD_INVITE} className="transition-colors hover:text-[var(--color-fg)]">
            Discord
          </a>
          <Link href="/privacy" className="transition-colors hover:text-[var(--color-fg)]">
            Privacy
          </Link>
          <Link href="/terms" className="transition-colors hover:text-[var(--color-fg)]">
            Terms
          </Link>
        </div>
      </div>
    </footer>
  );
}
