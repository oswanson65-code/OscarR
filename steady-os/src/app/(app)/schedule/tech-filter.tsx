"use client";
import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/basic";
import type { Person } from "@/lib/backoffice/queries";

export function TechFilter({ people, value, week }: { people: Person[]; value: string; week: number }) {
  const router = useRouter();
  return (
    <Select aria-label="Show one person" value={value} onChange={(e) => router.push(`/schedule?w=${week}${e.target.value ? `&who=${encodeURIComponent(e.target.value)}` : ""}`)}>
      <option value="">Everyone</option>
      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </Select>
  );
}
