import Link from "next/link";
import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withSystem, withUser } from "@/lib/db";
import { ROLE_LABELS, type Role } from "@/lib/auth/permissions";
import { STEADY_STAGES } from "@/lib/ghl/mappers";
import { METRICS } from "@/lib/metrics/definitions";
import { Badge, Card, CardBody, CardHeader, CardTitle, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/basic";
import { ago } from "@/lib/server/format";
import { cn } from "@/lib/ui/cn";
import { sanitizeWeights, SCORE_FACTORS } from "@/lib/scoring/lead-score";
import { loadSettings } from "@/lib/backoffice/settings";
import { team } from "@/lib/backoffice/queries";
import { env } from "@/lib/env";
import { flyraOn } from "@/lib/flyra/client";
import { loadChannels, resendReady, twilioReady } from "@/lib/own/settings";
import { loadFields } from "@/lib/company/load";
import { CompanyForm } from "./company-form";
import { ChannelsForm } from "./channels-form";
import { LeadsForm } from "./leads-form";
import { PipelineEditor, PipelineHome } from "./pipeline-form";
import { TeamList, type Member } from "./team-form";
import { metaReady, metaVerifyToken } from "@/lib/own/meta";
import { ownsPipeline } from "@/lib/own/pipeline";
import { connected } from "@/lib/own/contacts";
import { OfficeForm } from "./office-form";
import { ScoringWeightsForm } from "./scoring-form";
import { BrandForm, CalendarKindSelect, InviteForm, LocationForm, MainPipelineSelect, MembershipControls, RevokeInvite, StageSelect, TargetInput } from "./client";

export const metadata = { title: "Settings" };

const TABS = [
  ["general", "Brand and location"],
  ["company", "Company words and fields"],
  ["office", "Back office"],
  ["channels", "Booking and messages"],
  ["leads", "Website and Facebook"],
  ["stages", "Pipeline"],
  ["calendars", "Calendars"],
  ["targets", "Targets"],
  ["scoring", "Lead scoring"],
  ["users", "Users and roles"],
] as const;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("settings.manage");
  const sp = await searchParams;
  const tab = TABS.some(([t]) => t === sp.tab) ? sp.tab! : "general";
  const canUsers = ctx.permissions.has("users.manage");
  const loc = ctx.location.id;
  const meanings = STEADY_STAGES.map(([v, l]) => ({ v, l: say(l, ctx.company) }));

  const data = await withUser(ctx.userId, async (tx) => {
    switch (tab) {
      case "general": {
        const [l] = await tx<{ name: string; timezone: string; qs: string; qe: string; zips: string[]; ghl_location_id: string | null; is_demo: boolean }[]>`
          select name, timezone, to_char(quiet_hours_start, 'HH24:MI') as qs, to_char(quiet_hours_end, 'HH24:MI') as qe,
            service_zip_codes as zips, ghl_location_id, is_demo from locations where id = ${loc}`;
        return { kind: "general" as const, l };
      }
      case "company": return { kind: "company" as const, fields: await loadFields(tx, ctx.organization.id) };
      case "office": return { kind: "office" as const, s: await loadSettings(tx, loc) };
      case "channels": return { kind: "channels" as const, s: await loadChannels(tx, loc), people: await team(tx, loc), flyra: await withSystem((sys) => flyraOn(sys, loc)) };
      case "leads": {
        const [page] = await withSystem((sys) => sys<{ name: string; id: string; last: Date | null; error: string | null }[]>`select page_name as name, page_id as id, last_lead_at as last, last_error as error from meta_pages where location_id = ${loc}`);
        return { kind: "leads" as const, s: await loadChannels(tx, loc), page: page ? { name: page.name, id: page.id, lastLead: page.last ? ago(page.last) : null, error: page.error } : null };
      }
      case "stages": {
        const stages = await tx<{ id: string; pipeline: string; name: string; steady_stage: string | null; opps: number; pipeline_id: string; open: number }[]>`
          select s.id, p.name as pipeline, s.name, s.steady_stage::text, (select count(*)::int from opportunities o where o.stage_id = s.id) as opps,
            s.pipeline_id, (select count(*)::int from opportunities o where o.stage_id = s.id and o.status = 'open') as open
          from pipeline_stages s join pipelines p on p.id = s.pipeline_id where s.location_id = ${loc} order by p.name, s.position`;
        const pipelines = await tx<{ id: string; name: string; is_default: boolean }[]>`select id, name, is_default from pipelines where location_id = ${loc} order by name`;
        return { kind: "stages" as const, stages, pipelines, own: await ownsPipeline(tx, loc), ghl: await withSystem((sys) => connected(sys, loc)) };
      }
      case "calendars": {
        const cals = await tx<{ id: string; name: string; kind: string; appts: number }[]>`
          select c.id, c.name, c.kind, (select count(*)::int from appointments a where a.calendar_id = c.id) as appts
          from calendars c where c.location_id = ${loc} order by c.name`;
        return { kind: "calendars" as const, cals };
      }
      case "targets": {
        const targets = Object.fromEntries((await tx<{ metric_id: string; target: number }[]>`
          select metric_id, target::float from metric_targets where location_id = ${loc} and period = 'month'`).map((t) => [t.metric_id, t.target]));
        return { kind: "targets" as const, targets };
      }
      case "scoring": {
        const [cfg] = await tx<{ weights: Record<string, number> }[]>`select weights from lead_scoring_config where location_id = ${loc}`;
        return { kind: "scoring" as const, weights: sanitizeWeights(cfg?.weights) };
      }
      default: {
        if (!canUsers) return { kind: "users" as const, members: [], invites: [], people: [] };
        const people = await tx<Member[]>`select ghl_id as id, coalesce(name, email::text, 'Team member') as name, coalesce(email::text, '') as email, active from ghl_users where location_id = ${loc} order by active desc, name`;
        const members = await tx<{ id: string; profile_id: string; email: string; full_name: string | null; role: Role; active: boolean; location: string | null }[]>`
          select m.id, m.profile_id, p.email::text, p.full_name, m.role, m.active, l.name as location
          from memberships m join profiles p on p.id = m.profile_id left join locations l on l.id = m.location_id
          where m.organization_id = ${ctx.organization.id} order by m.active desc, p.full_name nulls last, p.email`;
        const invites = await tx<{ id: string; email: string; role: Role; location: string | null; created_at: Date }[]>`
          select i.id, i.email::text, i.role, l.name as location, i.created_at from invitations i left join locations l on l.id = i.location_id
          where i.organization_id = ${ctx.organization.id} and i.accepted_at is null order by i.created_at desc`;
        return { kind: "users" as const, members, invites, people: [...people] };
      }
    }
  });

  return (
    <div>
      <PageHeader title="Settings" description={`${ctx.organization.name} · ${ctx.location.name}`} />
      <nav className="mb-4 flex flex-wrap gap-1 border-b" aria-label="Settings sections">
        {TABS.filter(([t]) => (t !== "users" || canUsers) && (t !== "calendars" || ctx.company.features.gohighlevel)).map(([t, label]) => (
          <Link key={t} href={`/settings?tab=${t}`} aria-current={tab === t ? "page" : undefined}
            className={cn("-mb-px border-b-2 px-3 py-2 text-sm", tab === t ? "border-primary font-medium" : "border-transparent text-muted hover:text-foreground")}>
            {label}
          </Link>
        ))}
      </nav>

      {data.kind === "scoring" && (
        <Card>
          <CardBody className="space-y-3">
            <p className="text-sm text-muted">
              Every lead gets a score from 0 to 100 built from these rules. Change how many points each rule adds or takes away (from -50 to 50).
              Scores are recalculated when you save. The score never uses sensitive personal details or guesses about income.
            </p>
            <ScoringWeightsForm
              factors={Object.entries(SCORE_FACTORS).map(([id, f]) => ({ id, label: say(f.label, ctx.company), standard: f.points }))}
              weights={data.weights}
            />
          </CardBody>
        </Card>
      )}

      {data.kind === "general" && data.l && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Brand</CardTitle></CardHeader>
            <CardBody>
              <p className="mb-3 text-sm text-muted">Applies to the whole organization. Colors update the sidebar and accents immediately.</p>
              <BrandForm brand={ctx.organization.brand} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Location</CardTitle>
              {data.l.is_demo && <Badge tone="warning">Demo location</Badge>}
            </CardHeader>
            <CardBody>
              <p className="mb-3 text-sm text-muted">
                {ctx.company.features.gohighlevel && <>GoHighLevel sub-account: {data.l.ghl_location_id ? <code>{data.l.ghl_location_id}</code> : "not connected"}. </>}Quiet hours block outbound SMS and email from {ctx.company.product}.
              </p>
              <LocationForm l={data.l} />
            </CardBody>
          </Card>
        </div>
      )}

      {data.kind === "company" && <CompanyForm profile={ctx.company.profile} fields={data.fields} />}

      {data.kind === "office" && <OfficeForm s={data.s} />}

      {data.kind === "channels" && (
        <ChannelsForm s={data.s} people={data.people} appUrl={env().APP_URL.replace(/\/$/, "")} ready={{ twilio: twilioReady(), resend: resendReady(), flyra: data.flyra }}
          suggestedSlug={ctx.organization.brand.displayName?.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) ?? ""} />
      )}

      {data.kind === "leads" && (
        <LeadsForm s={data.s} appUrl={env().APP_URL.replace(/\/$/, "")} texting={data.s.smsVia === "twilio" && twilioReady()} meta={{ ready: metaReady(), verify: metaReady() ? metaVerifyToken() : "", page: data.page }} />
      )}

      {data.kind === "stages" && ctx.company.features.gohighlevel && <div className="mb-4"><PipelineHome own={data.own} ghl={data.ghl} /></div>}
      {data.kind === "stages" && data.own && (
        <div className="space-y-4">
          {data.pipelines.length > 1 && (
            <label className="flex flex-wrap items-center gap-2 text-sm"><span className="font-medium">Main pipeline</span>
              <MainPipelineSelect value={data.pipelines.find((p) => p.is_default)?.id ?? ""} options={data.pipelines.map((p) => ({ v: p.id, l: p.name }))} />
              <span className="text-muted">Opens first on the Pipeline page. New leads go here.</span></label>
          )}
          {[...data.pipelines].sort((a, b) => Number(b.is_default) - Number(a.is_default)).map((p) => {
            const stages = data.stages.filter((s) => s.pipeline_id === p.id).map(({ id, name, steady_stage, open }) => ({ id, name, steady_stage, open }));
            // The key starts the form over with what was saved, so new stages get their real ids.
            return <PipelineEditor key={p.id + p.name + stages.map((s) => s.id + s.name + s.steady_stage).join()} pipeline={{ id: p.id, name: p.name }} stages={stages} meanings={meanings} />;
          })}
        </div>
      )}
      {data.kind === "stages" && !data.own && (
        data.stages.length === 0 ? <EmptyState title="No pipelines synced yet" body="Connect GoHighLevel under Integrations. Pipelines and stages appear here after the first sync." /> : (
          <Card>
            <CardBody className="text-sm text-muted">
              Map each GoHighLevel stage to a {say("Steady stage", ctx.company)}. Metrics such as qualified leads, close rate and estimate follow-ups rely on this mapping. New stages are guessed from their name; your choice always wins over the guess.
              <label className="mt-3 flex flex-wrap items-center gap-2 text-foreground">
                <span className="font-medium">Main pipeline</span>
                <MainPipelineSelect value={data.pipelines.find((p) => p.is_default)?.id ?? ""} options={data.pipelines.map((p) => ({ v: p.id, l: p.name }))} />
                <span className="text-muted">Opens first on the Pipeline page.</span>
              </label>
            </CardBody>
            <Table>
              <thead><tr><Th>Pipeline</Th><Th>GoHighLevel stage</Th><Th className="text-right">Opportunities</Th><Th>{say("Steady stage", ctx.company)}</Th></tr></thead>
              <tbody>
                {data.stages.map((s) => (
                  <tr key={s.id}>
                    <Td className="text-muted">{s.pipeline}</Td><Td>{s.name}</Td><Td className="text-right tabular-nums">{s.opps}</Td>
                    <Td><StageSelect id={s.id} value={s.steady_stage ?? ""} options={meanings} /></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )
      )}

      {data.kind === "calendars" && (
        data.cals.length === 0 ? <EmptyState title="No calendars synced yet" body="Calendars appear here after GoHighLevel is connected." /> : (
          <Card>
            <CardBody className="text-sm text-muted">Tell {ctx.company.product} what each calendar is for. Installation and service calendars are left out of booking, show and close rates.</CardBody>
            <Table>
              <thead><tr><Th>Calendar</Th><Th className="text-right">Appointments</Th><Th>Used for</Th></tr></thead>
              <tbody>
                {data.cals.map((c) => (
                  <tr key={c.id}><Td>{c.name}</Td><Td className="text-right tabular-nums">{c.appts}</Td><Td><CalendarKindSelect id={c.id} value={c.kind} /></Td></tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )
      )}

      {data.kind === "targets" && (
        <Card>
          <CardBody className="text-sm text-muted">Monthly targets for {ctx.location.name}. The dashboard compares each metric against its target. Leave a box empty for no target. Enter percentages as whole numbers, like 35 for 35%.</CardBody>
          <Table>
            <thead><tr><Th>Metric</Th><Th>Group</Th><Th>Monthly target</Th></tr></thead>
            <tbody>
              {METRICS.filter((m) => m.status === "live").map((m) => {
                const t = data.targets[m.id];
                const shown = t === undefined ? "" : String(m.format === "percent" ? Math.round(t * 1000) / 10 : t);
                return (
                  <tr key={m.id}>
                    <Td>{say(m.label, ctx.company)}</Td><Td className="text-muted">{m.group}</Td>
                    <Td><TargetInput metricId={m.id} initial={shown} suffix={m.format === "percent" ? "%" : m.format === "currency" ? "USD" : m.format === "minutes" ? "min" : ""} /></Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}

      {data.kind === "users" && canUsers && (
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>Invite a teammate</CardTitle></CardHeader>
            <CardBody><InviteForm roles={Object.entries(ROLE_LABELS).map(([v, l]) => ({ v, l }))} isOwner={ctx.roles.includes("owner")} locationName={ctx.location.name} /></CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>People who can sign in</CardTitle></CardHeader>
            <Table>
              <thead><tr><Th>Person</Th><Th>Scope</Th><Th>Role</Th><Th>Status</Th></tr></thead>
              <tbody>
                {data.members.map((m) => (
                  <tr key={m.id}>
                    <Td><div>{m.full_name ?? m.email}</div><div className="text-xs text-muted">{m.email}</div></Td>
                    <Td className="text-muted">{m.location ?? "All locations"}</Td>
                    <MembershipControls id={m.id} role={m.role} active={m.active} self={m.profile_id === ctx.userId}
                      roles={Object.entries(ROLE_LABELS).map(([v, l]) => ({ v, l }))} canOwner={ctx.roles.includes("owner")} />
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
          <TeamList people={data.people} />
          {data.invites.length > 0 && (
            <Card>
              <CardHeader><CardTitle>Pending invitations</CardTitle></CardHeader>
              <Table>
                <thead><tr><Th>Email</Th><Th>Role</Th><Th>Scope</Th><Th>Sent</Th><Th /></tr></thead>
                <tbody>
                  {data.invites.map((i) => (
                    <tr key={i.id}>
                      <Td>{i.email}</Td><Td>{ROLE_LABELS[i.role]}</Td><Td className="text-muted">{i.location ?? "All locations"}</Td>
                      <Td className="text-muted">{ago(i.created_at)}</Td><Td className="text-right"><RevokeInvite id={i.id} /></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
