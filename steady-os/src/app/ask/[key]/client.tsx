"use client";
import { useState } from "react";
import { Card, Input, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { ASK_CONSENT } from "@/lib/own/consent";
import { askPublic } from "@/lib/own/lead-mutations";

const EMPTY = { name: "", phone: "", email: "", message: "", website: "" };

export function AskForm({ formKey, page, referrer }: { formKey: string; page: string; referrer: string }) {
  const [v, setV] = useState(EMPTY);
  const [consent, setConsent] = useState(false);
  const [sent, setSent] = useState(false);
  const { pending, run } = useRun();
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  if (sent) return <Card className="mt-5 p-5 text-[15px]" role="status"><p className="font-semibold">Thank you, we got it!</p><p className="mt-1 text-muted">We&apos;ll get back to you as soon as we can.</p></Card>;
  return (
    <form className="mt-5" onSubmit={(e) => { e.preventDefault(); run(() => askPublic({ ...v, key: formKey, smsConsent: consent, page, referrer }), () => setSent(true)); }}>
      <Card className="space-y-3 p-5">
        <Field label="Your name">{(id) => <Input id={id} autoComplete="name" required maxLength={160} value={v.name} onChange={set("name")} />}</Field>
        <Field label="Phone">{(id) => <Input id={id} type="tel" autoComplete="tel" maxLength={30} value={v.phone} onChange={set("phone")} required={!v.email} />}</Field>
        <Field label="Email">{(id) => <Input id={id} type="email" autoComplete="email" maxLength={200} value={v.email} onChange={set("email")} required={!v.phone} />}</Field>
        <Field label="Your question">{(id) => <Textarea id={id} rows={3} required maxLength={2000} value={v.message} onChange={set("message")} />}</Field>
        <div className="hidden" aria-hidden><input name="website" tabIndex={-1} autoComplete="off" value={v.website} onChange={set("website")} /></div>
        <label className="flex items-start gap-2.5 text-[12.5px] text-muted"><input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span>{ASK_CONSENT}</span></label>
        <Button className="h-11 w-full" disabled={pending}>{pending ? "Sending…" : "Send"}</Button>
      </Card>
      <Toaster />
    </form>
  );
}
