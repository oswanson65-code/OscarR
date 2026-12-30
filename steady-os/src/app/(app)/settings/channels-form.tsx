"use client";
import { useCompany } from "@/components/company";
import { useState } from "react";
import { Badge, Card, CardBody, CardHeader, CardTitle, Input, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { saveChannels } from "@/lib/own/mutations";
import { SCHEDULE_IDS, schedules, type ScheduleId } from "@/lib/own/schedules";
import type { ChannelSettings } from "@/lib/own/settings";
import { cn } from "@/lib/ui/cn";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MODES = { off: ["Off", "Nothing is sent."], approve: ["Ask me first", "Each message waits on the Approvals page."], auto: ["Send on its own", "Goes out by itself, never in quiet hours or to people who opted out."] } as const;

export function ChannelsForm({ s, people, suggestedSlug, appUrl, ready }: { s: ChannelSettings; people: { id: string; name: string }[]; suggestedSlug: string; appUrl: string; ready: { twilio: boolean; resend: boolean; flyra: boolean } }) {
  const [v, setV] = useState({
    ...s, phoneNumber: s.phoneNumber ?? "", forwardTo: s.forwardTo ?? "", emailFrom: s.emailFrom ?? "", emailReplyTo: s.emailReplyTo ?? "", bookingSlug: s.bookingSlug ?? suggestedSlug, bookingHost: s.bookingHost ?? "",
    bookingMinutes: String(s.bookingMinutes), bookingGapMinutes: String(s.bookingGapMinutes), bookingLeadHours: String(s.bookingLeadHours), bookingDaysAhead: String(s.bookingDaysAhead),
  });
  const { company, t } = useCompany();
  const plans = schedules(company);
  const [off, setOff] = useState("");
  const { pending, run } = useRun();
  type Text = "phoneNumber" | "forwardTo" | "missedCallText" | "emailFrom" | "emailReplyTo" | "mailingAddress" | "bookingSlug" | "bookingTitle" | "bookingIntro" | "bookingHost" | "bookingMinutes" | "bookingGapMinutes" | "bookingLeadHours" | "bookingDaysAhead";
  const on = (k: Text) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  const day = (d: number, h: [string, string] | null) => {
    const { [String(d)]: _, ...rest } = v.bookingHours; // eslint-disable-line @typescript-eslint/no-unused-vars
    setV({ ...v, bookingHours: h ? { ...rest, [d]: h } : rest });
  };
  const plan = (id: ScheduleId, p: Partial<{ on: boolean; texts: string[] }>) => setV({ ...v, followups: { ...v.followups, [id]: { ...v.followups[id], ...p } } });
  return (
    <form className="grid items-start gap-4 lg:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => saveChannels(v)); }}>
      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>Online booking</CardTitle><Badge tone={s.bookingOn ? "success" : "neutral"}>{s.bookingOn ? "On" : "Off"}</Badge></CardHeader>
          <CardBody className="grid grid-cols-2 gap-3">
            <label className="col-span-2 flex items-center gap-2 text-[14px] font-medium"><input type="checkbox" checked={v.bookingOn} onChange={(e) => setV({ ...v, bookingOn: e.target.checked })} />{t("Let customers book their own water test")}</label>
            <Field label="Booking page address" hint={v.bookingSlug ? `${appUrl}/book/${v.bookingSlug}` : undefined} className="col-span-2">{(id) => <Input id={id} maxLength={60} value={v.bookingSlug} onChange={on("bookingSlug")} />}</Field>
            <Field label="Page title" className="col-span-2">{(id) => <Input id={id} maxLength={120} value={v.bookingTitle} onChange={on("bookingTitle")} required />}</Field>
            <Field label="A line about the visit" className="col-span-2">{(id) => <Textarea id={id} rows={2} maxLength={400} value={v.bookingIntro} onChange={on("bookingIntro")} />}</Field>
            <Field label={t("Who runs water tests")} hint="Only this person's calendar blocks a time." className="col-span-2">{(id) => <Select id={id} className="w-full" value={v.bookingHost} onChange={on("bookingHost")}><option value="">Anyone, so every booking blocks the time</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
            <Field label="Visit length (minutes)">{(id) => <Input id={id} type="number" min="15" max="480" value={v.bookingMinutes} onChange={on("bookingMinutes")} required />}</Field>
            <Field label="Travel time between (minutes)">{(id) => <Input id={id} type="number" min="0" max="240" value={v.bookingGapMinutes} onChange={on("bookingGapMinutes")} required />}</Field>
            <Field label="Notice needed (hours)">{(id) => <Input id={id} type="number" min="0" max="168" value={v.bookingLeadHours} onChange={on("bookingLeadHours")} required />}</Field>
            <Field label="Days ahead people can book">{(id) => <Input id={id} type="number" min="1" max="90" value={v.bookingDaysAhead} onChange={on("bookingDaysAhead")} required />}</Field>
            <fieldset className="col-span-2 space-y-1.5"><legend className="mb-1 text-[13px] font-medium">Hours</legend>
              {DAYS.map((name, d) => {
                const h = v.bookingHours[d];
                return (
                  <div key={d} className="flex h-9 items-center gap-2 text-[14px]">
                    <label className="flex w-32 items-center gap-2"><input type="checkbox" checked={!!h} onChange={(e) => day(d, e.target.checked ? ["08:00", "17:00"] : null)} />{name}</label>
                    {h ? <><Input type="time" aria-label={`${name} from`} className="h-9 w-32" value={h[0]} onChange={(e) => day(d, [e.target.value, h[1]])} required /><span className="text-muted">to</span><Input type="time" aria-label={`${name} until`} className="h-9 w-32" value={h[1]} onChange={(e) => day(d, [h[0], e.target.value])} required /></> : <span className="text-muted">Closed</span>}
                  </div>
                );
              })}
            </fieldset>
            <div className="col-span-2 space-y-2">
              <Field label="Days off" hint="Holidays and vacations. Nobody can book these.">{(id) => <div className="flex gap-2"><Input id={id} type="date" value={off} onChange={(e) => setOff(e.target.value)} />
                <Button type="button" variant="secondary" disabled={!off} onClick={() => { setV({ ...v, bookingDaysOff: [...new Set([...v.bookingDaysOff, off])].sort() }); setOff(""); }}>Add</Button></div>}</Field>
              {v.bookingDaysOff.length > 0 && <ul className="flex flex-wrap gap-1.5">{v.bookingDaysOff.map((d) => {
                const label = new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
                return <li key={d}><button type="button" className="rounded-full border px-2.5 py-1 text-[12.5px] hover:bg-surface-muted" aria-label={`Remove ${label}`} onClick={() => setV({ ...v, bookingDaysOff: v.bookingDaysOff.filter((x) => x !== d) })}>{label} ×</button></li>;
              })}</ul>}
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>Texts and calls</CardTitle><Badge tone={ready.twilio ? "success" : "neutral"}>{ready.twilio ? "Twilio connected" : "Twilio not connected"}</Badge></CardHeader>
          <CardBody className="space-y-3">
            <Field label="Send texts through" hint={ready.twilio ? "Switch only after the phone companies have approved your number for business texting." : "Twilio can be chosen once its account keys are added in Vercel."}>{(id) => <Select id={id} className="w-full" value={v.smsVia} onChange={(e) => setV({ ...v, smsVia: e.target.value as typeof v.smsVia })}><option value="gohighlevel">{company.features.gohighlevel ? "GoHighLevel" : "Not set up yet"}</option><option value="flyra" disabled={!ready.flyra}>Your Flyra number</option><option value="twilio" disabled={!ready.twilio}>Your own Twilio number</option></Select>}</Field>
            <Field label="Business number" hint="Saving a number you own at Twilio points its calls and texts here.">{(id) => <Input id={id} type="tel" value={v.phoneNumber} onChange={on("phoneNumber")} />}</Field>
            <Field label="Ring this cell when someone calls" hint="You hear “Customer call” and press 1 to answer. If nobody does, it counts as missed and goes on your call list.">{(id) => <Input id={id} type="tel" value={v.forwardTo} onChange={on("forwardTo")} />}</Field>
            <Field label="Text back after a missed call" hint="Leave empty to turn it off. Sends at most once a day per person.">{(id) => <Textarea id={id} rows={3} maxLength={600} placeholder="Hi {first_name}, this is {company}. Sorry we missed your call! How can we help?" value={v.missedCallText} onChange={on("missedCallText")} />}</Field>
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>Email</CardTitle><Badge tone={ready.resend ? "success" : "neutral"}>{ready.resend ? "Resend connected" : "Resend not connected"}</Badge></CardHeader>
          <CardBody className="space-y-3">
            <Field label="Send email through" hint={ready.resend ? undefined : "Resend can be chosen once its key is added in Vercel."}>{(id) => <Select id={id} className="w-full" value={v.emailVia} onChange={(e) => setV({ ...v, emailVia: e.target.value as "resend" })}><option value="gohighlevel">{company.features.gohighlevel ? "GoHighLevel" : "Not set up yet"}</option><option value="resend" disabled={!ready.resend}>Your own domain, with Resend</option></Select>}</Field>
            <Field label="Send from">{(id) => <Input id={id} placeholder="Company <hello@example.com>" value={v.emailFrom} onChange={on("emailFrom")} />}</Field>
            <Field label="Replies go to" hint="Your normal inbox. Email replies don't show up in Conversations yet.">{(id) => <Input id={id} type="email" value={v.emailReplyTo} onChange={on("emailReplyTo")} />}</Field>
            <Field label="Mailing address" hint="Required by law at the bottom of business email. A PO box is fine.">{(id) => <Input id={id} maxLength={300} value={v.mailingAddress} onChange={on("mailingAddress")} />}</Field>
          </CardBody>
        </Card>
      </div>
      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>Follow-up schedules</CardTitle></CardHeader>
          <CardBody className="space-y-4">
            <fieldset className="grid gap-2 sm:grid-cols-3"><legend className="sr-only">When follow-ups send</legend>
              {(Object.keys(MODES) as (keyof typeof MODES)[]).map((m) => (
                <label key={m} className={cn("cursor-pointer rounded-xl border p-3 text-[12.5px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", v.followupMode === m && "border-primary bg-primary-soft")}>
                  <input type="radio" name="followups" className="sr-only" checked={v.followupMode === m} onChange={() => setV({ ...v, followupMode: m })} /><span className="block text-[13.5px] font-medium">{MODES[m][0]}</span><span className="text-muted">{MODES[m][1]}</span>
                </label>
              ))}
            </fieldset>
            <p className="text-[12.5px] text-muted">Only people who come in after you turn a schedule on are included.{company.features.gohighlevel && " Turn off the matching GoHighLevel workflow at the same time, so customers don't hear from you twice."}</p>
            {SCHEDULE_IDS.map((id) => {
              const d = plans[id], c = v.followups[id];
              return (
                <div key={id} className="space-y-1.5 border-t pt-3">
                  <label className="flex items-center gap-2 text-[14px] font-medium"><input type="checkbox" checked={c.on} onChange={(e) => plan(id, { on: e.target.checked })} />{d.name}</label>
                  <p className="text-[12.5px] text-muted">{d.when} {d.stops}{company.features.gohighlevel && ` Replaces “${d.replaces}” in GoHighLevel.`}</p>
                  <details><summary className="cursor-pointer text-[13px] text-primary">See and edit the {d.steps.length} messages</summary>
                    <div className="mt-2 space-y-2">{d.steps.map((st, i) => <Field key={i} label={st.label}>{(fid) => <Textarea id={fid} rows={3} maxLength={600} value={c.texts[i]} onChange={(e) => plan(id, { texts: c.texts.map((t, n) => (n === i ? e.target.value : t)) })} />}</Field>)}</div>
                  </details>
                </div>
              );
            })}
          </CardBody>
        </Card>
        <Button className="w-full" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
      </div>
    </form>
  );
}
