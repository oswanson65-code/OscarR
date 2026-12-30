import type { Role } from "@/lib/auth/permissions";
import type { LaunchStep } from "@/lib/hq/types";
import { doc } from "./make";

const L = { level: "managers", audience: ["general_manager", "location_manager"] as Role[], review_days: 180 } as const;
type X = Partial<Omit<LaunchStep, "id" | "t" | "how" | "day">>;
const s = (id: string, day: number, t: string, how: string, x: X = {}): LaunchStep => ({ id, t, how, day, ...x });
const MUST: X = { must: true }, SIGN: X = { must: true, approve: true };

const PHASES = [
  { name: "Market research", steps: [
    s("target", 3, "Pick the towns to start with", "Five towns or fewer, close enough for one plumber to reach. Proof: a list of towns.", MUST),
    s("homes", 5, "Look up population and housing", "Use the Census Bureau for each town: homes, owner-occupied share, median age of homes and household income. Write the year next to each number.", { docs: ["research-a-new-market"] }),
    s("suppliers", 7, "List every water supplier", "One town can have several. Get each one’s name and website.", { ...MUST, docs: ["read-a-city-water-report"] }),
    s("reports", 10, "Read each supplier’s latest water report", "Hardness, disinfectant and year. If hardness isn’t published, say so.", { ...MUST, after: ["suppliers"], docs: ["read-a-city-water-report"] }),
    s("wells", 10, "Find out how common wells are", "Ask the county health department. Ask which problems they see most."),
    s("rivals", 12, "Study the competition", "Five local companies: what they sell, how they sell, reviews and complaints. Use public information only."),
    s("pricing", 14, "Learn local pricing", "What homeowners say they paid, in public reviews and forums. Don’t pose as a customer."),
    s("demand", 14, "Check demand", "Search volume and local ad costs. If the water is soft and few homes have wells, ask if this is the right market."),
    s("logistics", 14, "Check supplier delivery", "Delivery time, cost and minimum order to this area. Get it in writing.", MUST),
    s("territory", 18, "Set the territory and decide go or no go", "One page: towns, water, demand, plumbers, costs and the biggest risk. Oscar signs off.", { ...SIGN, after: ["target", "suppliers", "reports", "logistics"], docs: ["research-a-new-market"] }),
  ] },
  { name: "Business setup", steps: [
    s("register", 25, "Register the business where required", "Ask the attorney or accountant what this state and city need. Proof: the registration.", { ...SIGN, after: ["territory"], docs: ["check-local-rules"] }),
    s("license", 28, "Find out which licenses this work needs", "Ask the state board directly. Write down who said what, and when. Then have an attorney confirm it.", { ...SIGN, after: ["territory"], docs: ["check-local-rules"] }),
    s("insurance", 30, "Extend insurance to the new area", "Liability, workers’ comp and vehicles. Proof: the new certificate.", { ...SIGN, after: ["register"] }),
    s("local-rules", 30, "Check permit rules in every town", "Ask each inspections office. Save the answers as a local procedure.", { ...MUST, docs: ["check-if-a-permit-is-needed", "check-local-rules"] }),
    s("contact-rules", 30, "Check calling and texting rules", "States differ. An attorney should confirm our follow-up plan here.", { ...SIGN, docs: ["how-we-contact-customers"] }),
    s("comms", 32, "Set up the phone number and email", "A local number, texting approval and an email address. Texting approval can take weeks, so start now.", MUST),
    s("area", 33, "Set the service area", "Add the towns in Flyra and in the live sales call.", { after: ["territory"] }),
    s("money", 35, "Set up the money side", "Bank account, sales tax, payments and who can spend. The accountant confirms sales tax.", SIGN),
    s("approvals", 35, "Agree who decides what", "Copy the company page and fill in this location’s names and limits.", { docs: ["who-decides-what"] }),
  ] },
  { name: "Personnel", steps: [
    s("gm", 45, "Choose the general manager", "Use the playbook. Until there is one, name who is acting.", { ...SIGN, docs: ["how-to-hire-a-general-manager", "role-general-manager"] }),
    s("plumber", 50, "Hire the first plumber", "Licensed for this state, insured, and a trial install passed.", { ...SIGN, after: ["license"], docs: ["how-to-hire-a-plumber", "verify-a-plumbers-paperwork", "run-a-trial-install"] }),
    s("backup", 55, "Line up a backup plumber", "Paperwork verified, even if they haven’t done a job yet.", { ...MUST, after: ["license"], docs: ["build-a-backup-plumber-bench"] }),
    s("sales", 50, "Choose who takes the calls", "A local rep or the existing team.", { ...MUST, docs: ["how-to-hire-a-sales-rep"] }),
    s("ops", 50, "Choose who runs operations", "It can be the operations manager in Charlotte to start.", { ...MUST, docs: ["role-operations-manager"] }),
    s("onboard", 58, "Bring everyone on", "Sign-ins, tools and role guides.", { after: ["gm", "plumber", "sales", "ops"], docs: ["onboard-an-employee", "onboard-a-plumber"] }),
    s("trained", 65, "Finish everyone’s training", "Every required course done and every practical signed off. Check on the Team page.", { ...SIGN, after: ["onboard"] }),
  ] },
  { name: "Operations", steps: [
    s("supplier", 40, "Set up the supplier for this area", "Delivery address, contact, order steps and lead time.", { ...MUST, docs: ["order-equipment"] }),
    s("buying", 45, "Decide how equipment is bought", "Per job or in stock, who orders, and the limit.", { docs: ["order-equipment"] }),
    s("storage", 48, "Arrange storage", "Dry, locked and safe from freezing. Who has keys?"),
    s("stock", 55, "Set the first inventory", "Enough for the first installs, counted on arrival.", { after: ["supplier", "storage"], docs: ["count-inventory", "receive-equipment"] }),
    s("standards", 50, "Go through the install standard with the plumber", "Together, page by page.", { ...MUST, after: ["plumber"], docs: ["install-a-system", "when-to-stop-and-call"] }),
    s("technical", 50, "Write down what’s different here", "Pipe types, freezing, crawl spaces or basements, and common well problems. Make local versions of the procedures.", { docs: ["manage-steady-hq"] }),
    s("flyra", 55, "Set up the location in Flyra", "Users, service area, price list and message templates. Follow Flyra’s own help pages.", { ...MUST, after: ["area"] }),
    s("prices", 55, "Approve installed prices for this area", "Include local plumber and delivery costs.", SIGN),
    s("escalate", 58, "Write the escalation list", "Who to call for a leak, an injury, damage or an angry customer, day and night.", { ...MUST, docs: ["customer-has-a-leak", "handle-a-complaint"] }),
  ] },
  { name: "Marketing", steps: [
    s("pages", 50, "Build a page for each town", "The town’s real water numbers with their source and year.", { after: ["reports"], docs: ["make-a-local-page"] }),
    s("google", 45, "Check if we can have a Google Business Profile here", "Google has rules for service-area businesses. Don’t use a fake address.", { docs: ["check-google-profile-rules"] }),
    s("seo", 60, "Get listed locally", "Same name, phone and website everywhere."),
    s("creative", 58, "Prepare photos, videos and ads", "Real homes and people, with permission.", { docs: ["check-an-ad-before-it-runs", "claims-we-can-make"] }),
    s("ads", 65, "Set up paid ads", "Small budget to start. Oscar approves the amount.", { ...SIGN, after: ["pages", "creative"], docs: ["check-an-ad-before-it-runs"] }),
    s("partners", 65, "Meet referral partners", "Realtors, well drillers, home inspectors and plumbers. Ask an attorney before paying for referrals."),
    s("community", 68, "Show up locally", "One useful event or group a month."),
    s("content", 65, "Fill the first month of content", "Four useful posts about that town’s water."),
    s("campaign", 68, "Plan launch week", "What goes out each day, and who answers the leads.", { after: ["ads"] }),
  ] },
  { name: "Launch readiness", steps: [
    s("check-staff", 70, "Confirm everyone is trained", "Look at the Team page. Nobody works unsigned.", { ...SIGN, after: ["trained"] }),
    s("check-installers", 70, "Check installer paperwork again", "On the state’s site, today.", { ...SIGN, after: ["plumber", "backup"], docs: ["verify-a-plumbers-paperwork"] }),
    s("check-equipment", 70, "Confirm equipment for the first three installs", "In hand, or with a delivery date.", { ...MUST, after: ["supplier"] }),
    s("test-comms", 71, "Test calls, texts and email", "Send and receive each one from a phone that isn’t ours.", { ...MUST, after: ["comms"] }),
    s("test-sales", 72, "Run a practice sale", "A test lead from the website through the call to a quote.", { ...MUST, after: ["flyra", "prices"], docs: ["run-a-sales-call"] }),
    s("test-handoff", 73, "Run a practice handoff", "Take that sale through scheduling, a job report and an invoice. Fix what gets lost.", { ...MUST, after: ["test-sales"], docs: ["hand-a-sold-job-to-operations", "prepare-a-job"] }),
    s("go", 75, "Sign off the launch", "Oscar and the general manager go through every must-do step. If one is open, the date moves.", { ...SIGN, after: ["register", "license", "insurance", "local-rules", "contact-rules", "money", "gm", "standards", "escalate", "check-staff", "check-installers", "check-equipment", "test-comms", "test-handoff"] }),
  ] },
  { name: "First 90 days", steps: [
    s("week1", 82, "Hold the first weekly review", "Then every week: leads, calls, sales, installs, problems and cash.", { ...MUST, after: ["go"], docs: ["first-90-days-review", "hold-the-weekly-operations-review"] }),
    s("quality", 90, "Check the first five installs in person", "Score each one.", { ...MUST, after: ["go"], docs: ["check-install-quality"] }),
    s("feedback", 90, "Call every customer in their first week", "Write down what they say in their words.", { after: ["go"] }),
    s("day30", 105, "30-day review", "What’s slowing us down? Pick one fix.", { after: ["go"], docs: ["first-90-days-review"] }),
    s("people", 110, "One-to-one with each person", "What’s clear, what isn’t, and what training they need.", { after: ["go"] }),
    s("marketing", 120, "Review marketing", "Cost per sold job by source. With few sales, wait before you decide.", { after: ["go"], docs: ["review-marketing-each-week"] }),
    s("day60", 135, "60-day review", "Check that the fixes worked.", { after: ["day30"], docs: ["first-90-days-review"] }),
    s("day90", 165, "90-day review and decision", "Keep going, fix or stop. Compare with the plan.", { ...SIGN, after: ["day60"], docs: ["first-90-days-review"] }),
    s("lessons", 170, "Improve the launch plan", "Add what you learned to the company plan, so the next launch is easier.", { ...MUST, after: ["day90"] }),
  ] },
];
for (const p of PHASES) for (const x of p.steps) x.docs = x.docs?.map((d) => (d === "read-a-city-water-report" ? "read-a-water-report" : d));

