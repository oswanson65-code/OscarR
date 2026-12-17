"use client";

import { Command } from "cmdk";
import { Dialog } from "radix-ui";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { User, Briefcase, MessageSquare } from "lucide-react";
import type { NavGroup } from "@/lib/nav/items";
import { NavIcon } from "@/components/shell/icons";
import { globalSearch, type SearchHit } from "@/app/(app)/shell-actions";

export function CommandPalette({ open, onOpenChange, nav }: { open: boolean; onOpenChange: (o: boolean) => void; nav: NavGroup[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        setHits(await globalSearch(q));
      } finally {
        setLoading(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const shown = q.trim().length < 2 ? [] : hits;
  const go = (href: string) => {
    onOpenChange(false);
    setQ("");
    router.push(href);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[#060a13]/45 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-[12vh] z-50 w-[92vw] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border bg-surface shadow-pop">
          <Dialog.Title className="sr-only">Command palette</Dialog.Title>
          <Command shouldFilter={false} label="Command palette">
            <Command.Input
              value={q}
              onValueChange={setQ}
              placeholder="Search customers, deals and conversations, or jump to a page…"
              className="h-14 w-full border-b bg-transparent px-5 text-[15px] outline-none placeholder:text-muted"
            />
            <Command.List className="max-h-[60vh] overflow-y-auto p-1">
              {loading && <Command.Loading><div className="px-3 py-2 text-[13px] text-muted">Searching…</div></Command.Loading>}
              {shown.length > 0 && (
                <Command.Group heading="Records" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:text-muted">
                  {shown.map((h) => (
                    <Command.Item key={h.kind + h.id} value={h.kind + h.id} onSelect={() => go(h.href)} className="flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-[13.5px] data-[selected=true]:bg-primary-soft data-[selected=true]:text-primary">
                      {h.kind === "contact" ? <User className="size-4 text-muted" /> : h.kind === "opportunity" ? <Briefcase className="size-4 text-muted" /> : <MessageSquare className="size-4 text-muted" />}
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
                        {i.phase && <span className="ml-auto text-[11px] text-muted">Phase {i.phase}</span>}
                      </Command.Item>
                    ))}
                  </Command.Group>
                );
              })}
              {q.length >= 2 && !loading && shown.length === 0 && <Command.Empty className="px-3 py-6 text-center text-[13px] text-muted">No matching records.</Command.Empty>}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
