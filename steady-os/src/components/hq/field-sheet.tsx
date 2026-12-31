"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronRight, ExternalLink, Phone, Search, X } from "lucide-react";
import { AskManagement } from "@/components/hq/actions";
import { NavIcon } from "@/components/shell/icons";
import { FLYRA } from "@/lib/nav/items";
import { cn } from "@/lib/ui/cn";

export type Gear = { id: string; slug: string; title: string; summary: string; category: string; model: string; specs: string[]; sizes: string[]; install: string[]; issues: string[] };
export type FieldFile = { slug: string; title: string; video: boolean; category: string; products: string[] };
type Show = "" | "identify" | "videos" | "manuals" | "contact";
/** What someone sees on the unit in front of them, and which systems that can be. */
const LOOK: [string, string[]][] = [["One tank and a salt tank", ["soft", "combo"]], ["Two tanks and a salt tank", ["dual", "complete", "well"]], ["One tank, no salt tank", ["carbon", "saltfree", "ph"]], ["A pump and a solution tank", ["iron"]], ["Under the sink, with a small tank", ["ro5"]], ["Under the sink, plugs in", ["ro7"]], ["A clear or blue cartridge housing", ["sed"]], ["A metal tube with a lamp", ["uv"]]];

const Item = ({ href, title, detail, icon }: { href: string; title: string; detail?: string; icon?: string }) => <li><Link href={href} className="flex min-h-14 items-center gap-3 py-2 text-[15.5px] hover:text-primary">{icon && <NavIcon name={icon} className="size-5 shrink-0 text-primary" />}<span className="min-w-0 flex-1">{title}{detail && <span className="block text-[13px] text-muted">{detail}</span>}</span><ChevronRight className="size-4 shrink-0 text-muted" /></Link></li>;
const Facts = ({ label, items }: { label: string; items: string[] }) => (items.length ? <div><h3 className="text-[13px] font-medium text-muted">{label}</h3><ul className="mt-0.5 space-y-0.5 text-[15px]">{items.map((x) => <li key={x}>{x}</li>)}</ul></div> : null);

