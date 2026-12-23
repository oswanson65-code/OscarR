import Link from "next/link";
import { requireFeature, requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { aiConfigured } from "@/lib/ai/provider";
import { threadForDisplay, type DisplayMessage } from "@/lib/ai/history";
import { EmptyState, PageHeader } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Chat } from "@/components/ai/chat";
import { ago } from "@/lib/server/format";
import { cn } from "@/lib/ui/cn";
import { ThreadSearch, ThreadMenu } from "./client";

export const generateMetadata = async () => ({ title: say("Steady AI", (await requirePage()).company) });

type ThreadRow = { id: string; title: string; updated_at: Date; snippet: string | null };

export default async function SteadyAiPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("ai.use");
  requireFeature(ctx, "ai");
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 100);
  const selected = sp.thread && /^[0-9a-f-]{36}$/.test(sp.thread) ? sp.thread : null;
  const prompt = (sp.prompt ?? "").slice(0, 2000);

  const { threads, messages, title } = await withUser(ctx.userId, async (tx) => {
    const threads = await tx<ThreadRow[]>`
      select t.id, t.title, t.updated_at,
        ${q ? tx`(select left(m.text, 140) from ai_messages m where m.thread_id = t.id and to_tsvector('english', coalesce(m.text, '')) @@ websearch_to_tsquery('english', ${q}) order by m.id desc limit 1)` : tx`null::text`} as snippet
      from ai_threads t
      where t.profile_id = ${ctx.userId} and t.location_id = ${ctx.location.id} and not t.archived
        and (${q} = '' or t.title ilike ${"%" + q.replace(/[%_\\]/g, "") + "%"} or exists (
          select 1 from ai_messages m where m.thread_id = t.id and to_tsvector('english', coalesce(m.text, '')) @@ websearch_to_tsquery('english', ${q || "x"})))
      order by t.updated_at desc limit 100`;
    let messages: DisplayMessage[] = [];
    let title: string | null = null;
    if (selected) {
      const [t] = await tx<{ title: string; profile_id: string }[]>`select title, profile_id from ai_threads where id = ${selected}`;
      if (t && t.profile_id === ctx.userId) {
        title = t.title;
        messages = await threadForDisplay(tx, selected);
      }
    }
    return { threads, messages, title };
  });

  if (!aiConfigured()) {
    return (
      <div>
        <PageHeader title={say("Steady AI", ctx.company)} />
        <EmptyState
          title={say("Steady AI is not set up yet", ctx.company)}
          body={say("It needs an Anthropic API key in the Vercel settings (ANTHROPIC_API_KEY). The setup guide explains each step. Everything else in Steady CRM keeps working without it.", ctx.company)}
          action={ctx.permissions.has("integrations.manage") ? <Button asChild variant="secondary"><Link href="/integrations">Open Integrations</Link></Button> : undefined}
        />
      </div>
    );
  }

  return (
    <div className="flex gap-5">
      <aside className="hidden w-64 shrink-0 flex-col lg:flex" aria-label="Conversations">
        <Button asChild variant="secondary" className="mb-2 justify-start"><Link href="/ai">New conversation</Link></Button>
        <ThreadSearch q={q} />
        <ul className="mt-2 max-h-[calc(100vh-14rem)] space-y-0.5 overflow-y-auto">
          {threads.length === 0 && <li className="px-2 py-3 text-[13px] text-muted">{q ? "No conversations match." : "Your conversations will appear here."}</li>}
          {threads.map((t) => (
            <li key={t.id} className={cn("group flex items-start rounded-md hover:bg-surface-muted", t.id === selected && "bg-surface-muted")}>
              <Link href={`/ai?thread=${t.id}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className="min-w-0 flex-1 px-2 py-1.5">
                <div className="truncate text-[13px]">{t.title}</div>
                {t.snippet && <div className="line-clamp-2 text-[11.5px] text-muted">{t.snippet}</div>}
                <div className="text-[11px] text-muted">{ago(t.updated_at)}</div>
              </Link>
              <ThreadMenu id={t.id} title={t.title} />
            </li>
          ))}
        </ul>
        <div className="mt-auto space-y-1 border-t pt-2 text-[12.5px]">
          <Link href="/approvals" className="block text-primary hover:underline">Approval queue</Link>
          <Link href="/ai/activity" className="block text-primary hover:underline">AI activity history</Link>
        </div>
      </aside>
      <section className="min-w-0 flex-1">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h1 className="truncate text-xl font-semibold tracking-tight">{title ?? say("Steady AI", ctx.company)}</h1>
          <Link href="/ai" className="text-[13px] text-primary hover:underline lg:hidden">New conversation</Link>
        </div>
        <div className="mx-auto max-w-3xl">
          <Chat key={selected ?? "new"} threadId={title ? selected : null} initial={messages} initialPrompt={prompt} page="/ai" />
        </div>
      </section>
    </div>
  );
}
