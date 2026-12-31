"use client";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Copy, Mail, MessageSquareText, UserPlus } from "lucide-react";
import { Badge, Input, Label, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useRun } from "@/components/backoffice/use-run";
import { Bar } from "@/components/hq/parts";
import { cancelInvite, changePerson, copyPlace, invitePerson, newPlace, renewInvite, resetLink, restartCourse, savePlace, setActive, type AccessInput, type PersonInput, type PlaceInput } from "@/app/(app)/people/actions";
import { EXTRAS, HIRE_ROLES, ROLE_LABELS, type Extra, type Role } from "@/lib/auth/permissions";

type Named = { id: string; name: string };
const F = ({ id, label, children, hint }: { id: string; label: string; children: React.ReactNode; hint?: string }) => <div className="flex min-w-0 flex-col gap-1"><Label htmlFor={id}>{label}</Label>{children}{hint && <p className="text-[12.5px] text-muted">{hint}</p>}</div>;

/** The link, and the quickest ways to get it to someone. Email and text open the sender's own app, so nothing goes out by itself. */
function SendLink({ link, email, phone, name }: { link: string; email?: string; phone?: string; name?: string }) {
  const hi = `${name ? `Hi ${name}, ` : ""}here’s your personal link to Steady HQ, with your training and everything you need. It works once and lasts 7 days: ${link}`;
  return (
    <div className="space-y-3">
      <Input readOnly aria-label="Invitation link" value={link} onFocus={(e) => e.target.select()} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => navigator.clipboard.writeText(link).then(() => toast("Link copied"), () => toast("Select the link and copy it", "error"))}><Copy /> Copy link</Button>
        <Button asChild variant="secondary"><a href={`mailto:${email ?? ""}?subject=${encodeURIComponent("Your Steady HQ link")}&body=${encodeURIComponent(hi)}`}><Mail /> Email it</a></Button>
        <Button asChild variant="secondary"><a href={`sms:${(phone ?? "").replace(/[^\d+]/g, "")}?&body=${encodeURIComponent(hi)}`}><MessageSquareText /> Text it</a></Button>
      </div>
      <p className="text-[13px] text-muted">Anyone with this link can open their account, so send it only to them. You won’t be able to see it again, but you can make a new one.</p>
    </div>
  );
}

