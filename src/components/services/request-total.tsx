import { count } from "@/lib/format";
import { money } from "@/lib/money";

/** What a request comes to, line by line, and when it's paid. Nothing until there's a line. */
export function RequestTotal({
  lines,
  special,
  totalCents,
}: {
  lines: { label: string; qty: number; unitCents: number; cents: number }[];
  special?: { name: string; discountCents: number } | null;
  totalCents: number;
}) {
  return (
    <section className="mt-7 text-sm">
      {lines.length > 0 && (
        <table className="mb-3 w-full tabular-nums">
          <tbody>
            {/* One line with nothing off is its own total. */}
            {(lines.length > 1 || special) &&
              lines.map((line) => (
                <tr key={line.label}>
                  <td className="py-1">
                    {count(line.qty)} {line.label} at {money(line.unitCents)}
                  </td>
                  <td className="py-1 text-right">{money(line.cents)}</td>
                </tr>
              ))}
            {special && (
              <tr>
                <td className="py-1">{special.name}</td>
                <td className="py-1 text-right">−{money(special.discountCents)}</td>
              </tr>
            )}
            <tr className="font-bold text-white">
              <td className="py-1">Total</td>
              <td className="py-1 text-right text-base">{money(totalCents)}</td>
            </tr>
          </tbody>
        </table>
      )}
      <p className="text-[var(--color-muted)]">
        Nothing is charged now. You pay the person who takes your request.
      </p>
    </section>
  );
}
