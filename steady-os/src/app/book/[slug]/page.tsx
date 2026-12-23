import { notFound } from "next/navigation";
import { PublicShell } from "@/components/backoffice/public-shell";
import { bookingPage } from "@/lib/own/booking";
import { BookingForm } from "./client";

export const metadata = { title: { absolute: "Book a visit" }, robots: { index: false } };

export default async function BookPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await bookingPage(slug);
  if (!p) notFound();
  return (
    <PublicShell brand={p.brand} name={p.company} home={p.home}>
      <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">{p.title}</h1>
      <p className="mt-1 text-[15px] text-muted">{p.intro} Plan on about {p.minutes} minutes.</p>
      <BookingForm slug={slug} days={p.days} timezone={p.timezone} question={p.question} consent={p.consent} />
    </PublicShell>
  );
}
