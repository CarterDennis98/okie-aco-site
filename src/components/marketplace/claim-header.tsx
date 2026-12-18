import { DiscordContact } from "@/components/discord-contact";
import { Fact, Facts } from "@/components/ui/facts";
import { PAGE_TITLE } from "@/components/ui/styles";

/** One side of a claim, as the other sees them. */
export type ClaimParty = {
  discordUserId: string;
  /** Their display name. */
  name: string;
  /** Their Discord username, when known. */
  username: string | null;
};

/**
 * The top of a claim's page: the listing's picture, the product, and the claim's details one to
 * a line -- how many, the site, whom it's between, when it was claimed. Each side is told about
 * the other: the buyer sees the seller, the seller the buyer, and an admin reading it both --
 * named, with their Discord username, and a press from a DM (DiscordContact). No "use client".
 */
export function ClaimHeader({
  imageUrl,
  title,
  quantity,
  site,
  seller,
  buyer,
  claimed,
}: {
  imageUrl: string | null;
  title: string;
  /** winsLine: "2 units", "2 wins, 2 units each". */
  quantity: string;
  site: string;
  /** Null for the seller themself. */
  seller: ClaimParty | null;
  /** Null for the buyer themself. */
  buyer: ClaimParty | null;
  claimed: string;
}) {
  const others = [seller, buyer].filter((party): party is ClaimParty => party !== null);
  return (
    <header className="mt-5 flex items-start gap-4 sm:gap-5">
      {/* The listing's picture, on white like the Marketplace card's. */}
      {imageUrl && (
        <div className="size-20 shrink-0 overflow-hidden rounded-panel border border-[var(--color-edge)] bg-white sm:size-28">
          {/* A plain <img>, as on the Marketplace: retailer hosts aren't set up for next/image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl} alt="" className="size-full object-contain p-2" />
        </div>
      )}
      <div className="min-w-0">
        <h1 className={PAGE_TITLE}>{title}</h1>
        <Facts className="mt-2 text-sm">
          <Fact label="Quantity">{quantity}</Fact>
          <Fact label="Site">{site}</Fact>
          {seller && (
            <Fact label="Seller">
              <PartyName party={seller} />
            </Fact>
          )}
          {buyer && (
            <Fact label="Buyer">
              <PartyName party={buyer} />
            </Fact>
          )}
          <Fact label="Claimed">{claimed}</Fact>
        </Facts>
        {others.length > 0 && (
          <div className="mt-3 space-y-2">
            {others.map((party) => (
              <DiscordContact
                key={party.discordUserId}
                discordUserId={party.discordUserId}
                name={party.name}
                username={party.username}
              />
            ))}
          </div>
        )}
      </div>
    </header>
  );
}

/** "Rook @rook.sells": the username too, when it isn't just the display name again. */
function PartyName({ party }: { party: ClaimParty }) {
  return (
    <>
      {party.name}
      {party.username && party.username.toLowerCase() !== party.name.toLowerCase() && (
        <span className="text-[var(--color-muted)]"> @{party.username}</span>
      )}
    </>
  );
}
