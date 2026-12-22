/** Points right: "this opens". Turn it with a rotate class. Decorative, so hidden from readers. */
export function Chevron({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`size-4 shrink-0 ${className}`}
    >
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}
