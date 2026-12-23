"use client";

import type { ReactNode } from "react";
import { Field } from "@/components/ui/field";

/** The two halves of an expiry, and anything beside them. */
export function Expiry({
  from,
  children,
}: {
  from?: { cardExpMonth: string; cardExpYear: string };
  children?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-3 gap-3">
      <Field
        name="cardExpMonth"
        label="Expiry month"
        inputMode="numeric"
        defaultValue={from?.cardExpMonth}
        maxLength={2}
        placeholder="09"
        required
      />
      <Field
        name="cardExpYear"
        label="Expiry year"
        inputMode="numeric"
        defaultValue={from?.cardExpYear}
        maxLength={4}
        placeholder="2030"
        required
      />
      {children}
    </div>
  );
}
