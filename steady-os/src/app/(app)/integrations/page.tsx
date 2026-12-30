import { requirePage } from "@/lib/auth/context";
import { say } from "@/lib/company/profile";
import { withUser } from "@/lib/db";
import { env } from "@/lib/env";
import { GHL_SCOPES } from "@/lib/ghl/config";
import { Badge, Card, CardBody, CardHeader, CardTitle, PageHeader, Input, Label } from "@/components/ui/basic";
import { Button } from "@/components/ui/button";
import { connectWithPrivateToken, disconnectGhl, startGhlConnect, syncNow } from "./actions";
import { formatDistanceToNow } from "date-fns";
import { aiConfigured } from "@/lib/ai/provider";
import { FlyraCard } from "./flyra-card";
import { TestAnthropicButton } from "./anthropic-test";

export const metadata = { title: "Integrations" };

const STATUS: Record<string, { label: string; tone: "success" | "neutral" | "warning" | "danger" | "info" }> = {
  connected: { label: "Connected", tone: "success" },
  disconnected: { label: "Disconnected", tone: "neutral" },
  pending_configuration: { label: "Pending configuration", tone: "warning" },
  unavailable: { label: "Unavailable", tone: "neutral" },
  sandbox: { label: "Sandbox mode", tone: "info" },
  needs_reconnect: { label: "Needs reconnect", tone: "danger" },
  error: { label: "Error", tone: "danger" },
};

const MESSAGES: Record<string, string> = {
  connected: "GoHighLevel is connected. The first import is running; data appears over the next few minutes.",
  invalid_state: "That connection attempt expired or was started by someone else. Start again.",
  token_exchange_failed: "GoHighLevel did not accept the authorization. Check the app's client ID, secret and redirect URL.",
  location_mismatch: "That GoHighLevel sub-account is different from the one already mapped to this location.",
  already_mapped: "That GoHighLevel sub-account is already connected to another Steady CRM location.",
  not_a_location_install: "GoHighLevel did not say which sub-account the app was installed on. Connect again and pick the Steady Water Co sub-account.",
  choose_one_location: "The app is installed on more than one GoHighLevel sub-account. Connect again and pick only the one for this location.",
  location_token_failed: "GoHighLevel did not issue a sub-account token for this install. Connect again; if it keeps failing, uninstall the app in GoHighLevel first.",
  missing_code: "GoHighLevel returned without an authorization code.",
  forbidden: "You no longer have access to that location.",
};