function AccessFields<T extends AccessInput>({ v, set, places, people, give }: { v: T; set: (v: Partial<AccessInput>) => void; places: Named[]; people: Named[]; give: Role[] }) {
  const roles = HIRE_ROLES.filter(([r]) => give.includes(r)), known = roles.some(([r]) => r === v.role), everywhere = give.includes("executive_admin") || give.includes("general_manager");
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <F id="p-role" label="Role" hint={HIRE_ROLES.find(([r]) => r === v.role)?.[1]}><Select id="p-role" value={v.role} onChange={(e) => set({ role: e.target.value as Role })}>{!known && <option value={v.role}>{ROLE_LABELS[v.role]}</option>}{roles.map(([r]) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></F>
        <F id="p-loc" label="Location"><Select id="p-loc" value={v.location_id} onChange={(e) => set({ location_id: e.target.value })}>{places.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}{everywhere && <option value="">All locations</option>}</Select></F>
      </div>
      <details className="rounded-xl border px-4 py-1" open={v.role === "employee" || undefined}>
        <summary className="flex min-h-10 cursor-pointer items-center text-[14px] font-medium">More options</summary>
        <div className="space-y-3 pb-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <F id="p-title" label="Job title"><Input id="p-title" value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder={ROLE_LABELS[v.role]} /></F>
            <F id="p-phone" label="Phone"><Input id="p-phone" type="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} /></F>
            <F id="p-boss" label="Manager"><Select id="p-boss" value={v.manager_id} onChange={(e) => set({ manager_id: e.target.value })}><option value="">Not set</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></F>
            <F id="p-start" label="Start date"><Input id="p-start" type="date" value={v.started_on} onChange={(e) => set({ started_on: e.target.value })} /></F>
            <F id="p-until" label="Access ends after"><Input id="p-until" type="date" value={v.access_until} onChange={(e) => set({ access_until: e.target.value })} /></F>
          </div>
          <fieldset><legend className="mb-1 text-[13px] font-medium">Extra permissions</legend>{(Object.keys(EXTRAS) as Extra[]).filter((x) => everywhere || x === "hq.edit").map((x) => <label key={x} className="flex min-h-9 items-center gap-2 text-[14px]"><input type="checkbox" className="size-4" checked={!!v.extra?.includes(x)} onChange={(e) => set({ extra: e.target.checked ? [...(v.extra ?? []), x] : v.extra!.filter((y) => y !== x) })} /> {EXTRAS[x]}</label>)}</fieldset>
        </div>
      </details>
    </>
  );
}

export function AddPerson({ places, here, people, courses, give, start = false }: { places: Named[]; here: string; people: Named[]; courses: { id: string; title: string }[]; give: Role[]; start?: boolean }) {
  const fresh: PersonInput = { first: "", last: "", email: "", role: "subcontractor", location_id: here, extra: [], title: "", phone: "", manager_id: "", started_on: "", access_until: "", course_id: "" };
  const [open, setOpen] = useState(start), [v, setV] = useState(fresh), [link, setLink] = useState<string | null>(null), [pending, go] = useTransition();
  const set = (x: Partial<PersonInput>) => setV((o) => ({ ...o, ...x }));
  const send = () => go(async () => { const r = await invitePerson(v); if (!r.ok) return toast(r.error, "error"); toast(r.message); if (r.link) setLink(r.link); else setOpen(false); });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setLink(null); setV(fresh); } }} title={link ? `${v.first} is ready to start` : "Add person"} description={link ? "Send this one link. They create a password and land in their training." : undefined} trigger={<Button><UserPlus /> Add person</Button>}>
      {link ? <div className="space-y-4"><SendLink link={link} email={v.email} phone={v.phone} name={v.first} /><div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => { setLink(null); setV(fresh); }}>Add another</Button><Button variant="ghost" onClick={() => setOpen(false)}>Done</Button></div></div> : (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <div className="grid gap-3 sm:grid-cols-2"><F id="p-first" label="First name"><Input id="p-first" required autoComplete="off" value={v.first} onChange={(e) => set({ first: e.target.value })} /></F><F id="p-last" label="Last name"><Input id="p-last" required autoComplete="off" value={v.last} onChange={(e) => set({ last: e.target.value })} /></F></div>
          <F id="p-email" label="Email"><Input id="p-email" type="email" required autoComplete="off" value={v.email} onChange={(e) => set({ email: e.target.value })} /></F>
          <AccessFields v={v} set={set} places={places} people={people} give={give} />
          {courses.length > 0 && <F id="p-course" label="Training" hint="Their role’s training is added automatically. Pick a course here to add another."><Select id="p-course" value={v.course_id} onChange={(e) => set({ course_id: e.target.value })}><option value="">Their role’s training</option>{courses.map((c) => <option key={c.id} value={c.id}>Also {c.title}</option>)}</Select></F>}
          <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? "Creating…" : "Create invitation"}</Button></div>
        </form>)}
    </Dialog>
  );
}

