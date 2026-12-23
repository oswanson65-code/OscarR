import { NextResponse, type NextRequest } from "next/server";
import { unsubscribe } from "@/lib/own/contacts";
import { rateLimit } from "@/lib/rate-limit";

/** One-click unsubscribe, called by the customer's mail app. */
export async function POST(req: NextRequest) {
  if (!rateLimit("unsubscribe", 300, 60_000)) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const ok = await unsubscribe(req.nextUrl.searchParams.get("t") ?? "");
  return NextResponse.json({ ok }, { status: ok ? 200 : 404 });
}
