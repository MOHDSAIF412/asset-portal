/**
 * Location labels run client › contract › property › … › room. The client and contract are the same on
 * almost every row, so tables start at the property and leave the full path to the tooltip.
 */
export function placeParts(label: string) {
  const parts = label.split(" › ");
  return parts.length > 2 ? parts.slice(2) : parts;
}

/** One line: the property, then the last two levels ("Marina Heights › … › Basement 1 › Pump room"). */
export function shortPlace(label: string) {
  const p = placeParts(label);
  return p.length > 3 ? `${p[0]} › … › ${p.slice(-2).join(" › ")}` : p.join(" › ");
}

/** Two lines: the property on top, the exact place under it. */
export function Place({ label }: { label: string }) {
  const p = placeParts(label);
  return (
    <div className="min-w-0 text-[13px]" title={label}>
      <div className="truncate">{p[0]}</div>
      {p.length > 1 && <div className="truncate text-muted">{p.slice(1).slice(-2).join(" › ")}</div>}
    </div>
  );
}
