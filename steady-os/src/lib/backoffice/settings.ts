import "server-only";
import type { Tx } from "@/lib/db";
import { messageSettings, type MessageSettings } from "@/lib/backoffice/types";

export type BackOfficeSettings = {
  taxRate: number; invoiceDueDays: number; estimateValidDays: number; paymentInstructions: string; paymentUrl: string | null;
  reviewUrl: string | null; estimateTerms: string; autoJob: boolean; autoInvoice: boolean; messageMode: "off" | "approve" | "auto"; messages: MessageSettings;
};

/** A location's back office settings, with the defaults when nothing has been saved yet. */
export async function loadSettings(tx: Tx, locationId: string): Promise<BackOfficeSettings> {
  const [r] = await tx<Record<string, never>[]>`select *, tax_rate::float as tax from back_office_settings where location_id = ${locationId}`;
  const s = (r ?? {}) as Record<string, unknown>;
  return {
    taxRate: (s.tax as number) ?? 0, invoiceDueDays: (s.invoice_due_days as number) ?? 7, estimateValidDays: (s.estimate_valid_days as number) ?? 30,
    paymentInstructions: (s.payment_instructions as string) ?? "", paymentUrl: (s.payment_url as string) ?? null, reviewUrl: (s.review_url as string) ?? null,
    estimateTerms: (s.estimate_terms as string) ?? "", autoJob: (s.auto_job as boolean) ?? true, autoInvoice: (s.auto_invoice as boolean) ?? true,
    messageMode: (s.message_mode as BackOfficeSettings["messageMode"]) ?? "approve", messages: messageSettings(s.messages),
  };
}
