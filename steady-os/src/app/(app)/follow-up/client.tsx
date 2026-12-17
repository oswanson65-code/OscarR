"use client";
import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/basic";

export function KindFilter({ kind, kinds }: { kind: string; kinds: { id: string; label: string; count?: number }[] }) {
  const router = useRouter();
  return (
    <div className="mb-3">
      <Select value={kind} onChange={(e) => router.replace(e.target.value ? `/follow-up?kind=${e.target.value}` : "/follow-up")} aria-label="Follow-up type">
        <option value="">All types</option>
        {kinds.map((k) => <option key={k.id} value={k.id}>{k.label}{k.count ? ` (${k.count})` : ""}</option>)}
      </Select>
    </div>
  );
}
