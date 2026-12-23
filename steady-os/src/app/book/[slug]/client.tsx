"use client";
import { useState } from "react";
import { Card, Input, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { TEXT_CONSENT } from "@/lib/own/consent";
import { bookPublicVisit } from "@/lib/own/mutations";
import type { SlotDay } from "@/lib/own/slots";
import { cn } from "@/lib/ui/cn";

const EMPTY = { firstName: "", lastName: "", phone: "", email: "", address: "", city: "", postalCode: "", concerns: "", smsConsent: false, website: "" };
const chip = "cursor-pointer rounded-xl border bg-surface px-3 py-2.5 text-center text-[14px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";
const on = "border-primary bg-primary-soft font-medium ring-1 ring-primary";

export function BookingForm({ slug, days, timezone }: { slug: string; days: SlotDay[]; timezone: string }) {
  const [day, setDay] = useState(days[0]?.day ?? "");
  const [time, setTime] = useState("");
  const [v, setV] = useState(EMPTY);
  const { pending, run } = useRun();
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const date = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...o });
  const at = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" });
  const times = days.find((d) => d.day === day)?.times ?? [];
  if (days.length === 0) return <Card className="mt-6 p-5 text-[15px]">There are no open times online right now. Please call us and we will find one.</Card>;
  return (
    <form className="mt-6 space-y-5" onSubmit={(e) => { e.preventDefault(); run(() => bookPublicVisit({ ...v, slug, startsAt: time })); }}>
      <Card className="space-y-5 p-5">
        <fieldset><legend className="mb-2 text-[15px] font-semibold">Pick a day</legend>
          <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto p-0.5 sm:grid-cols-5">
            {days.map((d) => (
              <label key={d.day} className={cn(chip, d.day === day && on)}><input type="radio" name="day" className="sr-only" checked={d.day === day} onChange={() => { setDay(d.day); setTime(""); }} />
                <span className="block text-[12.5px] text-muted">{date(d.day, { weekday: "short" })}</span>{date(d.day, { month: "short", day: "numeric" })}</label>
            ))}
          </div>
        </fieldset>
        <fieldset><legend className="mb-2 text-[15px] font-semibold">Pick a time on {date(day, { weekday: "long", month: "long", day: "numeric" })}</legend>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {times.map((t) => <label key={t} className={cn(chip, t === time && on)}><input type="radio" name="time" required className="sr-only" checked={t === time} onChange={() => setTime(t)} />{at(t)}</label>)}
          </div>
        </fieldset>
      </Card>
      <Card className="grid grid-cols-2 gap-3 p-5">
        <h2 className="col-span-2 text-[15px] font-semibold">Where should we come?</h2>
        <Field label="First name">{(id) => <Input id={id} autoComplete="given-name" required maxLength={80} value={v.firstName} onChange={set("firstName")} />}</Field>
        <Field label="Last name">{(id) => <Input id={id} autoComplete="family-name" maxLength={80} value={v.lastName} onChange={set("lastName")} />}</Field>
        <Field label="Phone" className="max-sm:col-span-2">{(id) => <Input id={id} type="tel" autoComplete="tel" required maxLength={30} value={v.phone} onChange={set("phone")} />}</Field>
        <Field label="Email" className="max-sm:col-span-2">{(id) => <Input id={id} type="email" autoComplete="email" required maxLength={200} value={v.email} onChange={set("email")} />}</Field>
        <Field label="Street address" className="col-span-2">{(id) => <Input id={id} autoComplete="street-address" required maxLength={200} value={v.address} onChange={set("address")} />}</Field>
        <Field label="City">{(id) => <Input id={id} autoComplete="address-level2" required maxLength={80} value={v.city} onChange={set("city")} />}</Field>
        <Field label="ZIP code">{(id) => <Input id={id} inputMode="numeric" autoComplete="postal-code" required pattern="\d{5}" title="5-digit ZIP code" maxLength={5} value={v.postalCode} onChange={set("postalCode")} />}</Field>
        <Field label="What have you noticed about your water? (optional)" className="col-span-2">{(id) => <Textarea id={id} rows={3} maxLength={1000} value={v.concerns} onChange={set("concerns")} />}</Field>
        <div className="hidden" aria-hidden><input name="website" tabIndex={-1} autoComplete="off" value={v.website} onChange={set("website")} /></div>
        <label className="col-span-2 flex items-start gap-2.5 text-[13px] text-muted"><input type="checkbox" className="mt-0.5" checked={v.smsConsent} onChange={(e) => setV({ ...v, smsConsent: e.target.checked })} /><span>{TEXT_CONSENT}</span></label>
      </Card>
      <Button className="h-12 w-full text-[15px]" disabled={pending || !time}>{pending ? "One moment…" : time ? `Book ${date(day, { weekday: "short", month: "short", day: "numeric" })} at ${at(time)}` : "Pick a time to book"}</Button>
      <Toaster />
    </form>
  );
}
