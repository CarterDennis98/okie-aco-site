import { Fact, Facts } from "@/components/ui/facts";
import { staffMethodLabel } from "@/lib/staff/payment";

/** How someone takes payment, for the member paying them. No "use client". */
export function PayTo({
  name,
  payment,
}: {
  name: string;
  payment: { handles: readonly { method: string; value: string }[]; note: string | null } | null;
}) {
  return (
    <>
      {payment && payment.handles.length > 0 ? (
        <Facts className="text-sm">
          {payment.handles.map((handle) => (
            <Fact key={`${handle.method}:${handle.value}`} label={staffMethodLabel(handle.method)}>
              <span className="select-all">{handle.value}</span>
            </Fact>
          ))}
        </Facts>
      ) : (
        <p className="text-sm">Message {name} for how they take payment.</p>
      )}
      {payment?.note && <p className="mt-2 text-sm break-words">{payment.note}</p>}
    </>
  );
}
