"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Maximize2, Minus, Pause, Play, Plus, RotateCcw, SkipForward, Ungroup, X } from "lucide-react";
import { addPartRecordAction, voidPartRecordAction } from "@/app/actions/lifecycle";
import { formatDate } from "@/lib/dates";
import { DRAWINGS } from "@/lib/part-shapes";
import { quantity } from "@/lib/domain";
import { fullName, headline, insideText, LIFE_SOURCES, needsAction, PART_STATE, partsSummary, statusLabel, worstFirst, yearsText } from "@/lib/parts";
import type { PartView } from "@/server/services/parts";
import { DialogForm } from "../dialog-form";
import { ConfirmAction, TextInput } from "../forms";
import { Badge, Field, LinkButton, cx, inputClass } from "../ui";
import { lookOf, PART_COLOR, PART_TONE, swatch, swatchOf } from "./part-look";
import type { Anchor, PartScene, Side, ViewMode } from "./scene";

const STEP_MS = 7000;
type Props = { asset: { id: string; code: string; name: string }; model: { key: string; name: string }; parts: PartView[]; today: string; canRecord: boolean; canVoid: boolean; canRaise: boolean };

/** An asset's parts in 3D, with what is past its standard life, worn or not usable, and why. */
export function PartsViewer({ asset, model, parts, today, canRecord, canVoid, canRaise }: Props) {
  const card = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<PartScene | null>(null);
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const lines = useRef(new Map<string, SVGPolylineElement>());
  const [ready, setReady] = useState<"loading" | "yes" | "no">("loading");
  const [mode, setMode] = useState<ViewMode>("hologram");
  const [side, setSide] = useState<Side>("front");
  const [apart, setApart] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [tour, setTour] = useState<{ step: number; playing: boolean } | null>(null);

  const number = useMemo(() => new Map(parts.flatMap((p, i) => [[p.key, `${i + 1}`], ...p.components.map((c, k) => [c.key, `${i + 1}.${k + 1}`])] as [string, string][])), [parts]);
  const ordered = useMemo(() => worstFirst(parts), [parts]);
  const stops = useMemo(() => (ordered.some(needsAction) ? ordered.filter(needsAction) : ordered), [ordered]);
  /** The part that is open, and what is picked: that part or one of its components. */
  const open = parts.find((p) => p.key === selected?.split(".")[0]) ?? null;
  const current = open && (open.components.find((c) => c.key === selected) ?? open);
  const labelled = open?.components.length ? open.components : parts;

  /* Labels are placed by hand on every frame, so React does not re-render while the drawing turns. */
  const place = useMemo(() => labelPlacer(labels, lines, host), []);
  const pick = useCallback((key: string | null, fly = true) => {
    setTour(null);
    setSelected(key);
    scene.current?.setTurning(false);
    scene.current?.select(key, fly);
  }, []);
  /** From the list, which sits under the drawing on a phone: bring the drawing back into view. */
  const pickFromList = (key: string) => {
    pick(key);
    if ((card.current?.getBoundingClientRect().top ?? 0) < 0) card.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const picker = useRef(pick);
  picker.current = pick;

  useEffect(() => {
    let gone = false;
    let made: PartScene | null = null;
    let seen: IntersectionObserver | null = null;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const wake = () => (document.hidden ? made?.stop() : made?.start());
    import("./scene")
      .then(({ PartScene }) => {
        if (gone || !host.current) return;
        made = new PartScene(host.current, DRAWINGS[model.key], calm, (a) => place(a, calm), (k) => picker.current(k, Boolean(k)));
        scene.current = made;
        // Draw only while the drawing is on screen, to spare phone batteries.
        seen = new IntersectionObserver(([e]) => (e.isIntersecting && !document.hidden ? made?.start() : made?.stop()));
        seen.observe(host.current);
        document.addEventListener("visibilitychange", wake);
        setReady("yes");
      })
      .catch(() => !gone && setReady("no"));
    return () => {
      gone = true;
      seen?.disconnect();
      document.removeEventListener("visibilitychange", wake);
      made?.dispose();
      scene.current = null;
    };
  }, [model.key, place]);

  useEffect(() => {
    if (ready === "yes") scene.current?.setLooks(Object.fromEntries(parts.flatMap((p) => [p, ...p.components]).map((p) => [p.key, lookOf(p)])));
  }, [parts, ready]);

  const show = (m: ViewMode, s: Side = side) => {
    setMode(m);
    setSide(s);
    if (m === "blueprint") setTour(null);
    scene.current?.setMode(m, s);
  };
  const spread = (on: boolean) => {
    setApart(on);
    scene.current?.setSpread(on);
  };

  const goTo = useCallback(
    (step: number, playing = true) => {
      setTour({ step, playing });
      // Goes straight to the component when that is what someone found to be bad.
      const { key } = headline(stops[step]);
      setSelected(key);
      scene.current?.setTurning(false);
      scene.current?.select(key, true);
    },
    [stops],
  );
  const startTour = () => {
    if (mode !== "hologram") show("hologram");
    if (!apart) {
      setApart(true);
      scene.current?.setSpread(true);
    }
    goTo(0);
  };
  const endTour = useCallback(() => {
    setTour(null);
    setSelected(null);
    scene.current?.select(null, true);
    scene.current?.setTurning(true);
  }, []);
  useEffect(() => {
    if (!tour?.playing) return;
    const t = setTimeout(() => (tour.step + 1 < stops.length ? goTo(tour.step + 1) : endTour()), STEP_MS);
    return () => clearTimeout(t);
  }, [tour, stops.length, goTo, endTour]);

  const reset = () => {
    setTour(null);
    setSelected(null);
    setApart(false);
    scene.current?.setSpread(false);
    scene.current?.select(null, true);
    scene.current?.setTurning(true);
  };

  const faded = (key: string) => Boolean(current && current !== open && selected !== key) || Boolean(open && !open.components.length && open.key !== key);

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_23rem]">
      <section ref={card} className="min-w-0 scroll-mt-20 overflow-hidden rounded-lg bg-brand-950 text-white shadow-card" aria-label={`3D drawing of ${asset.name}`}>
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 pt-4 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold">{model.name}</h2>
            <p className="text-[13px] text-white/70">Typical layout, not this unit&apos;s own drawing</p>
          </div>
          <Toggle value={mode} options={[["hologram", "Hologram"], ["blueprint", "Blueprint"]]} onChange={(m) => show(m)} label="Drawing style" />
        </header>

        <div ref={stage} className="relative mt-3 bg-brand-950">
          <div className="relative">
          <div
            className="relative h-[24rem] overflow-hidden sm:h-[36rem] in-fullscreen:h-[calc(100dvh-4rem)]"
            style={mode === "blueprint" ? { backgroundColor: "#0C3A4F", backgroundImage: "linear-gradient(#ffffff14 1px, transparent 1px), linear-gradient(90deg, #ffffff14 1px, transparent 1px), linear-gradient(#ffffff0a 1px, transparent 1px), linear-gradient(90deg, #ffffff0a 1px, transparent 1px)", backgroundSize: "100px 100px, 100px 100px, 20px 20px, 20px 20px" } : { backgroundImage: "radial-gradient(ellipse 70% 60% at 50% 55%, #0E4A49 0%, #072627 75%)" }}
          >
            <div ref={host} className="absolute inset-0" />
            {ready !== "yes" && (
              <p className="absolute inset-0 grid place-items-center px-8 text-center text-sm text-white/80">
                {ready === "loading" ? "Building the drawing…" : "This browser can't show 3D drawings. The part list has everything the drawing shows."}
              </p>
            )}
            <div className={cx("absolute inset-0 pointer-events-none", ready !== "yes" && "hidden")}>
              <svg className="absolute inset-0 h-full w-full" aria-hidden>
                {labelled.map((p) => (
                  <polyline key={p.key} ref={(e) => void (e ? lines.current.set(p.key, e) : lines.current.delete(p.key))} fill="none" stroke={PART_COLOR[headline(p).status]} strokeWidth={selected === p.key ? 1.75 : 1} opacity={faded(p.key) ? 0.15 : 0.6} />
                ))}
              </svg>
              {labelled.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  ref={(e) => void (e ? labels.current.set(p.key, e) : labels.current.delete(p.key))}
                  onClick={() => pick(selected === p.key && !tour ? p.parent : p.key)}
                  aria-pressed={selected === p.key}
                  title={`${p.name}: ${statusLabel(headline(p))}`}
                  className={cx("pointer-events-auto absolute left-0 top-0 flex min-h-7 items-center gap-1.5 rounded-md border px-2 py-0.5 text-left text-[13px] leading-tight transition-opacity", selected === p.key ? "border-white bg-white font-semibold text-ink" : "border-white/20 bg-brand-950/85 text-white hover:border-white/60", faded(p.key) && "opacity-55")}
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-[3px] border" style={swatchOf(headline(p))} aria-hidden />
                  <span className="tabular-nums">{number.get(p.key)}</span>
                  <span className="max-w-40 truncate max-sm:sr-only">{p.name}</span>
                </button>
              ))}
            </div>
            {open && !tour && (
              <button type="button" onClick={() => pick(null)} className="absolute left-1/2 top-2.5 inline-flex min-h-9 max-w-[70%] -translate-x-1/2 items-center gap-1.5 rounded-md bg-white/10 px-3 text-[13px] font-medium backdrop-blur-sm hover:bg-white/20 focus-visible:outline-white">
                <ArrowLeft size={15} className="shrink-0" aria-hidden /><span className="truncate">All parts</span>
              </button>
            )}
            {mode === "blueprint" && (
              <dl className="pointer-events-none absolute bottom-3 right-3 grid grid-cols-[auto_auto] border border-white/50 bg-[#0C3A4F] text-xs max-sm:hidden [&>*]:border-white/25 [&>*]:px-2 [&>*]:py-1 [&>dt]:text-white/70">
                <dt>Asset</dt><dd className="max-w-52 truncate">{asset.code} {asset.name}</dd>
                {open && <><dt className="border-t">Part</dt><dd className="max-w-52 truncate border-t">{open.name}</dd></>}
                <dt className="border-t">View</dt><dd className="border-t">{{ front: "Front", side: "Side", top: "Top" }[side]}, not to scale</dd>
                <dt className="border-t">Status on</dt><dd className="border-t">{formatDate(today)}</dd>
              </dl>
            )}
          </div>
          {tour && current && (
            <div className="p-3.5 sm:absolute sm:bottom-3 sm:left-1/2 sm:w-[34rem] sm:max-w-[calc(100%-1.5rem)] sm:-translate-x-1/2 sm:rounded-lg sm:bg-brand-950/90" aria-live="polite">
              <div className="mb-2.5 flex gap-1" aria-hidden>
                {stops.map((s, i) => (
                  <span key={s.key} className={cx("h-1 flex-1 rounded-full", i > tour.step && "bg-white/20")} style={i <= tour.step ? { background: PART_COLOR[headline(s).status] } : undefined} />
                ))}
              </div>
              <p className="font-semibold">
                {current === open ? current.name : fullName(open!.name, current.name)}: <span style={{ color: PART_COLOR[current.status] }}>{statusLabel(current).toLowerCase()}</span>
              </p>
              <p className="mt-1 text-[13px] leading-snug text-white/85">{current.why}</p>
              {current === open && insideText(open) && <p className="mt-1 text-[13px] leading-snug text-white/85">{insideText(open)}.</p>}
            </div>
          )}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-white/10 px-3 py-3 sm:px-5">
            {tour ? (
              <>
                <Tool onClick={() => (tour.playing ? setTour({ ...tour, playing: false }) : goTo(tour.step))} strong>{tour.playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}{tour.playing ? "Pause" : "Continue"}</Tool>
                <Tool onClick={() => (tour.step + 1 < stops.length ? goTo(tour.step + 1, tour.playing) : endTour())}><SkipForward size={16} aria-hidden />Next part</Tool>
                <Tool onClick={endTour}><X size={16} aria-hidden />Stop</Tool>
              </>
            ) : (
              <Tool onClick={startTour} strong disabled={ready !== "yes"}><Play size={16} aria-hidden />Play the tour</Tool>
            )}
            {!tour && <Tool onClick={() => spread(!apart)} pressed={apart}><Ungroup size={16} aria-hidden />Pull apart</Tool>}
            {mode === "blueprint" && <Toggle value={side} options={[["front", "Front"], ["side", "Side"], ["top", "Top"]]} onChange={(s) => show("blueprint", s)} label="View from" />}
            <span className="ml-auto flex gap-1">
              <Tool onClick={() => scene.current?.zoom(1.25)} name="Zoom in"><Plus size={16} aria-hidden /></Tool>
              <Tool onClick={() => scene.current?.zoom(0.8)} name="Zoom out"><Minus size={16} aria-hidden /></Tool>
              <Tool onClick={reset} name="Start again"><RotateCcw size={16} aria-hidden /></Tool>
              <span className="max-sm:hidden"><Tool onClick={() => (document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen?.())?.catch(() => undefined)} name="Full screen"><Maximize2 size={16} aria-hidden /></Tool></span>
            </span>
          </div>
        </div>

        <Key parts={parts} />
      </section>

      <aside className="min-w-0 rounded-lg border border-line bg-white shadow-card" aria-label="Parts">
        {current ? (
          <Detail key={current.key} part={current} owner={current === open ? null : open} number={number} asset={asset} today={today} canRecord={canRecord} canVoid={canVoid} canRaise={canRaise} onPick={(k) => (k ? pickFromList(k) : pick(null))} />
        ) : (
          <>
            <div className="px-5 pt-4">
              <h2 className="text-[15px] font-semibold">Parts, worst first</h2>
              <p className="mt-1 text-sm text-muted">{partsSummary(parts)}</p>
            </div>
            <ul className="mt-3 divide-y divide-line border-t border-line">
              {ordered.map((p) => (
                <li key={p.key}>
                  <button type="button" onClick={() => pickFromList(p.key)} className="block w-full px-5 py-3 text-left transition-colors hover:bg-brand-50/60">
                    <span className="flex items-center justify-between gap-3">
                      <span className="min-w-0 text-sm font-medium"><span className="mr-1.5 text-muted">{number.get(p.key)}</span>{p.name}</span>
                      <Badge tone={PART_TONE[headline(p).status]}>{statusLabel(headline(p))}</Badge>
                    </span>
                    <span className="mt-1 block text-[13px] text-muted">
                      {p.ageYears == null ? `Standard life ${yearsText(p.lifeYears)}` : `${p.ageYears} of ${yearsText(p.lifeYears)}`}
                      {p.evidence === "checked" ? `, checked ${formatDate(p.check!.doneOn)}` : ""}
                    </span>
                    {insideText(p) && <span className="mt-0.5 block text-[13px]">{insideText(p)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}

type DetailProps = Pick<Props, "asset" | "today" | "canRecord" | "canVoid" | "canRaise"> & { part: PartView; /** The part a component sits in. */ owner: PartView | null; number: Map<string, string>; onPick: (key: string | null) => void };
function Detail({ part: p, owner, number, asset, today, canRecord, canVoid, canRaise, onPick }: DetailProps) {
  const src = LIFE_SOURCES[p.source];
  const span = Math.max(1.15, p.lifeUsed ?? 0);
  return (
    <div className="p-5">
      <button type="button" onClick={() => onPick(owner?.key ?? null)} className="-ml-1 inline-flex min-h-8 items-center gap-1 rounded px-1 text-[13px] text-muted hover:text-ink"><ArrowLeft size={14} aria-hidden />{owner?.name ?? "All parts"}</button>
      <h2 className="mt-1 text-lg font-semibold leading-tight"><span className="mr-1.5 font-normal text-muted">{number.get(p.key)}</span>{p.name}</h2>
      {p.does && <p className="mt-1 text-sm text-muted">{p.does}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge tone={PART_TONE[p.status]}>{statusLabel(p)}</Badge>
        <span className="text-[13px] text-muted">{p.evidence === "checked" ? "Checked by a person" : p.evidence === "age" ? "Estimated from age" : "Not known"}</span>
      </div>
      <p className="mt-3 text-sm">{p.why}</p>

      {p.lifeUsed != null && !p.follows && (
        <div className="mt-4" role="img" aria-label={`${Math.round(p.lifeUsed * 100)}% of its ${p.interval ? "interval" : "standard life"} used`}>
          <div className="relative h-2.5 overflow-hidden rounded-full bg-slate-100">
            <span className={cx("absolute inset-y-0 left-0", p.overYears != null ? "bg-orange-500" : "bg-brand-500")} style={{ width: `${(p.lifeUsed / span) * 100}%` }} />
            <span className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${100 / span}%` }} />
          </div>
          <p className="mt-1.5 text-[13px] text-muted">{p.interval ? "Next test due" : "Standard life"} {p.overYears != null ? "ended" : "ends"} {formatDate(p.endsOn)}</p>
        </div>
      )}

      {p.components.length > 0 && (
        <div className="mt-4 border-t border-line pt-4">
          <h3 className="text-[13px] text-muted">Inside this part</h3>
          <ul className="-mx-2 mt-1.5">
            {p.components.map((c) => (
              <li key={c.key}>
                <button type="button" onClick={() => onPick(c.key)} className="flex min-h-9 w-full items-center gap-2 rounded px-2 text-left text-sm hover:bg-brand-50/60">
                  <span className="w-7 shrink-0 text-[13px] tabular-nums text-muted">{number.get(c.key)}</span>
                  <span className="min-w-0 flex-1">{c.name}{c.jobs.length > 0 && <span className="block text-[13px] text-muted">Named in {c.jobs.at(-1)!.number}. Was it replaced?</span>}</span>
                  {/* Most pieces have nothing of their own to say. Leaving them blank keeps the few that do in sight. */}
                  {!c.follows && <Badge tone={PART_TONE[c.status]}>{statusLabel(c)}</Badge>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <dl className="mt-4 space-y-3 border-t border-line pt-4 text-sm">
        <div><dt className="text-[13px] text-muted">What to look for</dt><dd>{p.look}</dd></div>
        <div><dt className="text-[13px] text-muted">If it fails</dt><dd>{p.risk}</dd></div>
        {!p.follows && <div>
          <dt className="text-[13px] text-muted">Where the {yearsText(p.standardYears)} comes from</dt>
          <dd>{src.url ? <a href={src.url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">{src.label}</a> : src.label}</dd>
        </div>}
      </dl>

      {(canRecord || canRaise) && (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
          {canRecord && <RecordDialog kind="check" part={p} assetId={asset.id} today={today} />}
          {canRecord && <RecordDialog kind="replacement" part={p} assetId={asset.id} today={today} />}
          {canRaise && <LinkButton href={`/work-orders/new?asset=${asset.id}&part=${p.key}`}>Raise a job</LinkButton>}
        </div>
      )}

      {p.spares && (p.spares.length > 0 || needsAction(p)) && (
        <div className="mt-4 border-t border-line pt-4 text-sm">
          <h3 className="text-[13px] text-muted">Spares in stock</h3>
          {p.spares.length ? (
            <ul className="mt-1.5 space-y-2">
              {p.spares.map((s) => (
                <li key={s.id} className="flex items-start justify-between gap-3">
                  <span className="min-w-0"><Link href={`/spare-parts/${s.id}`} className="text-brand-600 hover:underline">{s.name}</Link><span className="block text-[13px] text-muted">{s.store}</span></span>
                  {s.onHand > 0 ? <span className="shrink-0 text-right tabular-nums">{quantity(s.onHand, s.unit)}{s.short && <span className="block text-[13px] text-orange-700">Below minimum</span>}</span> : <Badge tone="red">None left</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1">No spare with this name is on the <Link href="/spare-parts" className="text-brand-600 hover:underline">spare parts list</Link>.</p>
          )}
        </div>
      )}

      {p.jobs.length > 0 && (
        <div className="mt-4 rounded-md bg-slate-50 p-3 text-sm">
          <p className="font-medium">These jobs name this part. Was it replaced?</p>
          <ul className="mt-2 space-y-2">
            {p.jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0"><Link href={`/work-orders/${j.id}`} className="text-brand-600 hover:underline">{j.number}</Link> {j.title}, {formatDate(j.on)}</span>
                {canRecord && <RecordDialog kind="replacement" part={p} assetId={asset.id} today={today} trigger="Yes, record it" from={j} />}
              </li>
            ))}
          </ul>
        </div>
      )}

      {p.history.length > 0 && (
        <div className="mt-4 border-t border-line pt-4">
          <h3 className="text-[13px] text-muted">Recorded on this part</h3>
          <ul className="mt-2 space-y-3 text-sm">
            {p.history.map((h) => (
              <li key={h.id} className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className={h.voidedAt ? "text-muted line-through" : "font-medium"}>{h.kind === "replacement" ? (p.interval ? "Tested or renewed" : "Replaced") : PART_STATE[h.state!]}, {formatDate(h.doneOn)}</p>
                  {h.notes && <p className={h.voidedAt ? "text-muted" : ""}>{h.notes}</p>}
                  <p className="text-[13px] text-muted">{[h.by, h.reference].filter(Boolean).join(", ")}</p>
                  {h.voidedAt && <p className="text-[13px] text-red-700">Voided: {h.voidReason}</p>}
                </div>
                {canVoid && !h.voidedAt && <ConfirmAction action={voidPartRecordAction} label="Void" variant="ghost" title="Void this part record?" body="It stays visible, struck through, with your reason. It no longer counts." confirmLabel="Void" reason hidden={{ id: h.id, assetId: asset.id }} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function RecordDialog({ kind, part, assetId, today, trigger, from }: { kind: "check" | "replacement"; part: PartView; assetId: string; today: string; trigger?: string; from?: { number: string; on: string } }) {
  const check = kind === "check";
  const renew = part.interval ? "Record a test or renewal" : "Record a replacement";
  return (
    <DialogForm trigger={trigger ?? (check ? "Record a check" : renew)} variant={check ? "primary" : "secondary"} title={`${part.name}: ${check ? "what did you find?" : part.interval ? "tested or renewed" : "replaced"}`} action={addPartRecordAction}>
      {(s) => (
        <div className="space-y-3">
          <input type="hidden" name="assetId" value={assetId} />
          <input type="hidden" name="partKey" value={part.key} />
          <input type="hidden" name="kind" value={kind} />
          {check && (
            <fieldset>
              <legend className="mb-1.5 text-[13px] font-medium text-slate-700">State of the part</legend>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {Object.entries(PART_STATE).map(([k, l]) => (
                  <label key={k} className="flex min-h-10 cursor-pointer items-center justify-center rounded-md border border-line px-2 text-center text-[13px] has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50 has-[:checked]:font-semibold has-[:checked]:text-brand-700 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-brand-100">
                    <input type="radio" name="state" value={k} className="sr-only" />
                    {l}
                  </label>
                ))}
              </div>
              {s.fieldErrors?.state && <p className="mt-1 text-xs text-red-700">{s.fieldErrors.state[0]}</p>}
              <p className="mt-1.5 text-xs text-muted">Look for: {part.look}</p>
            </fieldset>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput name="doneOn" label="Date" type="date" defaultValue={from?.on ?? today} max={today} state={s} />
            <TextInput name="doneBy" label={check ? "Checked by" : "Done by"} hint="If not you" state={s} />
          </div>
          <TextInput name="reference" label="Work order or report number" defaultValue={from?.number} state={s} />
          <Field label="Notes" htmlFor="partNotes" error={s.fieldErrors?.notes}>
            <textarea id="partNotes" name="notes" rows={2} className={inputClass} />
          </Field>
        </div>
      )}
    </DialogForm>
  );
}

/** Explains only what is on this drawing. */
function Key({ parts: all }: { parts: PartView[] }) {
  const parts = all.flatMap((p) => [p, ...p.components]);
  const has = (f: (p: PartView) => boolean) => parts.some(f);
  const rows: [boolean, string, "solid" | "striped" | "clear", string][] = [
    [has((p) => p.status === "not_usable"), PART_COLOR.not_usable, "solid", "Found not usable"],
    [has((p) => p.status === "poor"), PART_COLOR.poor, "solid", "Found poor"],
    [has((p) => p.status === "worn"), PART_COLOR.worn, "solid", "Found worn"],
    [has((p) => p.status === "good"), PART_COLOR.good, "solid", "Found good"],
    [has((p) => p.status === "past_life"), PART_COLOR.past_life, "striped", "Past standard life by age, not checked"],
    [has((p) => p.status === "due_soon"), PART_COLOR.due_soon, "striped", "Near end of life by age, not checked"],
    [has((p) => p.status === "within_life"), PART_COLOR.within_life, "clear", "Within standard life"],
    [has((p) => p.status === "unknown"), PART_COLOR.unknown, "clear", "Age unknown"],
  ];
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1.5 border-t border-white/10 px-4 py-3 text-[13px] text-white/80 sm:px-5" aria-label="What the colours mean">
      {rows.filter(([on]) => on).map(([, color, kind, text]) => (
        <li key={text} className="flex items-center gap-2"><span className="h-3 w-3 shrink-0 rounded-[3px] border" style={swatch(color, kind)} aria-hidden />{text}</li>
      ))}
    </ul>
  );
}

function Tool({ children, onClick, strong, pressed, name, disabled }: { children: ReactNode; onClick: () => void; strong?: boolean; pressed?: boolean; name?: string; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-pressed={pressed} aria-label={name} title={name} className={cx("inline-flex min-h-10 min-w-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-white disabled:opacity-50", strong || pressed ? "bg-white text-ink hover:bg-brand-100" : "bg-white/10 text-white hover:bg-white/20")}>
      {children}
    </button>
  );
}

function Toggle<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-md bg-white/10 p-0.5">
      {options.map(([k, l]) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} className={cx("min-h-9 rounded px-3 text-[13px] font-medium transition-colors focus-visible:outline-white", value === k ? "bg-white text-ink" : "text-white/85 hover:text-white")}>
          {l}
        </button>
      ))}
    </div>
  );
}

type RefMap<T> = { current: Map<string, T> };
/**
 * Puts the labels in two columns, left and right, each level with its part and never on top of another,
 * with a line to the part. Sides are chosen again only now and then, so labels do not jump as it turns.
 */
function labelPlacer(labels: RefMap<HTMLButtonElement>, lines: RefMap<SVGPolylineElement>, host: { current: HTMLDivElement | null }) {
  const at = new Map<string, { x: number; y: number }>();
  let left = new Set<string>();
  let chosen = 0;
  return (anchors: Anchor[], calm: boolean) => {
    const W = host.current?.clientWidth ?? 0;
    const H = host.current?.clientHeight ?? 0;
    if (!W || !anchors.length) return;
    const now = performance.now();
    if (calm || now - chosen > 1500 || !chosen) {
      chosen = now;
      left = new Set([...anchors].sort((a, b) => a.x - b.x).slice(0, Math.floor(anchors.length / 2)).map((a) => a.key));
    }
    for (const onLeft of [true, false]) {
      const col = anchors.filter((a) => left.has(a.key) === onLeft).sort((a, b) => a.y - b.y);
      const gap = Math.min(38, (H - 40) / Math.max(1, col.length));
      const ys = col.map((a) => Math.min(H - 34, Math.max(12, a.y - 14)));
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + gap);
      const over = Math.max(0, (ys.at(-1) ?? 0) - (H - 34));
      for (let i = ys.length - 1, max = H - 34; i >= 0 && over; i--, max -= gap) ys[i] = Math.min(ys[i], max);
      col.forEach((a, i) => {
        const el = labels.current.get(a.key);
        const line = lines.current.get(a.key);
        if (!el || !line) return;
        const want = { x: onLeft ? 10 : W - 10 - el.offsetWidth, y: ys[i] };
        const was = at.get(a.key);
        const k = calm || !was ? 1 : 0.14;
        const p = was ? { x: was.x + (want.x - was.x) * k, y: was.y + (want.y - was.y) * k } : want;
        at.set(a.key, p);
        el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
        const y = p.y + el.offsetHeight / 2;
        const x = onLeft ? p.x + el.offsetWidth : p.x;
        line.setAttribute("points", `${x},${y} ${x + (onLeft ? 14 : -14)},${y} ${a.x.toFixed(1)},${a.y.toFixed(1)}`);
      });
    }
  };
}