export function EditPerson({ id, name, initial, places, people, give }: { id: string; name: string; initial: AccessInput; places: Named[]; people: Named[]; give: Role[] }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(false), [v, setV] = useState(initial);
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setV(initial); }} title={`Role and access: ${name}`} trigger={<Button variant="secondary">Role and access</Button>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => changePerson(id, v), () => setOpen(false)); }}><AccessFields v={v} set={(x) => setV({ ...v, ...x })} places={places} people={people} give={give} /><div className="flex justify-end"><Button type="submit" disabled={pending}>Save</Button></div></form>
    </Dialog>
  );
}
export function ActiveButton({ id, name, active }: { id: string; name: string; active: boolean }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(false);
  if (!active) return <Button variant="secondary" disabled={pending} onClick={() => run(() => setActive(id, true))}>Give access back</Button>;
  return <Dialog open={open} onOpenChange={setOpen} title={`End ${name}’s access?`} trigger={<Button variant="ghost">End access</Button>}><p className="mb-4 text-[14px]">They can’t open anything from now on. Their training record stays, and you can give access back any time.</p><div className="flex justify-end"><Button variant="danger" disabled={pending} onClick={() => run(() => setActive(id, false), () => setOpen(false))}>End access</Button></div></Dialog>;
}
/** Makes a new link and shows it. Used for open invitations and for someone who can't get in. */
export function LinkButton({ id, kind, label, email, name }: { id: string; kind: "invite" | "reset"; label: string; email?: string; name?: string }) {
  const [link, setLink] = useState<string | null>(null), [pending, go] = useTransition();
  return (
    <><Button size={kind === "invite" ? "sm" : undefined} variant={kind === "invite" ? "secondary" : "ghost"} disabled={pending} onClick={() => go(async () => { const r = await (kind === "invite" ? renewInvite(id) : resetLink(id)); if (!r.ok) return toast(r.error, "error"); setLink(r.link); })}>{label}</Button>
      <Dialog open={!!link} onOpenChange={(o) => !o && setLink(null)} title={kind === "invite" ? "New invitation link" : "Link to choose a new password"} description={kind === "invite" ? "The old link stopped working." : "It works once, for two days."}>{link && <SendLink link={link} email={email} name={name} />}</Dialog></>
  );
}
export function CancelInvite({ id }: { id: string }) {
  const { pending, run } = useRun();
  return <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => cancelInvite(id))}>Cancel</Button>;
}
export function RestartButton({ course, person }: { course: string; person: string }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen} title="Start this course over?" trigger={<Button size="sm" variant="ghost">Start over</Button>}><p className="mb-4 text-[14px]">Every lesson in it goes back to not done, including sign-offs.</p><div className="flex justify-end"><Button disabled={pending} onClick={() => run(() => restartCourse(course, person), () => setOpen(false))}>Start over</Button></div></Dialog>;
}

export type TeamRow = { id: string; name: string; role: string; roles: Role[]; places: string[]; done: number; all: number; waiting: number; late: boolean; score: number | null; seen: string; active: boolean };
/** Everyone and how far they are, filtered in the browser. */
export function TeamTable({ rows, places }: { rows: TeamRow[]; places: string[] }) {
  const [q, setQ] = useState(""), [role, setRole] = useState(""), [at, setAt] = useState(""), [show, setShow] = useState("active");
  const list = useMemo(() => rows.filter((r) => (!q || r.name.toLowerCase().includes(q.toLowerCase())) && (!role || r.roles.includes(role as Role)) && (!at || r.places.includes(at) || r.places.includes("All locations")) && (show === "ended" ? !r.active : r.active && (show !== "behind" || (r.all > 0 && r.done < r.all)))), [rows, q, role, at, show]);
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input aria-label="Find a person" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-40 flex-1" />
        <Select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)} className="w-auto"><option value="">All roles</option>{[...new Set(rows.flatMap((r) => r.roles))].map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select>
        {places.length > 1 && <Select aria-label="Location" value={at} onChange={(e) => setAt(e.target.value)} className="w-auto"><option value="">All locations</option>{places.map((p) => <option key={p}>{p}</option>)}</Select>}
        <Select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)} className="w-auto"><option value="active">Active</option><option value="behind">Training not finished</option><option value="ended">Access ended</option></Select>
      </div>
      {list.length === 0 ? <p className="border-y py-3 text-[14px] text-muted">Nobody matches.</p> : <ul className="divide-y border-y">{list.map((r) => (
        <li key={r.id}><Link href={`/people/${r.id}`} className="grid gap-x-6 gap-y-1 py-3 hover:text-primary sm:grid-cols-[1fr_220px] sm:items-center">
          <span className="min-w-0"><span className="flex items-center gap-2 text-[14.5px] font-medium">{r.name}{!r.active && <Badge>Access ended</Badge>}{r.waiting > 0 && <Badge tone="warning">Needs sign-off</Badge>}{r.late && <Badge tone="danger">Overdue</Badge>}</span><span className="block truncate text-[13px] text-muted">{r.role} · {r.places.join(", ")}</span></span>
          <span><span className="mb-1 flex justify-between text-[12.5px] text-muted"><span>{r.all ? `${r.done} of ${r.all} lessons` : "No required training"}</span><span>{r.seen}</span></span>{r.all > 0 && <Bar value={r.done} of={r.all} label={`${r.name}’s training`} />}</span>
        </Link></li>))}</ul>}
    </div>
  );
}

