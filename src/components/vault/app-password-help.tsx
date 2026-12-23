import type { ReactNode } from "react";
import { EMAIL_PROVIDERS, providerForEmail } from "@/lib/vault/email-providers";

/** Where to make an app password: the address's own provider, or all of them until it's known. */
export function AppPasswordHelp({ email }: { email: string }) {
  const provider = providerForEmail(email);
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {provider ? (
          <SetupLink href={provider.setupUrl}>
            How to get {/^[aeiou]/i.test(provider.label) ? "an" : "a"} {provider.label} app password
          </SetupLink>
        ) : (
          <>
            <span className="text-[var(--color-muted)]">How to get one from</span>
            {EMAIL_PROVIDERS.map((one) => (
              <SetupLink key={one.key} href={one.setupUrl}>
                {one.label}
              </SetupLink>
            ))}
          </>
        )}
      </p>
      {provider?.caveat && <p className="text-sm text-[var(--color-warn)]">{provider.caveat}</p>}
    </>
  );
}

function SetupLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      // The padding makes it a thumb's size without spreading the lines apart.
      className="-my-3 py-3 underline decoration-[var(--color-edge-strong)] underline-offset-2 transition-colors hover:text-white"
    >
      {children}
    </a>
  );
}
