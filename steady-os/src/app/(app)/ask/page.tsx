import { Search } from "lucide-react";
import { requirePage } from "@/lib/auth/context";
import { withUser } from "@/lib/db";
import { aiConfigured } from "@/lib/ai/provider";
import { find } from "@/lib/hq/data";
import { hrefFor, KINDS, type Data, type Kind } from "@/lib/hq/types";
import { AskManagement } from "@/components/hq/actions";
import { Block, longDay, Row, Rows } from "@/components/hq/parts";
import { Chat } from "@/components/ai/chat";
import { Badge, PageHeader } from "@/components/ui/basic";

export const metadata = { title: "Ask Steady" };
const TRY = ["How do I hire a plumber?", "What do I need before scheduling an install?", "How do I handle a customer complaint?", "Which training do I need to complete?"];

export default async function Ask({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const ctx = await requirePage("hq.view"), q = ((await searchParams).q ?? "").trim().slice(0, 200);
  const ai = aiConfigured() && ctx.permissions.has("ai.use") && ctx.company.features.ai;
  const hits = q ? await withUser(ctx.userId, async (tx) => {
    const h = await find(tx, ctx, q, { limit: 8, approved: true });
    const more = h.length ? await tx<{ id: string; data: Data; reviewed_at: Date | null; owner: string | null }[]>`select i.id, i.data, i.reviewed_at, coalesce(p.full_name, p.email::text) as owner from hq_items i left join profiles p on p.id = i.owner_id where i.id = any(${h.map((x) => x.id)}::uuid[])` : [];
    return h.map((x) => ({ ...x, ...more.find((m) => m.id === x.id)! }));
  }) : [];
  return (
    <div className="mx-auto max-w-3xl space-y-7">
      <PageHeader title="Ask Steady" />
      <form className="relative"><Search className="absolute left-4 top-1/2 size-[18px] -translate-y-1/2 text-muted" aria-hidden /><input name="q" required minLength={2} defaultValue={q} aria-label="Your question" placeholder="Ask how we do something" className="h-12 w-full rounded-xl border bg-surface pl-11 pr-4 text-[15px] placeholder:text-muted focus-visible:border-primary focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15" /></form>
      {!q && <Rows>{TRY.map((t) => <Row key={t} href={`/ask?q=${encodeURIComponent(t)}`} title={t} />)}</Rows>}
      {q && ai && <Chat key={q} threadId={null} initial={[]} initialPrompt={q} page="/ask" />}
      {q && !ai && <p className="text-[13.5px] text-muted">Written AI answers aren’t switched on yet, so these are the approved documents that match your question.</p>}
      {q && <Block title={ai ? "Approved documents" : hits.length ? "What we have on that" : "Nothing approved covers that yet"}>
        {hits.length > 0 && <Rows>{hits.map((h) => <Row key={h.id} href={hrefFor(h)} icon={KINDS[h.kind as Kind].icon} title={h.title} detail={h.data.say ?? h.excerpt} right={<Badge>{h.reviewed_at ? `Checked ${longDay(h.reviewed_at)}` : KINDS[h.kind as Kind].label}</Badge>} />)}</Rows>}</Block>}
      {q && <Block title={hits.length ? "Not what you needed?" : "Ask management"}><AskManagement key={q} question={q} /></Block>}
    </div>
  );
}
