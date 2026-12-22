/**
 * Demo seed for LOCAL development only.
 *
 * Creates a clearly labelled demo location ("Demo · Sample data", is_demo = true) with sample leads,
 * a pipeline, appointments, conversations and one sign-in user per role. Every record is marked
 * local_only, so nothing is ever pushed to GoHighLevel, and demo locations are excluded from
 * outbound sending. Refuses to run unless DATABASE_URL points at localhost.
 *
 *   npm run db:seed-demo
 */
import postgres from "postgres";
import { recomputeActions } from "@/lib/actions/engine";
import { withSystem } from "@/lib/db";
import { ensureAutomations } from "@/lib/automations/run";
import { storeWorkflows } from "@/lib/workflows/sync";
import { ROLES, ROLE_LABELS } from "@/lib/auth/permissions";

const url = process.env.DATABASE_URL ?? "";
if (!/@(localhost|127\.0\.0\.1)(:|\/)/.test(url)) {
  console.error("Refusing to seed: DATABASE_URL must point at a localhost database.");
  process.exit(1);
}
const sql = postgres(url, { prepare: false, max: 1, onnotice: () => {} });

// Small deterministic PRNG so the demo looks the same every time.
let seed = 20261217;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const chance = (p: number) => rnd() < p;
const DAY = 86400_000;

const FIRST = ["James", "Maria", "Robert", "Linda", "Michael", "Patricia", "David", "Jennifer", "William", "Elizabeth", "Chris", "Ashley", "Daniel", "Megan", "Kevin", "Laura", "Brian", "Nicole", "Jason", "Rachel", "Tyler", "Hannah", "Marcus", "Tanya"];
const LAST = ["Johnson", "Williams", "Brown", "Davis", "Miller", "Wilson", "Moore", "Taylor", "Anderson", "Thomas", "Jackson", "White", "Harris", "Martin", "Thompson", "Garcia", "Clark", "Lewis", "Walker", "Hall"];
const ZIPS = ["28202", "28203", "28205", "28207", "28209", "28210", "28226", "28277", "28078", "28031", "28036", "28105", "28173"];
const SOURCES = [
  { source: "Facebook Ads", medium: "paid_social", campaigns: ["Hard Water Fall Promo", "Free Water Test", "Well Water Owners"] },
  { source: "Google Ads", medium: "cpc", campaigns: ["Water Softener Charlotte", "RO System Install"] },
  { source: "Google LSA", medium: "lsa", campaigns: ["LSA Water Treatment"] },
  { source: "Referral", medium: "referral", campaigns: [null] },
  { source: "Website", medium: "organic", campaigns: [null] },
] as const;
const CONCERNS = ["Hard water spots on dishes", "Chlorine taste", "Well water smells like sulfur", "Scale build-up in water heater", "Worried about PFAS", "Dry skin and hair", "Orange staining in tubs"];
const STAGES: [string, string][] = [
  ["New lead", "new_lead"], ["Attempting contact", "attempting_contact"], ["Contacted", "contacted"], ["Water test booked", "water_test_booked"],
  ["Water test completed", "water_test_completed"], ["Estimate sent", "estimate_sent"], ["Financing pending", "financing_pending"],
  ["Closed won", "closed_won"], ["Install scheduled", "installation_scheduled"], ["Closed lost", "closed_lost"], ["Nurture", "long_term_nurture"],
];
const REPS = [{ id: "demo_rep_1", name: "Jordan Reyes (demo)" }, { id: "demo_rep_2", name: "Casey Morgan (demo)" }, { id: "demo_rep_3", name: "Taylor Brooks (demo)" }];

