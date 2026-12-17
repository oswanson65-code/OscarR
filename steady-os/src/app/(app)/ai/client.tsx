"use client";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { DropdownMenu } from "radix-ui";
import { MoreHorizontal } from "lucide-react";
import { Input } from "@/components/ui/basic";
import { report } from "@/components/ui/toast";
import { archiveThread, renameThread } from "@/lib/server/ai-mutations";

export function ThreadSearch({ q }: { q: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const [text, setText] = useState(q);
  useEffect(() => {
    const t = setTimeout(() => {
      if (text === q) return;
      const p = new URLSearchParams(sp.toString());
      if (text) p.set("q", text); else p.delete("q");
      router.replace(`/ai?${p.toString()}`);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" />;
}

export function ThreadMenu({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [, start] = useTransition();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="mr-1 mt-1.5 rounded p-1 text-muted opacity-0 hover:bg-surface group-hover:opacity-100 focus:opacity-100" aria-label={`Options for ${title}`}>
        <MoreHorizontal className="size-4" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" className="z-50 min-w-36 rounded-md border bg-surface p-1 text-[13px] shadow-lg">
          <DropdownMenu.Item className="cursor-pointer rounded px-2 py-1.5 outline-none data-[highlighted]:bg-surface-muted"
            onSelect={() => {
              const t = window.prompt("Rename conversation", title);
              if (t && t.trim() && t !== title) start(async () => { report(await renameThread(id, t)); router.refresh(); });
            }}>Rename</DropdownMenu.Item>
          <DropdownMenu.Item className="cursor-pointer rounded px-2 py-1.5 outline-none data-[highlighted]:bg-surface-muted"
            onSelect={() => start(async () => { report(await archiveThread(id)); router.replace("/ai"); router.refresh(); })}>Archive</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
