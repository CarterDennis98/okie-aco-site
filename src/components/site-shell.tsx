import Link from "next/link";
import { Logo } from "@/components/brand";
import { BUTTON_OUTLINE, PAGE_WIDTH } from "@/components/ui/styles";

const DISCORD_INVITE = process.env.DISCORD_INVITE_URL ?? "#";

/**
 * As wide as every page (PAGE_WIDTH), so the logo lines up with the page under it.
 *
 * The account button is outlined: the filled red one belongs to the page. `accountLink={false}`
 * drops it on the pages whose own button already is the sign-in.
 */
export function SiteHeader({
  signedIn = false,
  accountLink = true,
}: {
  signedIn?: boolean;
  accountLink?: boolean;
}) {
  return (
    <header className="sticky top-0 z-20 border-b border-[var(--color-edge)] bg-[var(--color-ink)]">
      <nav className={`mx-auto flex ${PAGE_WIDTH} items-center justify-between gap-4 px-5 py-3`}>
        <Link href="/" aria-label="Okie ACO home" className="rounded-control">
          <Logo height={44} />
        </Link>

        {accountLink && (
          // 44px tall on touch, back to the tighter 36 from `sm` up.
          <Link
            href={signedIn ? "/dashboard" : "/signin"}
            className={`${BUTTON_OUTLINE} inline-flex min-h-11 items-center sm:min-h-0`}
          >
            {signedIn ? "Dashboard" : "Sign in"}
          </Link>
        )}
      </nav>
    </header>
  );
}

const FOOTER_LINK = "py-2 transition-colors hover:text-[var(--color-fg)]";

export function SiteFooter() {
  return (
    <footer
      className={`mx-auto mt-16 flex w-full ${PAGE_WIDTH} gap-6 px-5 py-6 text-sm text-[var(--color-muted)]`}
    >
      <a href={DISCORD_INVITE} className={FOOTER_LINK}>
        Discord
      </a>
      <Link href="/privacy" className={FOOTER_LINK}>
        Privacy
      </Link>
      <Link href="/terms" className={FOOTER_LINK}>
        Terms
      </Link>
    </footer>
  );
}