async function main() {
  const now = Date.now();
  await sql.begin(async (tx) => {
    // Organization: reuse the first one (from bootstrap) or create one.
    let [org] = await tx<{ id: string }[]>`select id from organizations order by created_at limit 1`;
    if (!org) [org] = await tx<{ id: string }[]>`insert into organizations (name) values ('Steady Water Co.') returning id`;
    const old = await tx<{ id: string }[]>`select id from locations where organization_id = ${org.id} and slug = 'demo'`;
    if (old.length) {
      console.log("Removing previous demo location data");
      await tx`delete from locations where id = ${old[0].id}`;
    }
    const [loc] = await tx<{ id: string }[]>`insert into locations (organization_id, name, slug, timezone, is_demo, service_zip_codes)
      values (${org.id}, 'Demo · Sample data', 'demo', 'America/New_York', true, ${ZIPS}) returning id`;

    // One dev user per role, scoped to the demo location (owner is org-wide).
    for (const role of ROLES) {
      const email = `${role.replace(/_/g, "-")}@demo.steady.test`;
      let [u] = await tx<{ id: string }[]>`select id from auth.users where email = ${email}`;
      if (!u) [u] = await tx<{ id: string }[]>`insert into auth.users (email, raw_user_meta_data) values (${email}, ${tx.json({ full_name: `${ROLE_LABELS[role]} (demo)` })}) returning id`;
      await tx`insert into memberships (organization_id, location_id, profile_id, role)
        select ${org.id}, ${role === "owner" ? null : loc.id}, ${u.id}, ${role}
        where not exists (select 1 from memberships where profile_id = ${u.id} and role = ${role} and organization_id = ${org.id}
          and location_id is not distinct from ${role === "owner" ? null : loc.id})`;
      await tx`update profiles set default_location_id = ${loc.id} where id = ${u.id}`;
    }
    const [salesUser] = await tx<{ id: string }[]>`select id from profiles where email = 'sales-rep@demo.steady.test'`;
    for (const [i, r] of REPS.entries()) {
      await tx`insert into ghl_users (location_id, ghl_id, name, profile_id) values (${loc.id}, ${r.id}, ${r.name}, ${i === 0 ? salesUser.id : null})`;
    }

    const [pl] = await tx<{ id: string }[]>`insert into pipelines (location_id, ghl_id, name, is_default) values (${loc.id}, 'demo_pipeline', 'Residential sales (demo)', true) returning id`;
    const stage: Record<string, string> = {};
    for (const [i, [name, steady]] of STAGES.entries()) {
      const [s] = await tx<{ id: string }[]>`insert into pipeline_stages (pipeline_id, location_id, ghl_id, name, position, steady_stage)
        values (${pl.id}, ${loc.id}, ${"demo_stage_" + i}, ${name}, ${i}, ${steady}) returning id`;
      stage[steady] = s.id;
    }
    const [wt] = await tx<{ id: string }[]>`insert into calendars (location_id, ghl_id, name, kind) values (${loc.id}, 'demo_cal_wt', 'Free water test (demo)', 'water_test') returning id`;
    const [inst] = await tx<{ id: string }[]>`insert into calendars (location_id, ghl_id, name, kind) values (${loc.id}, 'demo_cal_inst', 'Installations (demo)', 'installation') returning id`;

    let n = 0;
    for (let d = 89; d >= 0; d--) {
      const perDay = d < 2 ? 4 : 1 + Math.floor(rnd() * 3);
      for (let k = 0; k < perDay; k++) {
        n++;
        const created = new Date(now - d * DAY - Math.floor(rnd() * 10) * 3600_000);
        const src = pick(SOURCES);
        const campaign = pick(src.campaigns);
        const rep = pick(REPS);
        const first = pick(FIRST), last = pick(LAST);
        const phone = `+1704555${String(1000 + n).slice(-4)}`;
        const fresh = now - created.getTime() < 3 * 3600_000;
        const contacted = !fresh && chance(0.88);
        const firstContact = contacted ? new Date(created.getTime() + (3 + Math.floor(rnd() * (chance(0.7) ? 20 : 240))) * 60_000) : null;
        const [c] = await tx<{ id: string }[]>`insert into contacts (organization_id, location_id, ghl_id, first_name, last_name, email, phone, city, state,
            postal_code, source, assigned_ghl_user_id, customer_concerns, ghl_created_at, ghl_updated_at, first_contacted_at, sync_state, tags)
          values (${org.id}, ${loc.id}, ${"demo_c_" + n}, ${first}, ${last}, ${`${first}.${last}${n}@example.com`.toLowerCase()}, ${phone}, 'Charlotte', 'NC',
            ${pick(ZIPS)}, ${src.source}, ${rep.id}, ${pick(CONCERNS)}, ${created}, ${created}, ${firstContact}, 'local_only', ${["demo"]}) returning id`;
        await tx`insert into lead_attribution (contact_id, location_id, first_source, first_medium, first_campaign, first_touch_at, last_source, last_medium, last_campaign, last_touch_at)
          values (${c.id}, ${loc.id}, ${src.source}, ${src.medium}, ${campaign}, ${created}, ${src.source}, ${src.medium}, ${campaign}, ${created})`;
        await tx`insert into consent_records (contact_id, location_id, channel, status, method, evidence)
          values (${c.id}, ${loc.id}, 'sms', 'granted', 'form', ${tx.json({ demo: true })})`;

        // Funnel: ~50% book, ~80% show, ~35% close (Oscar's planning assumptions).
        const books = contacted && chance(0.5);
        const apptAt = books ? new Date(created.getTime() + (1 + Math.floor(rnd() * 6)) * DAY + 10 * 3600_000) : null;
        const happened = apptAt !== null && apptAt.getTime() < now;
        const showed = happened && chance(0.8);
        const won = showed && chance(0.35);
        const lost = showed && !won && chance(0.5);
        const value = Math.round((2500 + rnd() * 4500) / 50) * 50;
        let steady = !contacted ? "new_lead" : !books ? (chance(0.5) ? "attempting_contact" : chance(0.6) ? "contacted" : "long_term_nurture")
          : !happened ? "water_test_booked" : !showed ? "water_test_booked" : won ? (chance(0.5) ? "closed_won" : "installation_scheduled")
          : lost ? "closed_lost" : chance(0.5) ? "estimate_sent" : "financing_pending";
        if (steady === "long_term_nurture" && d < 7) steady = "contacted";
        const status = won ? "won" : lost ? "lost" : "open";
        const wonAt = won ? new Date(apptAt!.getTime() + Math.floor(rnd() * 5) * DAY) : null;
        const [o] = await tx<{ id: string }[]>`insert into opportunities (organization_id, location_id, ghl_id, contact_id, pipeline_id, stage_id, name, status,
            monetary_value, assigned_ghl_user_id, source, lost_reason, stage_entered_at, won_at, ghl_created_at, ghl_updated_at, sync_state)
          values (${org.id}, ${loc.id}, ${"demo_o_" + n}, ${c.id}, ${pl.id}, ${stage[steady]}, ${`${first} ${last} - water treatment`}, ${status},
            ${steady === "new_lead" || steady === "attempting_contact" ? 0 : value}, ${rep.id}, ${src.source},
            ${lost ? pick(["Price", "Went with competitor", "Renting, landlord declined", "Financing declined"]) : null},
            ${new Date(Math.min(now, created.getTime() + 2 * DAY))}, ${wonAt && wonAt.getTime() > now ? new Date(now - 3600_000) : wonAt},
            ${created}, ${new Date(Math.min(now, created.getTime() + 2 * DAY))}, 'local_only') returning id`;
        const path = ["new_lead", ...(contacted ? ["contacted"] : []), ...(books ? ["water_test_booked"] : []), ...(showed ? ["water_test_completed"] : [])];
        if (!path.includes(steady)) path.push(steady);
        let prev: string | null = null;
        for (const [i, p] of path.entries()) {
          await tx`insert into opportunity_stage_history (opportunity_id, location_id, from_stage_id, to_stage_id, to_status, changed_at)
            values (${o.id}, ${loc.id}, ${prev}, ${stage[p]}, ${p === steady ? status : "open"}, ${new Date(Math.min(now, created.getTime() + i * DAY * 0.8))})`;
          prev = stage[p];
        }
        if (apptAt) {
          const st = !happened ? (chance(0.5) ? "confirmed" : "booked") : showed ? "showed" : "noshow";
          await tx`insert into appointments (location_id, ghl_id, calendar_id, contact_id, title, kind, status, starts_at, ends_at, address, assigned_ghl_user_id, ghl_created_at)
            values (${loc.id}, ${"demo_a_" + n}, ${wt.id}, ${c.id}, ${`Free water test - ${first} ${last}`}, 'water_test', ${st}, ${apptAt},
              ${new Date(apptAt.getTime() + 3600_000)}, ${`${100 + n} Sample St, Charlotte, NC`}, ${rep.id}, ${firstContact})`;
        }
        if (won && wonAt) {
          const instAt = new Date(wonAt.getTime() + 7 * DAY);
          await tx`insert into appointments (location_id, ghl_id, calendar_id, contact_id, title, kind, status, starts_at, ends_at, assigned_ghl_user_id, ghl_created_at)
            values (${loc.id}, ${"demo_i_" + n}, ${inst.id}, ${c.id}, ${`Install - ${first} ${last}`}, 'installation', ${instAt.getTime() < now ? "showed" : "confirmed"},
              ${instAt}, ${new Date(instAt.getTime() + 4 * 3600_000)}, ${rep.id}, ${wonAt})`;
        }

        // Conversation: first inbound form message, outbound reply when contacted, sometimes an unanswered inbound.
        // Most leads arrive by form (no message); some text in first. Contact rate then depends on replies.
        const msgs: { dir: "inbound" | "outbound"; ch: string; body: string; at: Date; dur?: number }[] = [];
        if (chance(0.3)) msgs.push({ dir: "inbound", ch: "sms", body: `Hi, I saw your ad. ${pick(CONCERNS)}.`, at: new Date(created.getTime() + 60_000) });
        if (firstContact) {
          const call = chance(0.5);
          const connected = books || chance(0.45);
          msgs.push({ dir: "outbound", ch: call ? "call" : "sms", body: call ? "Call" : "Thanks for reaching out to Steady Water Co.! When is a good time for a free in-home water test?", at: firstContact, dur: call && connected ? 140 : 0 });
          if (!call && connected) msgs.push({ dir: "inbound", ch: "sms", body: books ? "Thursday afternoon works." : "Thanks, I'll think about it.", at: new Date(firstContact.getTime() + 25 * 60_000) });
        }

        if (d < 4 && chance(0.25)) msgs.push({ dir: "inbound", ch: "sms", body: pick(["How much does a softener cost?", "Can you come out Saturday?", "Is the water test really free?", "Do you offer financing?"]), at: new Date(Math.min(now - 20 * 60_000, created.getTime() + 5 * 3600_000)) });
        if (d < 3 && chance(0.12)) msgs.push({ dir: "inbound", ch: "call", body: "Missed call", at: new Date(now - Math.floor(rnd() * 20) * 3600_000), dur: 0 });
        msgs.sort((a, b) => a.at.getTime() - b.at.getTime());
        if (msgs.length > 0) {
          const [cv] = await tx<{ id: string }[]>`insert into conversations (location_id, ghl_id, contact_id) values (${loc.id}, ${"demo_cv_" + n}, ${c.id}) returning id`;
          for (const [i, m] of msgs.entries()) {
            await tx`insert into messages (location_id, conversation_id, contact_id, ghl_id, channel, direction, body, status, call_duration_seconds, sent_at)
              values (${loc.id}, ${cv.id}, ${c.id}, ${`demo_m_${n}_${i}`}, ${m.ch}, ${m.dir}, ${m.ch === "call" ? null : m.body},
                ${m.ch === "call" && !m.dur ? "no-answer" : "delivered"}, ${m.ch === "call" ? m.dur ?? 0 : null}, ${m.at})`;
          }
          const lastMsg = msgs[msgs.length - 1];
          await tx`update conversations set last_message_at = ${lastMsg.at}, last_message_preview = ${lastMsg.body.slice(0, 140)},
            last_message_direction = ${lastMsg.dir}, unread_count = ${lastMsg.dir === "inbound" ? 1 : 0} where id = ${cv.id}`;
        }
        if (won) await tx`update contacts set lifecycle = 'customer' where id = ${c.id}`;
      }
    }

    for (const [id, t] of [["total_leads", 180], ["booking_rate", 0.5], ["show_rate", 0.8], ["close_rate", 0.35], ["won_value", 100000], ["lead_response_time", 5]] as const) {
      await tx`insert into metric_targets (location_id, metric_id, period, target) values (${loc.id}, ${id}, 'month', ${t})`;
    }
    // Sample ad spend for this month and the four before it, plus a typical install cost, so Lead sources has something to show.
    await tx`update locations set direct_cost_per_install = 1900 where id = ${loc.id}`;
    const today = new Date(now);
    for (let back = 0; back < 5; back++) {
      const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1)).toISOString().slice(0, 10);
      const part = back === 0 ? today.getUTCDate() / 31 : 1;
      for (const [source, campaign, amount] of [["Facebook Ads", "Free Water Test", 1500], ["Facebook Ads", "Hard Water Fall Promo", 900], ["Google Ads", "Water Softener Charlotte", 1200], ["Google LSA", "LSA Water Treatment", 600]] as const) {
        await tx`insert into marketing_spend (location_id, month, source, campaign, amount) values (${loc.id}, ${month}, ${source}, ${campaign}, ${Math.round(amount * part)})`;
      }
    }
    console.log(`Seeded demo location ${loc.id} with ${n} sample leads.`);
    (globalThis as { __demoLoc?: string }).__demoLoc = loc.id;
  });
  const locId = (globalThis as { __demoLoc?: string }).__demoLoc!;
  await recomputeActions(locId);
  // Sample GoHighLevel workflow list (demo only: names and status, nothing is sent from the demo location).
  await withSystem(async (tx) => {
    const [l] = await tx<{ organization_id: string }[]>`select organization_id from locations where id = ${locId}`;
    await ensureAutomations(tx, { id: locId, organizationId: l.organization_id });
    const wf = (id: string, name: string, status = "published") => ({ id: `demo-wf-${id}`, name, status, version: 1 });
    await storeWorkflows(tx, locId, [
      wf("1", "Demo | New website lead follow-up"), wf("2", "Demo | Water test confirmation and reminders"), wf("3", "Demo | Appointment no show", "draft"),
      wf("4", "Demo | Quoted tag estimate follow-up"), wf("5", "Demo | Stop quote follow-up on won or lost"), wf("6", "Demo | Review request"),
      wf("7", "Demo | Long-term nurture", "draft"), wf("8", "Demo | Missed inbound call alert"), wf("9", "Demo | Database reactivation campaign", "draft"),
    ]);
  });
  console.log("Action center computed. Dev users: <role>@demo.steady.test (pick one on the localhost sign-in page).");
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
