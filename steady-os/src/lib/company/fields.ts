/** Extra customer fields a company adds for itself. Client-safe. */
export const FIELD_KINDS = { text: "Short text", long_text: "Long text", number: "Number", date: "Date", choice: "Pick one", yes_no: "Yes or no" } as const;
export type FieldKind = keyof typeof FIELD_KINDS;
export type CustomField = { id: string; label: string; kind: FieldKind; options: string[]; position: number };
export type FieldValue = string | number | boolean;
export type FieldValues = Record<string, FieldValue>;

export class FieldError extends Error {}

/** Checks one answer against its field. Null means it was left empty. */
export function readValue(f: CustomField, raw: unknown): FieldValue | null {
  const s = typeof raw === "boolean" ? (raw ? "yes" : "no") : String(raw ?? "").trim();
  if (s === "") return null;
  switch (f.kind) {
    case "number": {
      const n = Number(s.replace(/,/g, ""));
      if (!Number.isFinite(n)) throw new FieldError(`${f.label} has to be a number`);
      return n;
    }
    case "date":
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || new Date(`${s}T00:00:00Z`).toJSON()?.slice(0, 10) !== s) throw new FieldError(`${f.label} has to be a date`);
      return s;
    case "choice":
      if (!f.options.includes(s)) throw new FieldError(`Pick one of the choices for ${f.label}`);
      return s;
    case "yes_no":
      if (s !== "yes" && s !== "no") throw new FieldError(`${f.label} has to be yes or no`);
      return s === "yes";
    default: return s.slice(0, f.kind === "text" ? 200 : 2000);
  }
}

export function showValue(f: CustomField, v: FieldValue | undefined): string {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (f.kind === "date") return new Date(`${v}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  return typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 6 }) : v;
}
