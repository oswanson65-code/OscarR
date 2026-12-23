import { z } from "zod";
import { FlowError } from "@/lib/backoffice/flow";
import { leadFields, parseLead } from "@/lib/own/lead-form";
import { receiveWebsiteLead } from "@/lib/own/leads";
import { rateLimit } from "@/lib/rate-limit";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });

/** Any form, on any website, can send a lead here as JSON or as a normal form. The key in the address names the company. */
export async function POST(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const type = req.headers.get("content-type") ?? "";
  const json = type.includes("json");
  const reply = (status: number, message: string) => json
    ? Response.json(status < 300 ? { ok: true } : { ok: false, error: message }, { status, headers: CORS })
    : new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${message}</title><p style="font:18px system-ui;margin:3rem auto;max-width:30rem;padding:0 1rem">${message}</p></html>`, { status, headers: { ...CORS, "Content-Type": "text/html; charset=utf-8" } });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  if (!rateLimit(`lead:${ip}`, 10, 60_000)) return reply(429, "Too many tries. Wait a minute and try again.");
  if (Number(req.headers.get("content-length") ?? 0) > 50_000) return reply(413, "That is too long.");
  try {
    const raw = json ? await req.json() : Object.fromEntries([...await req.formData()].filter(([, v]) => typeof v === "string"));
    const v = parseLead(leadFields(raw), { ip, referer: req.headers.get("referer") });
    if (v) await receiveWebsiteLead(key, v); // null: a bot filled in the hidden field, so it is told all went well
    return reply(200, "Thank you! We got your message and will be in touch soon.");
  } catch (e) {
    if (e instanceof z.ZodError) return reply(422, e.issues[0]?.message ?? "Check the form and try again.");
    if (e instanceof FlowError) return reply(404, e.message);
    if (e instanceof SyntaxError || e instanceof TypeError) return reply(400, "The form could not be read.");
    console.error(e);
    return reply(500, "Something went wrong. Please call us.");
  }
}