/** For a plumber in someone's garage, on a phone. Everything loads at once, so nothing after the first screen needs a signal until a page is opened. */
export function FieldSheet({ gear, files, have, contacts, phone }: { gear: Gear[]; files: FieldFile[]; have: string[]; contacts: string; phone: string }) {
  const [id, setId] = useState(""), [show, setShow] = useState<Show>(""), [q, setQ] = useState("");
  const g = gear.find((x) => x.id === id), mine = files.filter((f) => !g || f.products.includes(g.id)), manuals = mine.filter((f) => f.category === "Manuals"), videos = mine.filter((f) => f.video), other = mine.filter((f) => !f.video && f.category !== "Manuals");
  const found = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return w.length ? gear.filter((x) => { const t = `${x.title} ${x.model} ${x.summary} ${x.category} ${files.filter((f) => f.products.includes(x.id)).map((f) => f.title).join(" ")}`.toLowerCase(); return w.every((y) => t.includes(y)); }) : gear; }, [q, gear, files]);
  const pick = (x: string) => { setId(x); setShow(""); setQ(""); scrollTo({ top: 0 }); };
  const go = (slug: string) => (have.includes(slug) ? `/item/${slug}` : null);
  const tiles: [string, string, string | (() => void) | null][] = [
    ["Identify my system", "Search", () => setShow("identify")], ["Installation videos", "Play", () => setShow("videos")], ["Find a manual", "BookOpen", () => setShow("manuals")], ["Tools and materials", "Wrench", go("tools-and-materials")],
    ["Site layouts", "MapPin", go("site-layouts")], ["Valve programming", "Settings", go("valve-programming")], ["Install checklist", "ListChecks", go("install-a-system")], ["Required photos", "Image", go("photograph-a-job")],
    ["Troubleshooting", "CircleHelp", go("troubleshoot-a-system")], ["Extra-work approval", "BadgeCheck", go("extra-work-approval")], ["Labor rates", "DollarSign", go("installer-labor-rates")], ["Contact support", "PhoneCall", () => setShow("contact")],
  ];
  const picker = <><div className="relative"><Search className="absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-primary" aria-hidden /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search equipment" placeholder="Name or model on the label" className="h-14 w-full rounded-xl border border-primary/40 bg-surface pl-11 pr-3 text-[16px] placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15" /></div>
    {found.length ? <ul className="mt-2 divide-y border-y">{found.map((x) => <li key={x.id}><button type="button" onClick={() => pick(x.id)} className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left text-[15.5px] hover:text-primary"><span>{x.title}<span className="block text-[13px] text-muted">{x.category}</span></span><ChevronRight className="size-4 shrink-0 text-muted" /></button></li>)}</ul> : <p className="mt-3 text-[15px]">{gear.length ? "No match. Send a photo of the label before you start." : "No equipment pages are published yet."}</p>}</>;
  const missing = (what: string, about: string) => <div className="space-y-3 rounded-xl border p-4"><p className="text-[15px]">No {what} for {about} yet. <strong className="font-medium">Don’t guess.</strong> Send a photo of the label or valve to {phone} and wait for an answer.</p><AskManagement question={`Missing ${what}: ${about}`} /></div>;
  const list = (l: FieldFile[], icon: string) => <ul className="divide-y border-y">{l.map((f) => <Item key={f.slug} href={`/item/${f.slug}`} title={f.title} detail={f.products.length && !g ? gear.filter((x) => f.products.includes(x.id)).map((x) => x.title).join(", ") : undefined} icon={icon} />)}</ul>;
  const title = { identify: "Identify my system", videos: "Installation videos", manuals: "Manuals", contact: "Contact support" };
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-[24px] font-semibold tracking-[-0.03em]">{show ? title[show] : g ? g.title : "Field sheet"}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-w-0 flex-1 basis-56"><span className="sr-only">My equipment</span><select value={id} onChange={(e) => { setId(e.target.value); setShow(""); }} className="h-12 w-full rounded-xl border bg-surface px-3 text-[16px]"><option value="">All equipment</option>{[...new Set(gear.map((x) => x.category))].map((c) => <optgroup key={c} label={c}>{gear.filter((x) => x.category === c).map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</optgroup>)}</select></label>
        {(show || id) && <button type="button" onClick={() => { setShow(""); setId(""); setQ(""); }} className="inline-flex h-12 items-center gap-1.5 rounded-xl border px-4 text-[15px]"><X className="size-4" /> Start over</button>}
      </div>
      {show === "identify" ? <div className="space-y-6">{picker}{!q && <div><h2 className="mb-2 text-[15px] font-semibold">No label? What do you see?</h2><ul className="divide-y border-y">{LOOK.map(([l, ids]) => [l, gear.filter((x) => ids.includes(x.id))] as const).filter(([, x]) => x.length).map(([l, xs]) => <li key={l} className="py-3"><p className="text-[15px]">{l}</p><div className="mt-1.5 flex flex-wrap gap-2">{xs.map((x) => <button key={x.id} type="button" onClick={() => pick(x.id)} className="min-h-11 rounded-lg border px-3 text-[14px] hover:border-primary hover:text-primary">{x.title}</button>)}</div></li>)}</ul><p className="mt-2 text-[14px] text-muted">This narrows it down. The label decides.</p></div>}</div>
        : show === "videos" ? (videos.length ? <>{list(videos, "Play")}<p className="text-[14px] text-muted">Partner videos show technique. The unit’s manual and local code come first.</p></> : missing("video", g?.title ?? "installs"))
        : show === "manuals" ? <>{manuals.length ? list(manuals, "BookOpen") : missing("manual", g?.title ?? "any equipment")}{other.length > 0 && <div><h2 className="mb-1 text-[15px] font-semibold">Brochures and forms, not manuals</h2>{list(other, "FileText")}</div>}</>
        : show === "contact" ? <div className="space-y-4"><a href={`tel:${phone.replace(/\D/g, "")}`} className="flex h-14 items-center justify-center gap-2 rounded-xl bg-primary text-[16px] font-medium text-primary-foreground"><Phone className="size-5" /> Call Steady, {phone}</a>{contacts && <div><h2 className="mb-1 text-[15px] font-semibold">At this location</h2><p className="whitespace-pre-wrap text-[15.5px] leading-relaxed">{contacts}</p></div>}{go("when-to-stop-and-call") && <ul className="divide-y border-y"><Item href="/item/when-to-stop-and-call" title="When to stop and call" icon="ShieldCheck" /></ul>}</div>
        : g ? <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2"><Facts label="Specifications" items={g.specs} /><Facts label="Sizes" items={g.sizes} /><Facts label="What it needs" items={g.install} /><Facts label="Common problems" items={g.issues} /></div>
          <div><h2 className="mb-1 text-[15px] font-semibold">Manual</h2>{manuals.length ? list(manuals, "BookOpen") : missing("manual", g.title)}</div>
          {videos.length > 0 && <div><h2 className="mb-1 text-[15px] font-semibold">Videos</h2>{list(videos, "Play")}</div>}{other.length > 0 && <div><h2 className="mb-1 text-[15px] font-semibold">Brochures</h2>{list(other, "FileText")}</div>}
          <ul className="divide-y border-y">{([["install-a-system", "Install checklist", "ListChecks"], ["valve-programming", "Valve programming", "Settings"], ["photograph-a-job", "Required photos", "Image"], ["troubleshoot-a-system", "Troubleshooting", "CircleHelp"]] as const).filter(([s]) => go(s)).map(([s, l, i]) => <Item key={s} href={`/item/${s}`} title={l} icon={i} />)}<Item href={`/item/${g.slug}`} title="Everything about this system" icon="Droplets" /></ul></div>
        : <><div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">{tiles.map(([l, icon, to]) => { const inner = <><NavIcon name={icon} className="size-6 text-primary" /><span className="text-[15px] font-medium leading-tight">{l}</span></>, box = "flex min-h-24 flex-col items-start justify-between gap-2 rounded-xl border p-3.5 text-left";
          return typeof to === "string" ? <Link key={l} href={to} className={cn(box, "hover:border-primary/50 hover:bg-surface-muted/50")}>{inner}</Link> : to ? <button key={l} type="button" onClick={to} className={cn(box, "hover:border-primary/50 hover:bg-surface-muted/50")}>{inner}</button> : <div key={l} className={cn(box, "opacity-60")}>{inner}<span className="text-[12.5px] text-muted">Not published yet</span></div>; })}</div>
          <a href={FLYRA} target="_blank" rel="noreferrer" className="flex h-14 items-center justify-center gap-2 rounded-xl border text-[16px] font-medium hover:border-primary/50"><ExternalLink className="size-5" /> Open Flyra for job details</a>{have.includes("installer-academy") && <p className="text-center text-[14px]"><Link href="/learn/installer-academy" className="text-primary hover:underline">Installer onboarding</Link></p>}</>}
    </div>
  );
}
