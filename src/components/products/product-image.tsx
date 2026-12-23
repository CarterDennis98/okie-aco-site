/** A product's picture on white, or its space where there's none. `size` is a Tailwind size. */
export function ProductImage({ src, size = "size-11" }: { src: string | null; size?: string }) {
  if (!src?.startsWith("https://")) {
    return (
      <span aria-hidden className={`${size} shrink-0 rounded-control bg-[var(--color-elevated)]`} />
    );
  }
  return (
    // A plain <img> on purpose: the link is whatever host was pasted, and next/image would need
    // that host allowlisted -- an open pattern would turn the image optimizer into a proxy for
    // anything.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className={`${size} shrink-0 rounded-control bg-white object-contain p-0.5`}
    />
  );
}

/** A set's or a line's logo. No backdrop: they're cut out to sit on anything. */
export function SetLogo({ src }: { src: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      className="h-6 w-auto max-w-20 shrink-0 object-contain"
    />
  );
}
