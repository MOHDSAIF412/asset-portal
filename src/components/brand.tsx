/** Mark: a tower whose floors shorten towards the top, like remaining life on an asset. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 28 28" width={size} height={size} aria-hidden className="shrink-0">
      <rect width="28" height="28" rx="7" fill="#1A8578" />
      <rect x="7" y="18.5" width="14" height="3" rx="1" fill="#fff" />
      <rect x="7" y="13" width="10.5" height="3" rx="1" fill="#fff" />
      <rect x="7" y="7.5" width="6" height="3" rx="1" fill="#F2A65A" />
    </svg>
  );
}
