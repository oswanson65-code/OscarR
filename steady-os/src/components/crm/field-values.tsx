"use client";
import { useState } from "react";
import { Input, Select, Textarea } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/backoffice/fields";
import { useRun } from "@/components/backoffice/use-run";
import { showValue, type CustomField, type FieldValues } from "@/lib/company/fields";
import { saveFieldValues } from "@/lib/company/mutations";

const toText = (v: FieldValues[string] | undefined) => (v === undefined ? "" : typeof v === "boolean" ? (v ? "yes" : "no") : String(v));

/** A customer's answers to the company's own fields. Shows them, and edits them in place. */
export function FieldValuesForm({ contactId, fields, values, canEdit }: { contactId: string; fields: CustomField[]; values: FieldValues; canEdit: boolean }) {
  const saved = () => Object.fromEntries(fields.map((f) => [f.id, toText(values[f.id])]));
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<Record<string, string>>(saved);
  const { pending, run } = useRun();
  if (!editing) {
    return (
      <div className="space-y-2 text-[13px]">
        <dl className="space-y-1.5">{fields.map((f) => (
          <div key={f.id} className="flex justify-between gap-3"><dt className="text-muted">{f.label}</dt><dd className="min-w-0 whitespace-pre-wrap break-words text-right">{showValue(f, values[f.id]) || <span className="text-muted">Not filled in</span>}</dd></div>
        ))}</dl>
        {canEdit && <Button size="sm" variant="secondary" onClick={() => { setV(saved()); setEditing(true); }}>Edit details</Button>}
      </div>
    );
  }
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => saveFieldValues(contactId, v), () => setEditing(false)); }}>
      {fields.map((f) => {
        const p = { value: v[f.id] ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [f.id]: e.target.value }) };
        const choices = f.kind === "yes_no" ? [["yes", "Yes"], ["no", "No"]] : f.options.map((o) => [o, o]);
        return (
          <Field key={f.id} label={f.label}>{(id) =>
            f.kind === "choice" || f.kind === "yes_no" ? <Select id={id} className="w-full" {...p}><option value="">Not filled in</option>{choices.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
              : f.kind === "long_text" ? <Textarea id={id} rows={3} maxLength={2000} {...p} />
              : <Input id={id} type={f.kind === "date" ? "date" : "text"} inputMode={f.kind === "number" ? "decimal" : undefined} maxLength={200} {...p} />}
          </Field>
        );
      })}
      <div className="flex gap-2"><Button size="sm" disabled={pending}>{pending ? "Saving…" : "Save"}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
    </form>
  );
}
