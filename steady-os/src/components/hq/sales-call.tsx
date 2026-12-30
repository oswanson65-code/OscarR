"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import { ArrowLeft, ArrowRight, Copy, GraduationCap, RotateCcw, Search, X } from "lucide-react";
import { Badge, Input, Label, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { OUTCOMES, recommend, type Call } from "@/lib/hq/recommend";
import type { Data, Status } from "@/lib/hq/types";
import { LAB, TOWNS } from "@/lib/hq/water";
import { cn } from "@/lib/ui/cn";

export type Answer = { id: string; slug: string; title: string; data: Data; status: Status; related: { slug: string; title: string }[] | null };
export type Price = { id: string; name: string; description: string | null; category: string | null; price: number };
type Script = { title: string; body: string; status: Status; slug: string };
type Product = { slug: string; title: string; explain: string; status: Status; specs: string[]; best: string; limits: string[]; install: string[]; upkeep: string[]; category: string };
type State = Call & { step: string; name: string; words: string; picked: string[]; reviewed?: boolean };

const STEPS = [["open", "Open"], ["discover", "Discover"], ["water", "Water"], ["home", "Home"], ["fit", "Recommend"], ["price", "Price"], ["close", "Next step"], ["after", "Follow up"]] as const;
const WANT = { city: [["taste", "Chlorine taste or smell"], ["spots", "Spots or scale"], ["drink", "Better drinking water"], ["grit", "Grit or cloudy water"]], well: [["iron", "Orange, brown or black stains"], ["sulfur", "Rotten-egg smell"], ["spots", "Spots or scale"], ["ph", "Blue-green stains"], ["grit", "Grit or cloudy water"], ["drink", "Better drinking water"]] } as const;
const HAVE = [["softener", "Softener"], ["carbon", "Carbon filter"], ["ro", "Reverse osmosis"], ["other", "Something else"]] as const;
const KEY = "steady.call", FRESH: State = { step: "open", name: "", words: "", picked: [], hardUnit: "grains" };

const Chip = ({ on, children, onClick }: { on: boolean; children: React.ReactNode; onClick: () => void }) => <button type="button" aria-pressed={on} onClick={onClick} className={cn("min-h-11 rounded-lg border px-3.5 text-[14px]", on ? "border-primary bg-primary-soft font-medium text-primary" : "hover:bg-surface-muted")}>{children}</button>;
function Pick<T extends string>({ label, value, options, set }: { label: string; value: T | undefined; options: readonly (readonly [T, string])[]; set: (v: T) => void }) {
  return <fieldset><legend className="mb-1.5 text-[14px] font-medium">{label}</legend><div className="flex flex-wrap gap-2">{options.map(([v, l]) => <Chip key={v} on={value === v} onClick={() => set(v)}>{l}</Chip>)}</div></fieldset>;
}
const Field = ({ id, label, children }: { id: string; label: string; children: React.ReactNode }) => <div className="flex min-w-0 flex-col gap-1"><Label htmlFor={id}>{label}</Label>{children}</div>;
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n % 1 ? 2 : 0 });

/** The words for one part of the call, from the library, so changing the document changes the call. */
function Say({ s, name, rep, edit }: { s?: Script; name: string; rep: string; edit: boolean }) {
  if (!s) return <p className="border-l-2 pl-4 text-[14px] text-muted">The words for this part haven’t been approved yet. Ask your manager.</p>;
  return (
    <div className="border-l-2 border-primary pl-4"><div className="prose-steady text-[16.5px] leading-relaxed"><ReactMarkdown>{s.body.replaceAll("{name}", name || "[name]").replaceAll("{rep}", rep || "[you]")}</ReactMarkdown></div>
      {(s.status !== "approved" || edit) && <p className="mt-2 flex items-center gap-2 text-[12.5px] text-muted">{s.status !== "approved" && <Badge tone="warning">Not approved yet</Badge>}{edit && <Link href={`/item/${s.slug}/edit`} className="text-primary hover:underline">Change these words</Link>}</p>}</div>
  );
}

