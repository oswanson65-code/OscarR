import { notFound } from "next/navigation";
import { PublicShell } from "@/components/backoffice/public-shell";
import { askPage } from "@/lib/own/leads";
import { AskForm } from "./client";

export const metadata = { title: { absolute: "Ask us a question" }, robots: { index: false } };

export default async function AskPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ u?: string | string[]; r?: string | string[] }> }) {
  const { key } = await params;
  const q = await searchParams;
  const p = await askPage(key);
  if (!p) notFound();
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 1500) : "");
  return (
    <PublicShell brand={p.brand} name={p.company} home={p.home}>
      <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.03em]">{p.title}</h1>
      <p className="mt-1 text-[15px] text-muted">Leave your question and we&apos;ll get back to you.</p>
      <AskForm formKey={key} page={one(q.u)} referrer={one(q.r)} />
    </PublicShell>
  );
}
