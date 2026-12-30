"use client";
import { useState } from "react";
import type { AssetLabel } from "@/server/services/labels";
import { LABEL_STOCK, layoutSheets, type LabelStock } from "@/lib/labels";
import { Button, Card, Field, inputClass } from "./ui";

const mm = (n: number) => `${n}mm`;

function Label({ l, s }: { l: AssetLabel; s: LabelStock }) {
  const quiet = 2; // the label's own white edge adds the rest of the blank border scanners need
  return (
    <div className="flex items-center overflow-hidden bg-white text-black" style={{ width: mm(s.w), height: mm(s.h), padding: mm(2), gap: mm(1.5) }}>
      <svg viewBox={`${-quiet} ${-quiet} ${l.qr.size + quiet * 2} ${l.qr.size + quiet * 2}`} shapeRendering="crispEdges" className="shrink-0" style={{ width: mm(s.qr), height: mm(s.qr) }} role="img" aria-label={`QR code for ${l.code}`}>
        <path d={l.qr.d} fill="#000" />
      </svg>
      <div className="min-w-0 flex-1" style={{ fontSize: mm(s.text), lineHeight: 1.2 }}>
        <p className="break-words font-bold" style={{ fontSize: mm(s.code), lineHeight: 1.1 }}>{l.code}</p>
        <p className="line-clamp-3 break-words font-medium" style={{ marginTop: mm(1) }}>{l.name}</p>
        <p className="line-clamp-2 break-words" style={{ marginTop: mm(0.8), fontSize: "0.88em" }}>{l.place}</p>
        {s.hint && <p style={{ marginTop: mm(1), fontSize: "0.88em" }}>Scan to report a fault</p>}
      </div>
    </div>
  );
}

export function LabelSheets({ labels }: { labels: AssetLabel[] }) {
  const [stockKey, setStock] = useState(LABEL_STOCK[0].key);
  const [start, setStart] = useState(1);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const s = LABEL_STOCK.find((x) => x.key === stockKey)!;
  const per = s.cols * s.rows;
  const chosen = labels.filter((l) => !off.has(l.id));
  const sheets = layoutSheets(chosen, per, start - 1);
  const toggle = (id: string) => {
    const n = new Set(off);
    if (!n.delete(id)) n.add(id);
    setOff(n);
  };
  return (
    <>
      <style>{`@page { size: ${s.kind === "a4" ? "A4 portrait" : `${s.w}mm ${s.h}mm`}; margin: 0; }`}</style>
      <Card className="mb-5 print:hidden">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem_auto] sm:items-end">
          <Field label="Label size" htmlFor="stock">
            <select id="stock" value={stockKey} onChange={(e) => { setStock(e.target.value); setStart(1); }} className={inputClass}>
              {LABEL_STOCK.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
            </select>
          </Field>
          {per > 1 ? (
            <Field label="Start at label" htmlFor="start">
              <select id="start" value={start} onChange={(e) => setStart(Number(e.target.value))} className={inputClass}>
                {Array.from({ length: per }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
              </select>
            </Field>
          ) : <div className="max-sm:hidden" />}
          <Button type="button" variant="primary" disabled={!chosen.length} onClick={() => window.print()}>
            Print {chosen.length} label{chosen.length === 1 ? "" : "s"}
          </Button>
        </div>
        <p className="mt-3 text-[13px] text-muted">
          In the print window choose scale 100% and no margins. {per > 1 && "Start at a later label to use up a part-used sheet. "}Print one page and try a scan before you print the rest.
        </p>
        {labels.length > 1 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-[13px] font-medium text-brand-600 hover:text-brand-700">Choose which assets ({chosen.length} of {labels.length})</summary>
            <div className="mt-3 flex gap-2">
              <Button type="button" size="sm" onClick={() => setOff(new Set())}>Tick all</Button>
              <Button type="button" size="sm" onClick={() => setOff(new Set(labels.map((l) => l.id)))}>Untick all</Button>
            </div>
            <ul className="mt-2 max-h-72 overflow-y-auto rounded-md border border-line">
              {labels.map((l) => (
                <li key={l.id} className="border-b border-line last:border-b-0">
                  <label className="flex min-h-10 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-slate-50">
                    <input type="checkbox" checked={!off.has(l.id)} onChange={() => toggle(l.id)} className="h-4 w-4 shrink-0" />
                    <span className="min-w-0"><span className="font-mono text-brand-600">{l.code}</span> {l.name}<span className="block text-[13px] text-muted">{l.place}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
      <div className="label-sheets space-y-5 overflow-x-auto pb-2 print:space-y-0 print:overflow-visible print:pb-0">
        {sheets.map((cells, i) => (
          <div
            key={i}
            className="grid content-start overflow-hidden border border-line bg-white shadow-card print:break-after-page print:border-0 print:shadow-none print:last:break-after-auto"
            style={{
              boxSizing: "content-box",
              gridTemplateColumns: `repeat(${s.cols}, ${s.w}mm)`,
              gridAutoRows: mm(s.h),
              columnGap: mm(s.gapX),
              // A hair under the page height, so rounding never pushes out an empty page.
              ...(s.kind === "a4" ? { width: mm(210 - s.left), height: mm(296.5 - s.top), paddingTop: mm(s.top), paddingLeft: mm(s.left) } : { width: mm(s.w), height: mm(s.h - 0.2) }),
            }}
          >
            {cells.map((l, j) => (l ? <div key={l.id} className="outline-dashed outline-1 -outline-offset-1 outline-slate-200 print:outline-none"><Label l={l} s={s} /></div> : <div key={`skip-${j}`} />))}
          </div>
        ))}
      </div>
    </>
  );
}