export const LAUNCH = [
  doc("template", "location-launch-plan", "Location launch plan", "locations", { phases: PHASES }, { ...L, need: true, summary: "Seven phases, from choosing towns to the 90-day decision. The days are a starting guess, not a promise." }),
  doc("guide", "research-a-new-market", "Research a new market", "locations", {}, { ...L, summary: "Answer seven questions on one page before you spend money.", body: "1. Which towns, and how far apart?\n2. Who supplies the water, and what do their reports say?\n3. How many homes are on wells?\n4. How many owner-occupied homes are there?\n5. Who else sells water treatment, and what do customers complain about?\n6. Can we find two licensed plumbers?\n7. How long does equipment take to arrive, and what does it cost?\n\n**Good sources:** the Census Bureau, each supplier’s yearly report, the county health department and the state license lookup.\n\n**Walk away or wait if:** we can’t find two plumbers, or the water gives us nothing honest to fix.", see: ["read-a-water-report"] }),
  doc("guide", "check-local-rules", "Check local rules", "locations", {}, { ...L, summary: "Who to ask about licenses, permits, tax and calling rules.", body: "| Question | Ask |\n|---|---|\n| Do we need to register here? | Attorney or accountant |\n| Who can install this equipment? | The state licensing board |\n| Do we need a permit? | Each town’s inspections office |\n| Do we charge sales tax? | Accountant |\n| When can we call and text? | Attorney |\n| Can we pay for referrals? | Attorney |\n| Are installers employees or contractors? | Attorney |\n\nWrite down the name, date and answer. This page helps you ask. It isn’t legal advice.", see: ["check-if-a-permit-is-needed"] }),
  doc("link", "check-google-profile-rules", "Google’s rules for business profiles", "locations", {}, { ...L, source_kind: "public", source_url: "https://support.google.com/business/answer/3038177", summary: "Read this before you create a profile for a new area." }),
  doc("guide", "first-90-days-review", "First 90 days review", "locations", {}, { ...L, summary: "The same questions at day 30, 60 and 90.", body: "1. How many leads, calls, sales and installs? How much was collected?\n2. How many installs were late or needed a second visit? Why?\n3. What did customers complain about?\n4. Which plumber or person is overloaded?\n5. What still needs Oscar?\n6. Which procedure didn’t work here?\n7. What are we changing, who owns it and by when?\n\nWrite the answers in Steady HQ, not in a message." }),
];
