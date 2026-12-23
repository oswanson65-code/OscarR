import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { runAllFollowups } from "@/lib/own/followups";
import { drain } from "@/lib/jobs/drain";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  await runAllFollowups().catch((e) => console.error("follow-ups failed", e));
  await drain(45_000);
  return NextResponse.json({ ok: true });
}
