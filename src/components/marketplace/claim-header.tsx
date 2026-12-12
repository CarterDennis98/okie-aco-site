import { Fact, Facts } from "@/components/ui/facts";
import { PAGE_TITLE } from "@/components/ui/styles";

/**
 * The top of a claim's page: the listing's picture, the product, and the claim's details one to
 * a line -- how many, the site, whom it's between, when it was claimed. Each side is told about
 * the other: the buyer sees the seller, the seller the buyer, and an admin reading it both.
 * No "use client".
 */
export function ClaimHeader({
  imageUrl,
  title,
  quantity,
  site,
  sellerName,
  buyerName,
  claimed,
}: {
  imageUrl: string | null;
  title: string;
  /** winsLine: "2 units", "2 wins, 2 units each". */
  quantity: string;
  site: string;
  /** Null for the seller themself. */
  sellerName: string | null;
  /** Null for the buyer themself. */
  buyerName: string | null;
  claimed: string;
}) {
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
          {sellerName && <Fact label="Seller">{sellerName}</Fact>}
          {buyerName && <Fact label="Buyer">{buyerName}</Fact>}
          <Fact label="Claimed">{claimed}</Fact>
        </Facts>
      </div>
    </header>
  );
}
