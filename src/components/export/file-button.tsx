import type { ReactNode } from "react";

/**
 * A button that opens a file picker. Its input is sr-only inside the label, so the label shows
 * the focus ring that would otherwise land on a 1px box nobody can see.
 */
export function FileButton({
  accept,
  onFile,
  className,
  children,
}: {
  accept: string;
  onFile: (file: File) => void;
  /** A button's classes from ui/styles.ts, with its height. */
  className: string;
  children: ReactNode;
}) {
  return (
    <label
      className={`${className} inline-flex cursor-pointer items-center justify-center whitespace-nowrap has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-[var(--color-focus)]`}
    >
      <input
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) onFile(file);
          // So the same file can be chosen again.
          event.currentTarget.value = "";
        }}
      />
      {children}
    </label>
  );
}