const PLANNED: { name: string; phase: number; what: string }[] = [
  { name: "Meta Ads", phase: 3, what: "Spend, campaigns, creatives and lead ads" },
  { name: "Google Ads", phase: 3, what: "Spend, campaigns and offline conversions" },
  { name: "Google Analytics 4", phase: 3, what: "Website sessions and conversions" },
  { name: "Google Search Console", phase: 3, what: "Organic search performance" },
  { name: "Google Business Profile", phase: 3, what: "Calls, direction requests and reviews" },
  { name: "OpenAI Ads", phase: 3, what: "Only if an official advertiser API becomes available" },
  { name: "Stripe", phase: 4, what: "Payments, payment links and refunds" },
  { name: "American Water Warehouse", phase: 4, what: "Product catalog (CSV import unless an API is offered)" },
  { name: "Financing providers", phase: 4, what: "Financing applications and approvals" },
  { name: "Google Maps", phase: 4, what: "Addresses and route planning" },
  { name: "QuickBooks", phase: 5, what: "Accounting actuals, expenses and profit" },
  { name: "Gmail and Google Calendar", phase: 5, what: "Staff email and calendars, if needed beyond GoHighLevel" },
  { name: "Zapier, Make, n8n and webhooks", phase: 5, what: "Outbound events for other tools" },
];

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<{ ghl?: string }> }) {
  const ctx = await requirePage("integrations.manage");
  const { ghl } = await searchParams;
  const e = env();
  const appConfigured = !!(e.GHL_CLIENT_ID && e.GHL_CLIENT_SECRET && (e.ENCRYPTION_KEY || e.SUPABASE_JWT_SECRET));

  const data = await withUser(ctx.userId, async (tx) => {
    const [conn] = await tx<{ id: string; status: string; auth_type: string | null; external_account_id: string | null; scopes: string[]; last_sync_at: Date | null; last_success_at: Date | null; last_error: string | null; connected_at: Date | null }[]>`
      select id, status, auth_type, external_account_id, scopes, last_sync_at, last_success_at, last_error, connected_at
      from integration_connections where provider = 'gohighlevel' and location_id = ${ctx.location.id}`;
    const activity = conn
      ? await tx<{ level: string; message: string; created_at: Date }[]>`
          select level, message, created_at from integration_activity where connection_id = ${conn.id} order by created_at desc limit 15`
      : [];
    const runs = conn
      ? await tx<{ entity: string | null; kind: string; started_at: Date; finished_at: Date | null; records_upserted: number; error: string | null }[]>`
          select entity, kind, started_at, finished_at, records_upserted, error from sync_runs where connection_id = ${conn.id} order by started_at desc limit 10`
      : [];
    const [ai] = await tx<{ status: string; last_success_at: Date | null; last_error: string | null; last_sync_at: Date | null }[]>`
      select status, last_success_at, last_error, last_sync_at from integration_connections where provider = 'anthropic' and location_id = ${ctx.location.id}`;
    return { conn, activity, runs, ai };
  });

  const status = data.conn?.status ?? (appConfigured ? "disconnected" : "pending_configuration");
  const s = STATUS[status] ?? STATUS.disconnected;
  const connected = data.conn && ["connected", "error"].includes(data.conn.status);

  return (
    <div className="space-y-5">
      <PageHeader title="Integrations" description={`Connections for ${ctx.location.name}. A connector shows Connected only after a real credential has been stored.`} />
      {ghl && <div role="status" className="rounded-md border bg-surface px-3 py-2 text-[13px]">{MESSAGES[ghl] ? say(MESSAGES[ghl], ctx.company) : ghl}</div>}

      <FlyraCard ctx={ctx} />

      {ctx.company.features.gohighlevel && <Card>
        <CardHeader>
          <div>
            <CardTitle>GoHighLevel</CardTitle>
            <p className="text-[12.5px] text-muted">Source of truth for contacts, conversations, calendars, appointments and pipelines.</p>
          </div>
          <Badge tone={s.tone}>{s.label}</Badge>
        </CardHeader>
        <CardBody className="grid gap-5 md:grid-cols-2">
          <dl className="grid grid-cols-[140px_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-muted">Sync direction</dt><dd>Two-way: GoHighLevel → {ctx.company.product} by webhook and nightly reconciliation; pipeline moves, new leads and replies → GoHighLevel</dd>
            <dt className="text-muted">Auth method</dt><dd>{data.conn?.auth_type === "private_token" ? "Private integration token (no webhooks)" : data.conn ? "OAuth marketplace app" : "—"}</dd>
            <dt className="text-muted">GHL location ID</dt><dd className="font-mono text-[12px]">{data.conn?.external_account_id ?? "—"}</dd>
            <dt className="text-muted">Last successful sync</dt><dd>{data.conn?.last_success_at ? `${formatDistanceToNow(data.conn.last_success_at)} ago` : "Never"}</dd>
            <dt className="text-muted">Last error</dt><dd className={data.conn?.last_error ? "text-danger" : ""}>{data.conn?.last_error ?? "None"}</dd>
            <dt className="text-muted">Permissions</dt><dd className="text-[12px] text-muted">{(data.conn?.scopes?.length ? data.conn.scopes : [...GHL_SCOPES]).join(", ")}</dd>
            <dt className="text-muted">Redirect URL</dt><dd className="font-mono text-[12px] break-all">{new URL("/api/integrations/crm/callback", e.APP_URL).toString()}</dd>
            <dt className="text-muted">Webhook URL</dt><dd className="font-mono text-[12px] break-all">{new URL("/api/webhooks/crm", e.APP_URL).toString()}</dd>
          </dl>
          <div className="space-y-3">
            {!appConfigured && (
              <p className="rounded-md bg-warning/10 px-3 py-2 text-[13px] text-warning">
                Set GHL_CLIENT_ID and GHL_CLIENT_SECRET in Vercel to enable OAuth (an encryption key is also needed; the Supabase integration provides one). See docs/setup.md.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {appConfigured && (
                <form action={startGhlConnect}><Button>{connected ? "Reconnect" : status === "needs_reconnect" ? "Reconnect" : "Connect with OAuth"}</Button></form>
              )}
              {connected && <form action={syncNow}><Button variant="secondary">Sync now</Button></form>}
              {data.conn && data.conn.status !== "disconnected" && (
                <form action={disconnectGhl}><Button variant="secondary" className="text-danger">Disconnect</Button></form>
              )}
            </div>
            {!connected && e.GHL_PRIVATE_INTEGRATION_TOKEN && (
              <form action={connectWithPrivateToken} className="space-y-2 rounded-md border p-3">
                <p className="text-[12.5px] text-muted">Fallback for setup: connect using the private integration token on the server. Real-time webhooks do not arrive this way.</p>
                <Label htmlFor="ghlLocationId">GoHighLevel location ID</Label>
                <div className="flex gap-2"><Input id="ghlLocationId" name="ghlLocationId" required /><Button variant="secondary">Connect</Button></div>
              </form>
            )}
          </div>
        </CardBody>
        {(data.runs.length > 0 || data.activity.length > 0) && (
          <div className="grid gap-5 border-t p-4 md:grid-cols-2">
            <div>
              <h3 className="mb-2 text-[13px] font-semibold">Recent syncs</h3>
              <ul className="space-y-1 text-[12.5px]">
                {data.runs.map((r, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span>{r.kind} · {r.entity}</span>
                    <span className={r.error ? "text-danger" : "text-muted"}>{r.error ? "failed" : r.finished_at ? `${r.records_upserted} records` : "running"} · {formatDistanceToNow(r.started_at)} ago</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-2 text-[13px] font-semibold">Activity log</h3>
              <ul className="space-y-1 text-[12.5px]">
                {data.activity.map((a, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span className={a.level === "error" ? "text-danger" : a.level === "warn" ? "text-warning" : ""}>{a.message}</span>
                    <span className="shrink-0 text-muted">{formatDistanceToNow(a.created_at)} ago</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Card>}

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Anthropic ({ctx.company.ai})</CardTitle>
            <p className="text-[12.5px] text-muted">The AI model behind {ctx.company.ai}. The API key lives only in Vercel&apos;s environment variables, never in the database.</p>
          </div>
          <Badge tone={!aiConfigured() ? "neutral" : data.ai?.status === "error" ? "danger" : data.ai?.status === "connected" ? "success" : "info"}>
            {!aiConfigured() ? "Needs API key" : data.ai?.status === "error" ? "Error" : data.ai?.status === "connected" ? "Connected" : "Key added, not tested"}
          </Badge>
        </CardHeader>
        <CardBody className="grid gap-4 md:grid-cols-2">
          <dl className="grid grid-cols-[140px_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-muted">Model</dt><dd className="font-mono text-[12px]">{e.STEADY_AI_MODEL}</dd>
            <dt className="text-muted">Effort</dt><dd>{e.STEADY_AI_EFFORT}</dd>
            <dt className="text-muted">Last successful test</dt><dd>{data.ai?.last_success_at ? `${formatDistanceToNow(data.ai.last_success_at)} ago` : "Never"}</dd>
            <dt className="text-muted">Last error</dt><dd className={data.ai?.status === "error" ? "text-danger" : ""}>{data.ai?.status === "error" ? data.ai.last_error : "None"}</dd>
          </dl>
          <div className="space-y-2 text-[13px]">
            {aiConfigured() ? (
              <>
                <p className="text-muted">Checks the key and model with Anthropic. This uses no AI tokens and costs nothing.</p>
                <TestAnthropicButton />
              </>
            ) : (
              <p className="text-muted">
                Add <span className="font-mono text-[12px]">ANTHROPIC_API_KEY</span> in Vercel (Project → Settings → Environment Variables, Production), then redeploy.
                {ctx.company.ai} stays hidden until the key is there.
              </p>
            )}
          </div>
        </CardBody>
      </Card>

      <div>
        <h2 className="mb-2 text-sm font-semibold">Planned connectors</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PLANNED.filter((p) => ctx.company.template === "water_treatment" || p.name !== "American Water Warehouse").map((p) => (
            <Card key={p.name}>
              <CardBody className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium">{p.name}</span>
                  <Badge>Unavailable · Phase {p.phase}</Badge>
                </div>
                <p className="text-[12.5px] text-muted">{ctx.company.features.gohighlevel ? p.what : p.what.replace(", if needed beyond GoHighLevel", "")}</p>
              </CardBody>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
