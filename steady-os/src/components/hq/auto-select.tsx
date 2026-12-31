"use client";
import { Select } from "@/components/ui/basic";

/** A filter that applies as soon as it changes. */
export function AutoSelect({ name, label, value, options }: { name: string; label: string; value: string; options: [string, string][] }) {
  return <Select key={value} name={name} aria-label={label} defaultValue={value} onChange={(e) => e.currentTarget.form?.requestSubmit()} className="max-w-full">{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>;
}
