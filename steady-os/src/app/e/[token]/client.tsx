"use client";
import { useState } from "react";
import { Check } from "lucide-react";
import { Badge, Card, Input, Label, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/toast";
import { LinesTable } from "@/components/backoffice/document";
import { useRun } from "@/components/backoffice/use-run";
import { approveEstimate, refuseEstimate } from "@/lib/backoffice/mutations";
import { leadOption, roundMoney, totals, usd, type EstimateOption } from "@/lib/backoffice/types";
import { cn } from "@/lib/ui/cn";

export function Approve({ token, options, taxRate, depositPercent, open, chosen, terms }: { token: string; options: EstimateOption[]; taxRate: number; depositPercent: number; open: boolean; chosen: string | null; terms: string }) {
  const [pick, setPick] = useState(chosen ?? leadOption(options).id);
  const [name, setName] = useState("");
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const { pending, run } = useRun();
  const current = options.find((o) => o.id === pick) ?? options[0];
  const t = totals(current.lines, current.discount, taxRate);
  return (
    <>
      {options.length > 1 && (
        <fieldset className="mt-6 grid gap-2.5 sm:grid-cols-2" disabled={!open}><legend className="mb-2 text-[14px] font-medium">{open ? "Pick the option you want" : "Options"}</legend>
          {options.map((o) => (
            <label key={o.id} className={cn("flex cursor-pointer items-start gap-3 rounded-2xl border bg-surface p-4 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", o.id === pick && "border-primary ring-1 ring-primary")}>
              <input type="radio" name="option" className="sr-only" checked={o.id === pick} onChange={() => setPick(o.id)} />
              <span aria-hidden className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border", o.id === pick && "border-primary bg-primary text-primary-foreground")}>{o.id === pick && <Check className="size-3.5" />}</span>
              <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">{o.name}{o.recommended && <Badge tone="info">Recommended</Badge>}</span>
                <span className="tabular block text-[18px] font-semibold">{usd(totals(o.lines, o.discount, taxRate).total)}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      <Card className="mt-5 p-5">
        <h2 className="text-[16px] font-semibold">{options.length > 1 ? current.name : "What is included"}</h2>
        {current.description && <p className="mt-1 text-[14px] text-muted">{current.description}</p>}
        <LinesTable lines={current.lines} {...t} />
        {depositPercent > 0 && <p className="mt-3 text-right text-[13.5px] text-muted">{depositPercent}% deposit when you approve: <strong className="tabular text-foreground">{usd(roundMoney((t.total * depositPercent) / 100))}</strong></p>}
      </Card>
      {terms && <details className="mt-4 rounded-2xl border bg-surface px-5 py-4 text-[13.5px]" open={open}><summary className="cursor-pointer font-medium">Terms</summary><p className="mt-2 whitespace-pre-wrap text-muted">{terms}</p></details>}
      {open && (
        <Card className="mt-5 p-5">
          {declining ? (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => refuseEstimate({ token, reason })); }}>
              <Label htmlFor="reason">Anything we should know? (optional)</Label>
              <Textarea id="reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="flex gap-2"><Button variant="secondary" type="button" onClick={() => setDeclining(false)}>Go back</Button><Button variant="danger" disabled={pending}>Decline estimate</Button></div>
            </form>
          ) : (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => approveEstimate({ token, optionId: current.id, name })); }}>
              <Label htmlFor="sign">Type your full name to approve</Label>
              <Input id="sign" autoComplete="name" required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className="h-12 text-[16px]" />
              <Button className="h-12 w-full text-[15px]" disabled={pending}>{pending ? "One moment…" : `Approve ${usd(t.total)}`}</Button>
              <p className="text-[12.5px] text-muted">Typing your name is your signature. You agree to the work, price{terms ? ", and terms" : ""} above.</p>
              <button type="button" className="text-[13px] text-muted underline" onClick={() => setDeclining(true)}>No thanks</button>
            </form>
          )}
        </Card>
      )}
      <Toaster />
    </>
  );
}