// ---------------------------------------------------------------- locations
const TZ = [["America/New_York", "Eastern"], ["America/Chicago", "Central"], ["America/Denver", "Mountain"], ["America/Phoenix", "Arizona"], ["America/Los_Angeles", "Pacific"]];
const blank: PlaceInput = { city: "", state: "", territory: "", manager_id: "", water: "", pricing: "", contacts: "" };
function PlaceFields({ v, set, people }: { v: PlaceInput; set: (x: Partial<PlaceInput>) => void; people: Named[] }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2"><F id="l-city" label="City"><Input id="l-city" value={v.city} onChange={(e) => set({ city: e.target.value })} /></F><F id="l-state" label="State"><Input id="l-state" value={v.state} onChange={(e) => set({ state: e.target.value })} /></F></div>
      <F id="l-boss" label="Location manager"><Select id="l-boss" value={v.manager_id} onChange={(e) => set({ manager_id: e.target.value })}><option value="">Not set</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></F>
      <F id="l-terr" label="Territory"><Textarea id="l-terr" rows={2} value={v.territory} onChange={(e) => set({ territory: e.target.value })} placeholder="Towns and ZIP codes this location serves" /></F>
      <F id="l-water" label="Local water suppliers"><Textarea id="l-water" rows={2} value={v.water} onChange={(e) => set({ water: e.target.value })} placeholder="City utilities and links to their reports" /></F>
      <F id="l-price" label="Where to find prices" hint="Everyone at this location can read this. Never put supplier costs here."><Textarea id="l-price" rows={2} value={v.pricing} onChange={(e) => set({ pricing: e.target.value })} /></F>
      <F id="l-esc" label="Who to call for help"><Textarea id="l-esc" rows={3} value={v.contacts} onChange={(e) => set({ contacts: e.target.value })} placeholder="Name, what for, phone number" /></F>
    </>
  );
}
export function AddLocation({ people, places, start = false }: { people: Named[]; places: Named[]; start?: boolean }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(start), [v, setV] = useState({ ...blank, name: "", timezone: "America/New_York", copy: "" });
  return (
    <Dialog open={open} onOpenChange={setOpen} title="Add location" description="It gets all company training, procedures and resources right away." trigger={<Button>Add location</Button>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => newPlace(v), () => setOpen(false)); }}>
        <div className="grid gap-3 sm:grid-cols-2"><F id="l-name" label="Location name"><Input id="l-name" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></F><F id="l-tz" label="Time zone"><Select id="l-tz" value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })}>{TZ.map(([z, l]) => <option key={z} value={z}>{l}</option>)}</Select></F></div>
        {places.length > 0 && <F id="l-copy" label="Copy local setup from" hint="Copies local documents as drafts, plus the training each role must do. People, customers and jobs are never copied."><Select id="l-copy" value={v.copy} onChange={(e) => setV({ ...v, copy: e.target.value })}><option value="">Nothing, company resources only</option>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></F>}
        <PlaceFields v={v} set={(x) => setV({ ...v, ...x })} people={people} />
        <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? "Adding…" : "Add location"}</Button></div>
      </form>
    </Dialog>
  );
}
export function EditLocation({ id, initial, people, places }: { id: string; initial: PlaceInput; people: Named[]; places: Named[] }) {
  const { pending, run } = useRun();
  const [open, setOpen] = useState(false), [v, setV] = useState({ ...blank, ...initial }), [from, setFrom] = useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen} title="Location details" trigger={<Button variant="secondary">Edit details</Button>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => savePlace(id, v), () => setOpen(false)); }}><PlaceFields v={v} set={(x) => setV({ ...v, ...x })} people={people} /><div className="flex justify-end"><Button type="submit" disabled={pending}>Save</Button></div></form>
      {places.length > 0 && <div className="mt-4 flex items-end gap-2 border-t pt-4"><F id="l-from" label="Copy local documents and assignments from"><Select id="l-from" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Choose a location</option>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></F><Button variant="secondary" disabled={pending || !from} onClick={() => run(() => copyPlace(from, id), () => setOpen(false))}>Copy</Button></div>}
    </Dialog>
  );
}
