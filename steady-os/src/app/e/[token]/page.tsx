import { notFound } from "next/navigation";
import { cache } from "react";
import { Card } from "@/components/ui/basic";
import { PublicShell } from "@/components/backoffice/public-shell";
import { openPublicEstimate } from "@/lib/backoffice/flow";
import type { EstimateOption } from "@/lib/backoffice/types";
import { inTz } from "@/lib/server/format";
import { Approve } from "./client";

export const metadata = { title: { absolute: "Your estimate" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const };
const open = cache(openPublicEstimate);

export default async function PublicEstimate({ params }: { params: Promise<{ token: string }> }) {
  const e = await open((await params).token);
  if (!e) notFound();
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
  const note = e.status === "accepted" ? `Approved by ${e.signed_name} on ${inTz(e.decided_at, e.timezone, { month: "long", day: "numeric", year: "numeric" })}. Thank you! We will be in touch about the date.`
    : e.status === "declined" ? "You declined this estimate. Changed your mind? Give us a call."
    : e.status === "expired" ? "This estimate has expired. Contact us and we will send a new one." : null;
  return (
    <PublicShell brand={e.brand} name={e.company} home={e.home}>
      <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">{e.title}</h1>
      <p className="mt-1 text-[14px] text-muted">Estimate #{e.number}{e.full_name && ` for ${e.full_name}`}{!note && e.expires_on && ` · good until ${day(e.expires_on)}`}</p>
      {note && <Card role="status" className="mt-5 border-primary/30 bg-primary-soft p-4 text-[14.5px]">{note}</Card>}
      {e.message && <p className="mt-5 whitespace-pre-wrap text-[15px] leading-relaxed">{e.message}</p>}
      <Approve token={(await params).token} options={e.options as EstimateOption[]} taxRate={e.tax_rate} depositPercent={e.deposit_percent} open={!note} chosen={e.accepted_option_id} terms={e.terms} />
    </PublicShell>
  );
}
