"use client";
import { useCompany } from "@/components/company";
import { useState } from "react";
import { Badge, Card, CardBody, CardHeader, CardTitle, Input } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { ALERT_KINDS, ALERTS, type AlertKind } from "@/lib/own/alert-kinds";
import { connectPage, disconnectPage, saveLeadSettings } from "@/lib/own/lead-mutations";

export type PageInfo = { name: string; id: string; lastLead: string | null; error: string | null } | null;
type Props = { s: { leadOn: boolean; leadKey: string | null; leadTitle: string; alertPhone: string | null; alerts: AlertKind[] }; appUrl: string; texting: boolean; meta: { ready: boolean; verify: string; page: PageInfo } };

function Copy({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Field label={label} hint={hint}>{(id) => <div className="flex gap-2"><Input id={id} readOnly value={value} onFocus={(e) => e.target.select()} className="font-mono text-[12px]" />
      <Button type="button" variant="secondary" aria-label={`Copy: ${label}`} onClick={async () => { try { await navigator.clipboard.writeText(value); toast("Copied"); } catch { toast("Your browser blocked copying. Select the text and copy it.", "error"); } }}>Copy</Button></div>}</Field>
  );
}

export function LeadsForm({ s, appUrl, texting, meta }: Props) {
  const { company, t } = useCompany();
  const [v, setV] = useState({ leadOn: s.leadOn, leadTitle: s.leadTitle, alertPhone: s.alertPhone ?? "", alerts: s.alerts });
  const [page, setPage] = useState({ pageId: "", token: "" });
  const { pending, run } = useRun();
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => saveLeadSettings(v)); }}>
        <Card>
          <CardHeader><CardTitle>Your website</CardTitle><Badge tone={s.leadOn ? "success" : "neutral"}>{s.leadOn ? "On" : "Off"}</Badge></CardHeader>
          <CardBody className="space-y-3">
            <label className="flex items-center gap-2 text-[14px] font-medium"><input type="checkbox" checked={v.leadOn} onChange={(e) => setV({ ...v, leadOn: e.target.checked })} />Take leads and questions from your website</label>
            <p className="text-[13px] text-muted">Adds a button to the corner of your website. Visitors leave a name, a number and a question, and it shows up in Leads and your Inbox. You answer by text or email, so it isn&apos;t a live chat.</p>
            <Field label="Words on the button">{(id) => <Input id={id} required maxLength={80} value={v.leadTitle} onChange={(e) => setV({ ...v, leadTitle: e.target.value })} />}</Field>
            {s.leadOn && s.leadKey && <>
              <Copy label="Line to add to your website" value={`<script src="${appUrl}/w/${s.leadKey}" async></script>`} hint="Paste it in your website's footer or tracking code box, once." />
              <Copy label="Link to the form by itself" value={`${appUrl}/ask/${s.leadKey}`} hint="For a page button, a QR code or your Instagram profile." />
              <Copy label="Address for a form you already have" value={`${appUrl}/api/webhooks/leads/${s.leadKey}`} hint="Forms that can send to a web address (a webhook) can send here. It reads name, phone, email and message." />
            </>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader><CardTitle>Texts to your cell</CardTitle><Badge tone={texting ? "success" : "neutral"}>{texting ? "Ready" : "Waiting for Twilio"}</Badge></CardHeader>
          <CardBody className="space-y-3">
            {!texting && <p className="text-[13px] text-muted">You can fill this in now. Texts start once your own Twilio number is sending texts under Booking and messages.</p>}
            <Field label="Your cell number" hint="At night they wait until your quiet hours end.">{(id) => <Input id={id} type="tel" value={v.alertPhone} onChange={(e) => setV({ ...v, alertPhone: e.target.value })} />}</Field>
            <fieldset className="space-y-1.5"><legend className="mb-1 text-[13px] font-medium">Text me when</legend>
              {ALERT_KINDS.map((k) => <label key={k} className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={v.alerts.includes(k)} onChange={(e) => setV({ ...v, alerts: e.target.checked ? [...v.alerts, k] : v.alerts.filter((x) => x !== k) })} />{t(ALERTS[k])}</label>)}
            </fieldset>
          </CardBody>
        </Card>
        <Button className="w-full" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
      </form>
      <Card>
        <CardHeader><CardTitle>Facebook and Instagram lead forms</CardTitle><Badge tone={meta.page?.error ? "danger" : meta.page ? "success" : "neutral"}>{meta.page?.error ? "Needs attention" : meta.page ? "Connected" : "Not connected"}</Badge></CardHeader>
        <CardBody className="space-y-3 text-[14px]">
          {meta.page ? <>
            <p><span className="font-medium">{meta.page.name}</span> <span className="text-[12.5px] text-muted">{meta.page.id}</span></p>
            <p className="text-[13px] text-muted">{meta.page.lastLead ? `Last lead came in ${meta.page.lastLead}.` : "No lead has come in yet. Send a test one from Facebook's lead ads testing tool."}</p>
            {meta.page.error && <p className="text-[13px] text-danger">{meta.page.error}</p>}
            <Button type="button" variant="secondary" disabled={pending} onClick={() => run(disconnectPage)}>Disconnect</Button>
          </> : <p className="text-[13px] text-muted">Leads from your Facebook and Instagram ads come straight here{company.features.gohighlevel && ", without GoHighLevel in between"}.</p>}
          {!meta.ready ? <p className="text-[13px] text-muted">This needs a Facebook app first. Once its secret is added in Vercel, you can connect your page here.</p> : (
            <details open={!meta.page}><summary className="cursor-pointer text-[13px] text-primary">{meta.page ? "Change the page or its token" : "Connect your page"}</summary>
              <div className="mt-3 space-y-3">
                <Copy label="Callback address for the Facebook app" value={`${appUrl}/api/webhooks/meta`} />
                <Copy label="Verify token for the Facebook app" value={meta.verify} />
                <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => connectPage(page), () => setPage({ pageId: "", token: "" })); }}>
                  <Field label="Page ID">{(id) => <Input id={id} inputMode="numeric" required value={page.pageId} onChange={(e) => setPage({ ...page, pageId: e.target.value })} />}</Field>
                  <Field label="Page access token" hint="Stored encrypted and never shown again.">{(id) => <Input id={id} type="password" autoComplete="off" required value={page.token} onChange={(e) => setPage({ ...page, token: e.target.value })} />}</Field>
                  <Button disabled={pending}>{pending ? "Checking with Facebook…" : "Connect"}</Button>
                </form>
              </div>
            </details>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