const STOP = new Set("a an the is it i to my of that this you your do does can and or in for me we be are on have want need with get".split(" "));
const words = (s: string) => s.toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));
/** Finds the answer in the browser, so it appears as fast as the rep types. */
export function matchAnswers(list: Answer[], q: string): Answer[] {
  const w = words(q), full = q.toLowerCase().replace(/[’']/g, "").trim();
  if (full.length < 2) return [];
  return list.map((a) => {
    const title = a.title.toLowerCase().replace(/[’']/g, ""), t = words(a.title), k = words((a.data.keywords ?? []).join(" ")), rest = words(`${a.data.concern ?? ""} ${a.data.say ?? ""}`);
    const hit = (x: string, set: string[]) => set.some((y) => y === x || (x.length > 3 && y.startsWith(x)) || (y.length > 3 && x.startsWith(y)));
    return { a, n: (title.includes(full) ? 6 : 0) + w.reduce((s, x) => s + (hit(x, t) ? 3 : hit(x, k) ? 2.5 : hit(x, rest) ? 0.5 : 0), 0) };
  }).filter((x) => x.n >= Math.min(2, w.length || 1)).sort((x, y) => y.n - x.n).slice(0, 6).map((x) => x.a);
}

function AnswerCard({ a, onClose }: { a: Answer; onClose: () => void }) {
  const d = a.data;
  return (
    <article aria-label={a.title} className="space-y-3 rounded-xl border border-primary/40 p-4">
      <div className="flex items-start justify-between gap-3"><h3 className="text-[15px] font-semibold">“{a.title}”</h3><button onClick={onClose} aria-label="Close this answer" className="-m-2 grid size-10 shrink-0 place-items-center text-muted hover:text-foreground"><X className="size-4" /></button></div>
      {d.say && <p className="text-[16.5px] leading-relaxed">{d.say}</p>}
      <dl className="space-y-2 text-[14px]">{([["Then ask", d.ask], ["Next step", d.next], ["They may be worried about", d.concern], ["Don’t say", d.avoid]] as const).map(([l, v]) => v && <div key={l}><dt className="text-[12.5px] text-muted">{l}</dt><dd>{v}</dd></div>)}</dl>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]"><Badge tone={a.status === "approved" ? "success" : "warning"}>{a.status === "approved" ? "Approved" : "Not approved yet"}</Badge>{a.related?.map((r) => <Link key={r.slug} href={`/item/${r.slug}`} className="text-primary hover:underline">{r.title}</Link>)}<Link href={`/item/${a.slug}`} className="text-primary hover:underline">Full page</Link></p>
    </article>
  );
}

function Objections({ answers }: { answers: Answer[] }) {
  const [q, setQ] = useState(""), [open, setOpen] = useState<string | null>(null);
  const found = useMemo(() => matchAnswers(answers, q), [answers, q]), top = answers.filter((a) => a.data.order).sort((a, b) => a.data.order! - b.data.order!).slice(0, 8);
  const shown = answers.find((a) => a.id === open), list = q.trim().length > 1 ? found : top;
  return (
    <section aria-label="What did they say" className="space-y-3">
      <div className="relative"><Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-primary" aria-hidden /><input type="search" value={q} onChange={(e) => { setQ(e.target.value); setOpen(null); }} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) setOpen(list[0].id); }} aria-label="What did they say?" placeholder="What did they say?" className="h-12 w-full rounded-xl border border-primary/40 bg-surface pl-10 pr-3 text-[15px] placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15" /></div>
      {shown ? <AnswerCard a={shown} onClose={() => setOpen(null)} /> : list.length ? <ul className="divide-y border-y">{list.map((a) => <li key={a.id}><button onClick={() => setOpen(a.id)} className="flex min-h-11 w-full items-center justify-between gap-2 py-1.5 text-left text-[14px] hover:text-primary">{a.title}{a.status !== "approved" && <Badge tone="warning">Draft</Badge>}</button></li>)}</ul>
        : q.trim().length > 1 ? <p className="text-[14px] text-muted">No answer for that yet. Tell them you’ll find out and call back. <Link href={`/ask?q=${encodeURIComponent(q)}`} className="text-primary hover:underline">Ask management</Link></p> : <p className="text-[14px] text-muted">No approved answers yet.</p>}
    </section>
  );
}

export function SalesCall({ answers, scripts, products, prices, rep, edit, start }: { answers: Answer[]; scripts: Record<string, Script>; products: Record<string, Product>; prices: Price[] | null; rep: string; edit: boolean; start?: string }) {
  const [c, setC] = useState<State>(FRESH), [ready, setReady] = useState(false);
  // The call lives in this browser tab, so a rep can open a lesson and come back to the same place. Customers stay in Flyra.
  useEffect(() => {
    let old: Partial<State> = {};
    try { old = JSON.parse(sessionStorage.getItem(KEY) ?? "{}"); } catch { /* start fresh */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setC({ ...FRESH, ...old, ...(STEPS.some(([s]) => s === start) && { step: start }) }); setReady(true);
  }, [start]);
  useEffect(() => { if (ready) sessionStorage.setItem(KEY, JSON.stringify(c)); }, [c, ready]);
  const set = (v: Partial<State>) => setC((x) => ({ ...x, ...v })), flip = (k: "want" | "have", v: string) => set({ [k]: c[k]?.includes(v) ? c[k]!.filter((x) => x !== v) : [...(c[k] ?? []), v] });
  const at = STEPS.findIndex(([s]) => s === c.step), r = recommend(c), out = OUTCOMES[r.outcome], town = TOWNS.find((t) => t.n === c.town), say = (slug: string) => <Say s={scripts[slug]} name={c.name} rep={rep} edit={edit} />;
  const names = (id: string) => products[id]?.title ?? id;
  const priced = (prices ?? []).filter((p) => c.picked.includes(p.id));
  const copy = async () => {
    const t = [c.name && `Customer: ${c.name}`, c.src && `Water: ${c.src === "city" ? `city${c.town ? `, ${c.town}` : ""}` : "well"}`, c.want?.length && `Wants: ${c.want.map((w) => [...WANT.city, ...WANT.well].find(([k]) => k === w)?.[1]).join(", ")}`, c.have?.length && `Has now: ${c.have.map((h) => HAVE.find(([k]) => k === h)?.[1]).join(", ")}`,
      (c.people || c.baths) && `Home: ${c.people || "?"} people, ${c.baths || "?"} bathrooms`, c.words && `In their words: ${c.words}`, `Outcome: ${out.label}`, r.items.length && `Equipment: ${r.items.map((i) => names(i.id)).join(", ")}`, r.missing.length && `Still needed: ${r.missing.join("; ")}`].filter(Boolean).join("\n");
    try { await navigator.clipboard.writeText(t); toast("Copied. Paste it into the customer in Flyra."); } catch { toast("Your browser blocked copying. Select the text and copy it yourself.", "error"); }
  };

  const steps: Record<string, React.ReactNode> = {
    open: <><Field id="c-name" label="Their first name"><Input id="c-name" value={c.name} onChange={(e) => set({ name: e.target.value })} className="max-w-xs" autoComplete="off" /></Field>{say("call-open")}</>,
    discover: <>{say("call-discover")}<Field id="c-words" label="What they told you, in their words"><Textarea id="c-words" rows={3} value={c.words} onChange={(e) => set({ words: e.target.value })} /></Field>
      <fieldset><legend className="mb-1.5 text-[14px] font-medium">What do they have now?</legend><div className="flex flex-wrap gap-2"><Chip on={!c.have?.length} onClick={() => set({ have: [], oldAge: "", oldWorks: "" })}>Nothing</Chip>{HAVE.map(([v, l]) => <Chip key={v} on={!!c.have?.includes(v)} onClick={() => flip("have", v)}>{l}</Chip>)}</div></fieldset>
      {!!c.have?.length && <div className="space-y-4 rounded-xl border p-4"><h3 className="text-[15px] font-semibold">Replacing what they have</h3>{say("call-replace")}
        <Pick label="How old is it?" value={c.oldAge} set={(oldAge) => set({ oldAge })} options={[["under5", "Under 5 years"], ["5to10", "5 to 10"], ["over10", "Over 10"], ["unknown", "They don’t know"]]} /><Pick label="Does it still work?" value={c.oldWorks} set={(oldWorks) => set({ oldWorks })} options={[["yes", "Yes"], ["no", "No"], ["unsure", "Not sure"]]} /></div>}</>,
    water: <><Pick label="Where does their water come from?" value={c.src} set={(src) => set({ src, want: [] })} options={[["city", "City"], ["well", "Well"]]} />
      {c.src && <fieldset><legend className="mb-1.5 text-[14px] font-medium">What’s bothering them?</legend><div className="flex flex-wrap gap-2">{WANT[c.src].map(([v, l]) => <Chip key={v} on={!!c.want?.includes(v)} onClick={() => flip("want", v)}>{l}</Chip>)}</div></fieldset>}
      {c.src === "city" && <>{say("call-city")}<div className="grid gap-4 sm:grid-cols-2"><Field id="c-town" label="Town"><Select id="c-town" value={c.town ?? ""} onChange={(e) => set({ town: e.target.value, confirmed: false, dis: "" })}><option value="">Choose</option>{TOWNS.map((t) => <option key={t.n}>{t.n}</option>)}</Select></Field>
        <Field id="c-hard" label="Hardness tested at the home"><div className="flex gap-2"><Input id="c-hard" inputMode="decimal" value={c.hard ?? ""} onChange={(e) => set({ hard: e.target.value })} placeholder="Not tested" /><Select aria-label="Unit" value={c.hardUnit} onChange={(e) => set({ hardUnit: e.target.value as "grains" })}><option value="grains">grains</option><option value="ppm">ppm</option></Select></div></Field></div>
        {town && <div className="space-y-2 border-y py-3 text-[14px]"><p>{town.sup ? <><strong>{town.sup}</strong> supplies most of {town.n}. {town.ppm ? `It reports ${town.ppm} ppm on average, about ${(town.ppm / 17.1).toFixed(1)} grains.` : "It doesn’t publish a hardness figure."} {town.dis && `Treated with ${town.dis.toLowerCase()}.`} <span className="text-muted">{town.src}</span></> : "There’s no single supplier here."} {town.note}</p><label className="flex min-h-11 items-center gap-2.5"><input type="checkbox" className="size-5" checked={!!c.confirmed} onChange={(e) => set({ confirmed: e.target.checked })} /> {town.sup ? `They confirmed the bill comes from ${town.sup}` : "I know who sends their water bill"}</label></div>}</>}
      {c.src === "well" && <>{say("call-well")}<div className="grid grid-cols-2 gap-3 sm:grid-cols-3"><Field id="l-date" label="Lab report date"><Input id="l-date" type="date" value={c.labDate ?? ""} onChange={(e) => set({ labDate: e.target.value })} /></Field>
        {LAB.map(([k, l, u]) => <Field key={k} id={`l-${k}`} label={`${l}${u && ` (${k === "hard" ? c.hardUnit : u})`}`}><Input id={`l-${k}`} inputMode="decimal" value={(k === "hard" ? c.hard : c.lab?.[k]) ?? ""} onChange={(e) => (k === "hard" ? set({ hard: e.target.value }) : set({ lab: { ...c.lab, [k]: e.target.value } }))} /></Field>)}
        <Field id="l-coli" label="Coliform bacteria"><Select id="l-coli" value={c.coli ?? ""} onChange={(e) => set({ coli: e.target.value as "" })}><option value="">No result</option><option value="absent">Absent</option><option value="present">Present</option></Select></Field></div>
        {c.want?.includes("sulfur") && <Pick label="Which water smells?" value={c.smell} set={(smell) => set({ smell })} options={[["all", "All of it"], ["hot", "Hot only"]]} />}</>}</>,
    home: <><div className="grid max-w-sm grid-cols-2 gap-3"><Field id="h-people" label="People"><Input id="h-people" inputMode="numeric" value={c.people ?? ""} onChange={(e) => set({ people: e.target.value })} /></Field><Field id="h-baths" label="Bathrooms"><Input id="h-baths" inputMode="numeric" value={c.baths ?? ""} onChange={(e) => set({ baths: e.target.value })} /></Field></div>
      <Pick label="Is there a drain near the main water line?" value={c.drain} set={(drain) => set({ drain })} options={[["yes", "Yes"], ["no", "No"]]} /><Pick label="Is there an outlet near it?" value={c.power} set={(power) => set({ power })} options={[["yes", "Yes"], ["no", "No"]]} /><Pick label="How much room is there?" value={c.space} set={(space) => set({ space })} options={[["two", "Two tanks"], ["one", "One tank"]]} />
      {c.want?.includes("drink") && <><Pick label="Room under the kitchen sink?" value={c.sink} set={(sink) => set({ sink })} options={[["room", "Yes"], ["tight", "Tight"]]} />{c.sink === "tight" && <Pick label="Is there an outlet under the sink?" value={c.sinkPower} set={(sinkPower) => set({ sinkPower })} options={[["yes", "Yes"], ["no", "No"]]} />}</>}
      <p className="text-[14px] text-muted">Ask them to text you a photo of the main line, the drain and the outlet. The plumber needs it before the install.</p></>,
    fit: <><div role="status"><Badge tone={out.tone} className="text-[13px]">{out.label}</Badge></div>
      {r.missing.length > 0 && <div><h3 className="mb-1 text-[14px] font-medium">Find out first</h3><ul className="list-disc space-y-1 pl-5 text-[15px]">{r.missing.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      {r.items.length > 0 && <div><h3 className="mb-1 text-[14px] font-medium">{r.outcome === "ready" ? "Recommend" : "What it points to so far. Don’t quote it yet."}</h3><ul className="divide-y border-y">{r.items.map((i) => <li key={i.id} className="py-3"><Link href={products[i.id] ? `/item/${products[i.id].slug}` : "/library?kind=product"} className="text-[15px] font-semibold text-primary hover:underline">{names(i.id)}</Link><p className="text-[14px]">{i.why}</p>{products[i.id]?.explain && <p className="mt-1 text-[14px] text-muted">Say: {products[i.id].explain}</p>}</li>)}</ul></div>}
      {r.status === "none" && r.outcome === "ready" && <p className="text-[15px]">From what you know, they don’t need equipment. Tell them that.</p>}
      {r.skip.map(([t, w]) => <p key={t} className="text-[14px]"><strong>No {t.toLowerCase()}.</strong> {w}</p>)}
      {r.checks.length > 0 && <div><h3 className="mb-1 text-[14px] font-medium">Check</h3><ul className="list-disc space-y-1 pl-5 text-[14px]">{r.checks.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      {r.facts.length > 0 && <div><h3 className="mb-1 text-[14px] font-medium">Based on</h3><ul className="space-y-1 text-[14px] text-muted">{r.facts.map((m) => <li key={m}>{m}</li>)}</ul></div>}
      <Compare products={products} chosen={r.items.map((i) => i.id)} /></>,
    price: r.outcome === "testing" || r.outcome === "info" || r.stop ? <div className="space-y-3"><p className="border-l-2 border-warning pl-4 text-[15px]">{out.label}. No price yet. Tell them what you need to find out, and why.</p>{r.missing.length > 0 && <ul className="list-disc space-y-1 pl-5 text-[14.5px]">{r.missing.map((m) => <li key={m}>{m}</li>)}</ul>}</div>
      : r.outcome === "review" && !c.reviewed ? <div className="space-y-3"><p className="border-l-2 border-warning pl-4 text-[15px]">{out.label}. Tell them you’ll confirm it and call back with the price.</p><label className="flex min-h-11 items-center gap-2.5 text-[14.5px]"><input type="checkbox" className="size-5" checked={false} onChange={() => set({ reviewed: true })} /> My manager has reviewed this home and approved the system</label></div>
      : <>{say("call-price")}
      {prices === null ? <p className="text-[14px] text-muted">Your role doesn’t include prices. Ask your manager.</p> : prices.length === 0 ? <p className="text-[14px] text-muted">No approved prices have been added yet. Ask Oscar before you quote.</p> : <div><ul className="divide-y border-y">{prices.map((p) => <li key={p.id}><label className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5 text-[14.5px]"><input type="checkbox" className="size-5" checked={c.picked.includes(p.id)} onChange={() => set({ picked: c.picked.includes(p.id) ? c.picked.filter((x) => x !== p.id) : [...c.picked, p.id] })} /><span className="min-w-0 flex-1">{p.name}</span><span className="tabular">{usd(p.price)}</span></label></li>)}</ul>
        {priced.length > 0 && <p className="flex justify-between py-3 text-[16px] font-semibold"><span>Total before tax</span><span className="tabular">{usd(priced.reduce((s, p) => s + p.price, 0))}</span></p>}<p className="text-[13px] text-muted">From the price book. Write the estimate itself in Flyra.</p></div>}</>,
    close: say("call-close"), after: <>{say("call-after")}<Button variant="secondary" onClick={() => void copy()}><Copy /> Copy the call notes</Button></>,
  };
  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h1 className="text-[22px] font-semibold tracking-[-0.02em]">Sales call{c.name && ` with ${c.name}`}</h1>
        <div className="flex gap-2"><Button asChild variant="secondary" size="sm"><Link href="/learn/sales-representative"><GraduationCap /> Learn mode</Link></Button><Button variant="ghost" size="sm" onClick={() => setC(FRESH)}><RotateCcw /> New call</Button></div></div>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <aside className="lg:order-2 lg:sticky lg:top-20 lg:self-start"><Objections answers={answers} /></aside>
        <div className="min-w-0">
          <nav aria-label="Parts of the call" className="-mx-4 mb-5 flex overflow-x-auto border-b px-4 md:mx-0 md:px-0">{STEPS.map(([s, l]) => <button key={s} aria-current={c.step === s ? "step" : undefined} onClick={() => set({ step: s })} className={cn("-mb-px h-11 shrink-0 border-b-2 px-2.5 text-[14px]", c.step === s ? "border-primary font-medium text-primary" : "border-transparent text-muted hover:text-foreground")}>{l}</button>)}</nav>
          <div className="space-y-5">{steps[c.step]}</div>
          <div className="mt-7 flex justify-between gap-2">{at > 0 ? <Button variant="secondary" onClick={() => set({ step: STEPS[at - 1][0] })}><ArrowLeft /> {STEPS[at - 1][1]}</Button> : <span />}{at < STEPS.length - 1 && <Button onClick={() => set({ step: STEPS[at + 1][0] })}>{STEPS[at + 1][1]} <ArrowRight /></Button>}</div>
        </div>
      </div>
    </div>
  );
}

function Compare({ products, chosen }: { products: Record<string, Product>; chosen: string[] }) {
  const ids = Object.keys(products), [pick, setPick] = useState<string[] | null>(null);
  if (ids.length < 2) return null;
  const two = pick ?? [...chosen, ...ids.filter((i) => !chosen.includes(i))].slice(0, 2);
  return (
    <details className="rounded-xl border"><summary className="flex min-h-12 cursor-pointer items-center px-4 text-[14px] font-medium">Compare two products</summary>
      <div className="grid grid-cols-2 gap-4 border-t p-4">{two.map((id, n) => { const p = products[id]; return (
        <div key={n} className="min-w-0 space-y-3 text-[13.5px]"><Select aria-label={`Product ${n + 1}`} value={id} className="w-full" onChange={(e) => setPick(two.map((x, k) => (k === n ? e.target.value : x)))}>{ids.map((i) => <option key={i} value={i}>{products[i].title}</option>)}</Select>
          {([["Use it for", [p.best]], ["Limits", p.limits], ["Specifications", p.specs], ["Install needs", p.install], ["Maintenance", p.upkeep]] as [string, string[]][]).map(([l, v]) => v.filter(Boolean).length > 0 && <div key={l}><h4 className="text-[12.5px] text-muted">{l}</h4><ul className="space-y-0.5">{v.map((x) => <li key={x}>{x}</li>)}</ul></div>)}</div>); })}</div></details>
  );
}
