import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { followUpRecommendations } from "@/lib/followup/recommend";
import { FOLLOW_UP_KINDS, type FollowUpKind } from "@/lib/followup/kinds";
import { aiConfigured } from "@/lib/ai/provider";
import { scoreBand } from "@/lib/scoring/lead-score";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { money, inTz } from "@/lib/server/format";
import { KindFilter } from "./client";

export const metadata = { title: "Follow-up center" };

export default async function FollowUpPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("leads.view");
  const sp = await searchParams;
  const kind = sp.kind && sp.kind in FOLLOW_UP_KINDS ? (sp.kind as FollowUpKind) : null;
  const recs = await withUser(ctx.userId, (tx) => followUpRecommendations(tx, ctx.location.id, { kinds: kind ? [kind] : undefined }));
  const ai = aiConfigured() && ctx.permissions.has("ai.use") && ctx.company.features.ai;
  const counts = recs.reduce<Record<string, number>>((m, r) => ((m[r.kind] = (m[r.kind] ?? 0) + 1), m), {});

  return (
    <div>
      <PageHeader
        title="Follow-up center"
        description={`${recs.length} customer${recs.length === 1 ? "" : "s"} to follow up with, most urgent first. Opt-outs, consent, quiet hours and frequency limits are checked for every one.`}
        actions={ctx.permissions.has("automations.manage") ? <Button asChild variant="secondary" size="sm"><Link href="/automation">Automations</Link></Button> : undefined}
      />
      <KindFilter kind={kind ?? ""} kinds={Object.entries(FOLLOW_UP_KINDS).map(([id, k]) => ({ id, label: say(k.label, ctx.company), count: counts[id] }))} />
      {recs.length === 0 ? (
        <EmptyState title="Everyone is followed up" body={say("New leads, unconfirmed water tests, no-shows, unanswered outreach, open estimates and quiet old leads appear here when they need a touch.", ctx.company)} />
      ) : (
        <Card>
          <Table>
            <thead><tr><Th>Customer</Th><Th>Why now</Th><Th>Score</Th><Th>Channel</Th><Th className="text-right">Next step</Th></tr></thead>
            <tbody>
              {recs.map((r) => {
                const band = r.score !== null ? scoreBand(r.score) : null;
                const prompt = `Draft a ${say(FOLLOW_UP_KINDS[r.kind].label, ctx.company).toLowerCase()} follow-up ${r.channel === "sms" ? "text" : "email"} for ${r.name} (contact id ${r.contactId}). Check their record first, then propose the message for approval.`;
                return (
                  <tr key={r.dedupe}>
                    <Td>
                      <Link href={r.href} className="font-medium text-primary hover:underline">{r.name}</Link>
                      <div className="text-[12px] text-muted">{say(FOLLOW_UP_KINDS[r.kind].label, ctx.company)}</div>
                    </Td>
                    <Td className="max-w-md text-[13px]">
                      {r.reason}
                      {r.appointmentAt && <span className="text-muted"> Appointment {inTz(r.appointmentAt, ctx.location.timezone, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.</span>}
                      {r.value ? <span className="text-muted"> {money(r.value)}.</span> : null}
                    </Td>
                    <Td>{band ? <Badge tone={band.tone}>{r.score} {band.label}</Badge> : <span className="text-muted">—</span>}</Td>
                    <Td className="text-[13px]">
                      {r.check.ok ? (r.channel === "sms" ? "Text" : "Email") : <span className="text-danger">{r.check.reason}</span>}
                      {r.check.ok && r.quietHoursNow && <div className="text-[11.5px] text-muted">Quiet hours: approved messages wait until morning</div>}
                    </Td>
                    <Td className="text-right">
                      {ai && r.check.ok ? (
                        <Button asChild size="sm" variant="secondary"><Link href={`/ai?prompt=${encodeURIComponent(prompt)}`}>Draft with {ctx.company.ai}</Link></Button>
                      ) : (
                        <Button asChild size="sm" variant="ghost"><Link href={r.href}>Open record</Link></Button>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}
