import Link from "next/link";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { PublicShell } from "@/components/backoffice/public-shell";
import { openVisit } from "@/lib/own/booking";
import { inTz } from "@/lib/server/format";
import { CancelVisit } from "./client";

export const metadata = { title: { absolute: "Your visit" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function VisitPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const v = await openVisit(token);
  if (!v) notFound();
  const past = v.starts_at < new Date();
  const open = !past && (v.status === "booked" || v.status === "confirmed");
  return (
    <PublicShell brand={v.brand} name={v.company} home={v.home}>
      <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">{v.status === "cancelled" ? "This visit is cancelled" : open ? "You're booked" : "Your visit"}</h1>
      <Card className="mt-5 space-y-1 p-5 text-[15px]">
        <p className="font-semibold">{v.label}</p>
        <p>{inTz(v.starts_at, v.timezone, { weekday: "long", month: "long", day: "numeric" })} at {inTz(v.starts_at, v.timezone, { hour: "numeric", minute: "2-digit" })}</p>
        {v.address && <p className="text-muted">{v.address}</p>}
      </Card>
      {open && <><p className="mt-4 text-[14px] text-muted">Keep this page to check your time. Need a different one? Cancel here and book again.</p><CancelVisit token={token} /></>}
      {v.status === "cancelled" && v.slug && <Button asChild className="mt-4"><Link href={`/book/${v.slug}`}>Book another time</Link></Button>}
    </PublicShell>
  );
}
