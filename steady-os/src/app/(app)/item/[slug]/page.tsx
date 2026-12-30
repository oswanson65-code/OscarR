import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, Download, ExternalLink, Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { ROLE_LABELS } from "@/lib/auth/permissions";
import { withUser } from "@/lib/db";
import { courses, getItem, here, people, seen } from "@/lib/hq/data";
import { DEPTS, embed, hrefFor, isDrive, KINDS, LEVELS, size, SOURCES, type Data, type Item, type Kind, type Status } from "@/lib/hq/types";
import { AckBar, AskManagement, AssignForm, Finish, NoteBox, SaveButton, StatusButtons, Steps } from "@/components/hq/actions";
import { Block, longDay, Markdown, Row, Rows, StatusBadge } from "@/components/hq/parts";
import { Badge } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";

type P = { params: Promise<{ slug: string }>; searchParams: Promise<{ course?: string; v?: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const ctx = await requirePage("hq.view"), { slug } = await params;
  return { title: (await withUser(ctx.userId, (tx) => getItem(tx, ctx, slug)))?.title ?? "Not found" };
}

const Text = ({ label, children }: { label: string; children?: string }) => (children ? <div><h2 className="mb-1 text-[13px] font-medium text-muted">{label}</h2><p className="whitespace-pre-wrap text-[15px] leading-relaxed">{children}</p></div> : null);
const List = ({ label, items }: { label: string; items?: string[] }) => (items?.length ? <div><h2 className="mb-1 text-[13px] font-medium text-muted">{label}</h2><ul className="list-disc space-y-1 pl-5 text-[15px] leading-relaxed">{items.map((x) => <li key={x}>{x}</li>)}</ul></div> : null);

function Details({ kind, d }: { kind: Kind; d: Data }) {
  if (kind === "answer") return <><Text label="What they may be worried about">{d.concern}</Text>{d.say && <div className="border-l-2 border-primary pl-4"><h2 className="mb-1 text-[13px] font-medium text-primary">Say</h2><p className="text-[18px] leading-relaxed">{d.say}</p></div>}<Text label="Then ask">{d.ask}</Text><Text label="Next step">{d.next}</Text><Text label="Don’t say">{d.avoid}</Text></>;
  if (kind === "product") return <>
    <Text label="How to explain it to a customer">{d.explain}</Text><Text label="Use it for">{d.best}</Text><List label="Limits" items={d.limits} />
    <div className="grid gap-6 border-y py-5 sm:grid-cols-2"><List label="Specifications" items={d.specs} /><List label="Sizes" items={d.sizes} /><List label="What the install needs" items={d.install} /><List label="Maintenance" items={d.upkeep} /></div>
    <Text label="Warranty">{d.warranty}</Text><List label="Common install problems" items={d.issues} /><Text label="Supplier">{d.supplier}</Text><Text label="Model">{d.model}</Text></>;
  if (kind === "role") return <><Text label="Reports to">{d.reports_to}</Text><List label="Responsible for" items={d.duties} /><List label="Every day, week and month" items={d.recurring} /><List label="Can decide without asking" items={d.decides} /><Text label="Escalate">{d.escalate}</Text><List label="How success is measured" items={d.measures} /></>;
  if (kind === "template") return <>{d.phases?.map((p) => <div key={p.name}><h2 className="mb-1 text-[15px] font-semibold">{p.name}</h2><ul className="divide-y border-y">{p.steps.map((s) => <li key={s.id} className="flex justify-between gap-3 py-2 text-[14px]"><span>{s.t}</span><span className="shrink-0 text-muted">{[s.must && "Must do", s.day !== undefined && `Day ${s.day}`].filter(Boolean).join(" · ")}</span></li>)}</ul></div>)}</>;
  return <>
    {(d.role || d.when) && <div className="grid gap-4 sm:grid-cols-2"><Text label="Who does it">{d.role}</Text><Text label="When">{d.when}</Text></div>}
    <List label="What you need" items={d.resources} />{!!d.steps?.length && <Steps steps={d.steps} />}
    <List label="It’s finished when" items={d.done} /><List label="Common mistakes" items={d.mistakes} /><List label="Exceptions" items={d.exceptions} /><Text label="When to escalate, and to whom">{d.escalate}</Text></>;
}

function Preview({ i, version }: { i: Pick<Item, "id" | "title" | "file_name" | "file_type" | "file_size" | "source_url">; version?: string }) {
  const at = `/api/hq/file/${i.id}?${version ? `version=${version}&` : ""}`, t = i.file_type ?? "", web = embed(i.source_url);
  return (
    <div className="space-y-3">
      {t === "application/pdf" ? <iframe src={at} title={i.title} className="h-[70vh] w-full rounded-lg border" /> : t.startsWith("image/") && t !== "image/heic" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={at} alt={i.title} className="max-h-[70vh] rounded-lg border" />) : t.startsWith("video/") ? <video src={at} controls playsInline className="max-h-[70vh] w-full rounded-lg bg-black" /> : t.startsWith("audio/") ? <audio src={at} controls className="w-full" /> : null}
      {web && <iframe src={web} title={i.title} allow="fullscreen; picture-in-picture" allowFullScreen className="aspect-video w-full rounded-lg border" />}
      <div className="flex flex-wrap items-center gap-2">
        {i.file_name && <><Button asChild variant="secondary"><a href={at} target="_blank" rel="noreferrer"><ExternalLink /> Open</a></Button><Button asChild variant="secondary"><a href={`${at}download`}><Download /> Download</a></Button><span className="text-[13px] text-muted">{i.file_name}, {size(i.file_size)}</span></>}
        {i.source_url && <Button asChild variant="secondary"><a href={i.source_url} target="_blank" rel="noreferrer"><ExternalLink /> {isDrive(i.source_url) ? "Open in Google Drive" : i.file_name ? "Source" : "Open link"}</a></Button>}
      </div>
      {isDrive(i.source_url) && <p className="text-[13px] text-muted">This stays in Google Drive, so people also need access there to open it.</p>}
    </div>
  );
}

