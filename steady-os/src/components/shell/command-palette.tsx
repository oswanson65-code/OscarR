"use client";

import { Command } from "cmdk";
import { Dialog } from "radix-ui";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { NavGroup } from "@/lib/nav/items";
import { NavIcon } from "@/components/shell/icons";
import { globalSearch, type SearchHit } from "@/app/(app)/shell-actions";
import { DEPTS, hrefFor, KINDS } from "@/lib/hq/types";

const HIT_ICON: Record<SearchHit["kind"], string> = { contact: "Users", opportunity: "KanbanSquare", conversation: "MessagesSquare", job: "Wrench", estimate: "FileText", invoice: "Receipt" };
type Doc = Awaited<ReturnType<typeof globalSearch>>["docs"][number];
const ROW = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13.5px] data-[selected=true]:bg-primary-soft data-[selected=true]:text-primary";
const GROUP = "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-muted";

export function CommandPalette({ open, onOpenChange, nav, hq = false }: { open: boolean; onOpenChange: (o: boolean) => void; nav: NavGroup[]; hq?: boolean }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [found, setFound] = useState<Doc[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return;
    let old = false;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await globalSearch(q);
        if (old) return;
        setHits(r.records);
        setFound(r.docs);
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => { old = true; clearTimeout(t); };
  }, [q]);

  const shown = q.trim().length < 2 ? [] : hits, docs = q.trim().length < 2 ? [] : found;
  const go = (href: string) => {
    onOpenChange(false);
    setQ("");
    router.push(href);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/25" />
        <Dialog.Content className="fixed left-1/2 top-[12vh] z-50 w-[92vw] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border bg-surface shadow-pop">
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Command shouldFilter={false} label="Command palette">
            <Command.Input
              value={q}
              onValueChange={setQ}
              placeholder={hq ? "Search anything, like “too expensive” or “RO manual”" : "Search customers, jobs, estimates and invoices, or jump to a page…"}
              className="h-14 w-full border-b bg-transparent px-5 text-[15px] outline-none placeholder:text-muted"
            />
            <Command.List className="max-h-[60vh] overflow-y-auto p-1">
              {loading && <Command.Loading><div className="px-3 py-2 text-[13px] text-muted">Searching…</div></Command.Loading>}
              {docs.length > 0 && (
                <Command.Group heading="Company knowledge" className={GROUP}>
                  {docs.map((d) => (
                    <Command.Item key={d.id} value={`doc-${d.id}`} onSelect={() => go(hrefFor(d))} className={ROW}>
                      <NavIcon name={KINDS[d.kind].icon} className="size-4 shrink-0 text-muted" />
                      <span className="min-w-0 truncate font-medium">{d.title}</span>
                      <span className="ml-auto shrink-0 text-[12px] text-muted">{d.status === "approved" ? `${KINDS[d.kind].label} · ${DEPTS[d.department]}` : "Not approved yet"}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {hq && q.trim().length > 3 && (
                <Command.Item value="ask" onSelect={() => go(`/ask?q=${encodeURIComponent(q.trim())}`)} className={ROW}>
                  <NavIcon name="CircleHelp" className="size-4 shrink-0 text-muted" /><span className="truncate">Ask Steady: “{q.trim()}”</span>
                </Command.Item>
              )}
              {shown.length > 0 && (
                <Command.Group heading="Records" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-muted">
                  {shown.map((h) => (
                    <Command.Item key={h.kind + h.id} value={h.kind + h.id} onSelect={() => go(h.href)} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13.5px] data-[selected=true]:bg-primary-soft data-[selected=true]:text-primary">
                      <NavIcon name={HIT_ICON[h.kind]} className="size-4 shrink-0 text-muted" />
                      <span className="font-medium">{h.label}</span>
                      <span className="truncate text-muted">{h.detail}</span>
                    </Command.Item>
                  ))}
                </Command.Group>
              )}
              {nav.map((g) => {
                const items = g.items.filter((i) => !q || (i.label + " " + (i.keywords ?? "")).toLowerCase().includes(q.toLowerCase()));
                if (!items.length) return null;
                return (
                  <Command.Group key={g.label} heading={g.label} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-muted">
                    {items.map((i) => (
                      <Command.Item key={i.href} value={i.href} onSelect={() => go(i.href)} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13.5px] data-[selected=true]:bg-primary-soft data-[selected=true]:text-primary">
                        <NavIcon name={i.icon} className="size-4 text-muted" /> {i.label}
                      </Command.Item>
                    ))}
                  </Command.Group>
                );
              })}
              {q.length >= 2 && !loading && shown.length === 0 && docs.length === 0 && !hq && <Command.Empty className="px-3 py-6 text-center text-[13px] text-muted">No matching records.</Command.Empty>}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
