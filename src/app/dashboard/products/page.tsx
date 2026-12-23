import { ProductsPage } from "@/components/products/products-page";
import { requireMember } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";

/** Target's products, which come in sets and lines, with limits. */
export default async function TargetProductsPage() {
  return <ProductsPage site="target" viewer={await requireMember()} />;
}