export default async function ItemPage({ params, searchParams }: P) {
  const ctx = await requirePage("hq.view");
  const [{ slug }, sp] = [await params, await searchParams];
  const uuid = /^[0-9a-f-]{36}$/;
  const d = await withUser(ctx.userId, async (tx) => {
    const i = await getItem(tx, ctx, slug);
    if (!i) return null;
    const [[mine], related, used, [m], versions, owner, course, base, team] = await Promise.all([
      tx<{ saved: boolean; note: string }[]>`select saved, note from hq_shelf where item_id = ${i.id} and profile_id = ${ctx.userId}`,
      tx<{ id: string; slug: string; kind: Kind; title: string; status: Status }[]>`select t.id, t.slug, t.kind, t.title, t.status from hq_links k join hq_items t on t.id = k.to_id where k.from_id = ${i.id} and k.rel = 'related' and t.status <> 'archived' order by k.position`,
      tx<{ id: string; slug: string; kind: Kind; title: string; status: Status }[]>`select t.id, t.slug, t.kind, t.title, t.status from hq_links k join hq_items t on t.id = k.from_id where k.to_id = ${i.id} and t.status <> 'archived' order by t.title`,
      tx<{ passed_at: Date | null; signoff_at: Date | null; ack_version: number | null; ack_at: Date | null; expires_on: string | null }[]>`select passed_at, signoff_at, ack_version, ack_at, expires_on::text from hq_progress where item_id = ${i.id} and profile_id = ${ctx.userId}`,
      tx<{ id: string; version: number; state: string; note: string; by: string | null; created_at: Date; content: Data & { title: string; summary: string; body: string; data: Data; file_name: string | null; file_type: string | null; file_size: number | null; source_url: string | null } }[]>`
        select v.id, v.version, v.state, v.note, v.created_at, coalesce(p.full_name, p.email::text) as by, ${sp.v && uuid.test(sp.v) ? tx`case when v.id = ${sp.v} then v.content end` : tx`null::jsonb`} as content from hq_versions v left join profiles p on p.id = v.created_by where v.item_id = ${i.id} order by v.created_at desc limit 30`,
      i.owner_id ? tx<{ name: string }[]>`select coalesce(full_name, email::text) as name from profiles where id = ${i.owner_id}` : Promise.resolve([]),
      sp.course ? courses(tx, ctx, { id: ctx.userId, roles: ctx.roles }, sp.course) : Promise.resolve([]),
      i.base_id ? tx<{ slug: string; title: string }[]>`select slug, title from hq_items where id = ${i.base_id}` : tx<{ slug: string; title: string }[]>`select slug, title from hq_items i where i.base_id = ${i.id} and i.location_id = ${ctx.location.id} and i.status = 'approved'`,
      ctx.permissions.has("hq.manage") ? people(tx, ctx) : Promise.resolve([]),
    ]);
    const readers = i.requires_ack && ctx.permissions.has("hq.manage") && i.status === "approved" ? await tx<{ id: string; name: string; version: number | null }[]>`select * from hq_readers(${i.id})` : [];
    const lessons = i.kind === "lesson" && !sp.course ? await tx<{ slug: string }[]>`select i.slug from hq_links k join hq_items i on i.id = k.from_id where k.to_id = ${i.id} and k.rel = 'lesson' and i.kind = 'course' and ${here(tx, ctx)} order by i.title limit 1` : [];
    await seen(tx, ctx, i.id);
    return { i, mine, related, used, m, versions, owner: owner[0]?.name, course: course[0], base: base[0], team, readers, lessons };
  });
  if (!d) notFound();
  const { i, course } = d;
  if (i.kind === "course") redirect(`/learn/${i.slug}`);
  const old = d.versions.find((v) => v.id === sp.v && v.content), shown = old ? { ...i, ...old.content, data: old.content.data ?? {} } : i;
  const edit = ctx.permissions.has("hq.edit"), local = !!i.location_id;
  const canApprove = ctx.permissions.has("hq.standards") || (local && ctx.permissions.has("hq.approve"));
  const at = course?.lessons.findIndex((l) => l.id === i.id) ?? -1, after = at >= 0 ? course.lessons[at + 1] : undefined;
  const lesson = i.kind === "lesson" || at >= 0, late = i.requires_ack && i.status === "approved" && (d.m?.ack_version ?? 0) < i.ack_version;
  const reviewBy = i.review_days ? new Date(new Date(i.reviewed_at ?? i.updated_at).getTime() + i.review_days * 864e5) : null;
  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <header>
        <Link href={course ? `/learn/${course.slug}` : i.kind === "answer" ? "/library?kind=answer" : `/library?dept=${i.department}`} className="mb-3 inline-flex min-h-8 items-center gap-1.5 text-[13px] text-muted hover:text-foreground"><ArrowLeft className="size-3.5" /> {course ? course.title : i.kind === "answer" ? "Customer questions" : DEPTS[i.department]}</Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-72"><h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] md:text-[30px]">{shown.title}</h1>
            {shown.summary && <p className="mt-1.5 text-[15px] text-muted">{shown.summary}</p>}</div>
          <div className="flex gap-2"><SaveButton id={i.id} saved={!!d.mine?.saved} />{edit && !old && <Button asChild variant="secondary"><Link href={`/item/${i.slug}/edit`}><Pencil /> Edit</Link></Button>}</div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5"><StatusBadge status={i.status} />{i.level !== "team" && <Badge>{LEVELS[i.level]}</Badge>}{local && <Badge tone="info">{ctx.location.name} version</Badge>}{old && <Badge tone="warning">Old version {old.version}</Badge>}</div>
      </header>
      {i.status !== "approved" && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/5 px-4 py-3"><p className="text-[14px]">{i.status === "archived" ? "Archived. Employees can’t see it." : "Not approved yet. Employees can’t see it."}</p>{canApprove && <StatusButtons id={i.id} status={i.status} />}</div>}
      {d.base && <p className="text-[14px]">{i.base_id ? "This replaces the company version here: " : `${ctx.location.name} has its own version: `}<Link href={`/item/${d.base.slug}`} className="text-primary hover:underline">{d.base.title}</Link></p>}
      {late && !old && <AckBar id={i.id} again={!!d.m?.ack_version} />}
      {(shown.file_name || shown.source_url && ["file", "video", "link"].includes(i.kind)) && <Preview i={{ ...shown, id: i.id, file_type: shown.file_type }} version={old?.id} />}
      {i.kind === "lesson" && !shown.file_name && embed(shown.source_url) && <Preview i={{ ...shown, id: i.id }} />}
      {i.kind === "lesson" ? <>{shown.body && <Markdown>{shown.body}</Markdown>}<Text label="Practice">{shown.data.practice}</Text></> : <><Details kind={i.kind} d={shown.data} />{shown.body && <Markdown>{shown.body}</Markdown>}</>}
      {lesson && !old && i.status === "approved" && <section className="border-t pt-6"><h2 className="mb-4 text-[17px] font-semibold">{i.data.quiz?.length ? "Check yourself" : "Finished?"}</h2>
        <Finish key={i.id} id={i.id} quiz={i.data.quiz ?? []} passed={!!d.m?.passed_at} practical={!!i.data.practical} signedOff={!!d.m?.signoff_at} next={after ? { href: `/item/${after.slug}?course=${course.slug}`, label: `Next: ${after.title}` } : course ? { href: `/learn/${course.slug}`, label: "Back to the course" } : d.lessons[0] ? { href: `/learn/${d.lessons[0].slug}`, label: "Open the course" } : null} /></section>}
      {d.related.length > 0 && <Block title="Related"><Rows>{d.related.map((r) => <Row key={r.id} href={hrefFor(r)} icon={KINDS[r.kind].icon} title={r.title} detail={KINDS[r.kind].label} right={<StatusBadge status={r.status} />} />)}</Rows></Block>}
      <NoteBox key={`n${i.id}`} id={i.id} note={d.mine?.note ?? ""} />
      <footer className="space-y-4 border-t pt-4 text-[13px] text-muted">
        <p>{[`Version ${i.version}`, i.reviewed_at && `reviewed ${longDay(i.reviewed_at)}`, reviewBy && `next review ${longDay(reviewBy)}`, d.owner && `owner ${d.owner}`].filter(Boolean).join(" · ")}<br />
          Source: {SOURCES[i.source_kind]}{i.source_url && !["file", "video", "link"].includes(i.kind) && <>, <a href={i.source_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">open it <ArrowRight className="inline size-3" /></a></>}{d.m?.ack_at && !late && <><br />You confirmed it on {longDay(d.m.ack_at)}</>}</p>
        {!edit && <details><summary className="cursor-pointer py-1">Suggest a change</summary><div className="mt-2"><AskManagement question={`Change to “${i.title}”`} /></div></details>}
        {edit && <>
          <p>For {i.level !== "team" ? LEVELS[i.level].toLowerCase() : i.audience.length ? i.audience.map((r) => ROLE_LABELS[r].toLowerCase()).join(", ") : "every employee, not subcontractors"}</p>
          {d.used.length > 0 && <p>Used in: {d.used.map((u, n) => <span key={u.id}>{n > 0 && ", "}<Link href={hrefFor(u)} className="text-primary hover:underline">{u.title}</Link></span>)}. Check these when you change it.</p>}
          {d.versions.length > 0 && <details><summary className="cursor-pointer">Version history</summary><ul className="mt-2 space-y-1">{d.versions.map((v) => <li key={v.id}><Link href={`/item/${i.slug}?v=${v.id}`} className="text-primary hover:underline">Version {v.version}</Link>{v.state !== "published" && ` (${v.state === "proposed" ? "waiting for approval" : "turned down"})`}, {longDay(v.created_at)}{v.by && ` by ${v.by}`}{v.note && `: ${v.note}`}</li>)}</ul></details>}
          <div className="flex flex-wrap items-center gap-2">{!local && i.status === "approved" && ctx.permissions.has("hq.manage") && !d.base && ["sop", "policy", "guide", "script"].includes(i.kind) && <Button asChild size="sm" variant="secondary"><Link href={`/library/new?from=${i.slug}`}>Make a {ctx.location.name} version</Link></Button>}
            {canApprove && i.status === "approved" && <StatusButtons id={i.id} status={i.status} />}
            {d.team.length > 0 && i.status === "approved" && i.level === "team" && <AssignForm item={i.id} people={d.team.map((p) => ({ id: p.id, name: p.name }))} roles={Object.entries(ROLE_LABELS).map(([id, name]) => ({ id, name }))} wide={ctx.permissions.has("hq.standards")} />}</div>
          {d.readers.length > 0 && <div><h2 className="font-medium text-foreground">{d.readers.filter((r) => (r.version ?? 0) >= i.ack_version).length} of {d.readers.length} have confirmed it</h2><p>{d.readers.some((r) => (r.version ?? 0) < i.ack_version) ? `Still to read: ${d.readers.filter((r) => (r.version ?? 0) < i.ack_version).map((r) => r.name).join(", ")}` : "Everyone is up to date."}</p></div>}
        </>}
      </footer>
    </article>
  );
}
