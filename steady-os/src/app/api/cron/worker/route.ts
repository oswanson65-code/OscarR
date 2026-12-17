import { NextResponse, type NextRequest } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { runWorker } from "@/lib/jobs/worker";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get("authorization"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const stats = await runWorker({ budgetMs: 50_000 });
  return NextResponse.json(stats);
}
