"use client";

import { useId, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { FIELD, LABEL } from "@/components/ui/styles";
import { PasswordInput } from "@/components/vault/password-input";

/**
 * A field and its one label. Uncontrolled unless `value` is passed: the fields something else on
 * the form writes to have to be controlled, and the rest needn't redraw it on every keystroke.
 *
 * `problem` is the only thing ever said under one.
 */
export function Field({
  label,
  type = "text",
  problem,
  format,
  end,
  className,
  ...input
}: Omit<ComponentProps<"input">, "className"> & {
  label: string;
  problem?: string;
  /** What `pattern` accepts: the field's tooltip, and what the browser says to anything else. */
  format?: string;
  /** A button inside the field's trailing edge, 44px wide. */
  end?: ReactNode;
  /** For the field's place in its grid. */
  className?: string;
}) {
  const id = useId();
  const shared = {
    ...input,
    id,
    // Browsers and password managers should not be storing these for us.
    autoComplete: "off",
    "aria-describedby": problem ? `${id}-problem` : undefined,
    className: `${FIELD} w-full ${end ? "pr-11" : ""}`,
    ...(format && {
      "data-tip": format,
      onInvalid: ({ currentTarget }: FormEvent<HTMLInputElement>) => {
        if (currentTarget.validity.patternMismatch) currentTarget.setCustomValidity(format);
      },
      // Or it stays refused once it's put right.
      onInput: ({ currentTarget }: FormEvent<HTMLInputElement>) =>
        currentTarget.setCustomValidity(""),
    }),
  };

  return (
    <div className={className}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {type === "password" ? (
        <PasswordInput {...shared} noun={label.toLowerCase()} />
      ) : (
        <div className="relative">
          <input {...shared} type={type} />
          {end}
        </div>
      )}
      {problem && (
        <p id={`${id}-problem`} className="mt-1 text-xs text-[var(--color-warn)]">
          {problem}
        </p>
      )}
    </div>
  );
}

export function SelectField({
  label,
  problem,
  className,
  children,
  ...select
}: Omit<ComponentProps<"select">, "className"> & {
  label: string;
  problem?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <select {...select} id={id} className={`${FIELD} w-full`}>
        {children}
      </select>
      {problem && <p className="mt-1 text-xs text-[var(--color-warn)]">{problem}</p>}
    </div>
  );
}

/** A form's heading over a few fields. */
export function FieldGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="mt-7 first:mt-0">
      <legend className="mb-3 text-base font-semibold text-white">{title}</legend>
      <div className="flex flex-col gap-3">{children}</div>
    </fieldset>
  );
}
