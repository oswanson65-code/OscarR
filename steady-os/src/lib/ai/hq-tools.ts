import "server-only";
import { z } from "zod";
import type { AiTool } from "@/lib/ai/tools";
import { courses, find, getItem } from "@/lib/hq/data";
import { DEPTS, hrefFor, SOURCES } from "@/lib/hq/types";

const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** Steady HQ for the assistant. Same rules as the pages: everything runs as the person asking, and only approved documents count as answers. */
export const HQ_TOOLS: AiTool[] = [
  {
    name: "search_company_knowledge",
    description: "Searches the approved company library: procedures, policies, guides, products, customer questions, scripts, lessons and videos. Use this first for any question about how the company does something, what to tell a customer, products, training or hiring. Returns titles, short excerpts and links. Open a result with open_company_document before relying on its details.",
    permissions: ["hq.view"], kind: "read",
    schema: z.object({ query: z.string().trim().min(2).max(200).describe("The key words, not the whole question") }),
    async run(i, { tx, ctx }) {
      const hits = await find(tx, ctx, i.query, { limit: 10, approved: true });
      return { data: { results: hits.map((h) => ({ title: h.title, type: h.kind, department: DEPTS[h.department], excerpt: h.excerpt, last_reviewed: day(h.reviewed_at), href: hrefFor(h), document: h.slug })), note: hits.length ? undefined : "No approved document covers this. Say so, and offer to send the question to management." }, summary: `${hits.length} documents found`, count: hits.length };
    },
  },
  {
    name: "open_company_document",
    description: "Reads one approved company document in full, with its owner, version, source, last review date and related documents and videos.",
    permissions: ["hq.view"], kind: "read",
    schema: z.object({ document: z.string().trim().min(1).max(200).describe("The document value from search_company_knowledge") }),
    async run(i, { tx, ctx }) {
      const d = await getItem(tx, ctx, i.document);
      if (!d || d.status !== "approved") return { data: { error: "There is no approved document with that name that this person can see." }, summary: "Not found" };
      const [more] = await tx<{ owner: string | null; related: { title: string; kind: string; slug: string }[] | null }[]>`select (select coalesce(full_name, email::text) from profiles where id = ${d.owner_id}) as owner,
        (select jsonb_agg(jsonb_build_object('title', t.title, 'kind', t.kind, 'slug', t.slug)) from hq_links k join hq_items t on t.id = k.to_id where k.from_id = ${d.id} and t.status = 'approved') as related`;
      const content = { ...d.data, quiz: undefined };
      return {
        data: { title: d.title, type: d.kind, summary: d.summary, text: d.body.slice(0, 20_000), content, version: d.version, last_reviewed: day(d.reviewed_at), source: SOURCES[d.source_kind], source_url: d.source_url, escalation_contact: d.data.escalate ?? more?.owner ?? null, file: d.file_name, related: (more?.related ?? []).map((r) => ({ title: r.title, type: r.kind, href: hrefFor(r) })), href: hrefFor(d) },
        summary: `Read ${d.title}`, count: 1,
      };
    },
  },
  {
    name: "get_my_training",
    description: "The training of the person asking: required courses, lessons finished, lessons waiting for a manager's sign-off, what is next and what is due.",
    permissions: ["hq.view"], kind: "read", schema: z.object({}),
    async run(_i, { tx, ctx }) {
      const mine = (await courses(tx, ctx, { id: ctx.userId, roles: ctx.roles })).filter((c) => c.required || c.done > 0);
      return { data: mine.map((c) => ({ course: c.title, done: c.done, lessons: c.lessons.length, due: c.due, next: c.lessons.find((l) => !l.done && !l.waiting)?.title ?? null, waiting_for_signoff: c.lessons.filter((l) => l.waiting).map((l) => l.title), href: `/learn/${c.slug}` })), summary: `${mine.length} courses`, count: mine.length };
    },
  },
  {
    name: "report_knowledge_gap",
    description: "Sends a question no approved document answers to management, who answer it and can turn the answer into a document. Use it only after the person says they want it sent.",
    permissions: ["hq.view"], kind: "propose",
    schema: z.object({ question: z.string().trim().min(5).max(200), detail: z.string().trim().max(1000).optional() }),
    async run(i, { tx, ctx }) {
      await tx`insert into hq_work ${tx({ organization_id: ctx.organization.id, location_id: ctx.location.id, kind: "question", title: i.question, detail: i.detail ?? "", created_by: ctx.userId })}`;
      return { data: { sent: true, note: "Management sees it on the Review page. The answer shows under My work.", href: "/work" }, summary: "Sent the question to management" };
    },
  },
];
