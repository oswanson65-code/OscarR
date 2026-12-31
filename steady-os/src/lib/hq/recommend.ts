import { LAB, TOWNS } from "@/lib/hq/water";

/**
 * Picks equipment from what is actually known, and says what is missing when that isn't enough. Symptoms and town
 * averages decide what to ask, never what to install. No page code here, so it can be tested on its own.
 */
export type Call = {
  src?: "city" | "well" | ""; town?: string; confirmed?: boolean; dis?: "" | "Chlorine" | "Chloramine"; want?: string[]; have?: string[]; oldAge?: "" | "under5" | "5to10" | "over10" | "unknown"; oldWorks?: "" | "yes" | "no" | "unsure";
  people?: string; baths?: string; hard?: string; hardUnit?: "grains" | "ppm"; lab?: Record<string, string>; labDate?: string; coli?: "" | "absent" | "present"; smell?: "" | "all" | "hot";
  drain?: "" | "yes" | "no"; power?: "" | "yes" | "no"; space?: "" | "one" | "two"; sink?: "" | "room" | "tight"; sinkPower?: "" | "yes" | "no";
};
export type Result = {
  /** need: facts missing. none: nothing to sell. service: check what they own first. review: a person signs off before a price. ready: safe to quote. */
  status: "need" | "none" | "service" | "review" | "ready"; outcome: keyof typeof OUTCOMES;
  missing: string[]; items: { id: string; why: string }[]; skip: [string, string][]; checks: string[]; facts: string[]; grains: number | null; stop?: boolean; catalytic?: boolean; load?: number; days?: number; cap?: number;
};
export const OUTCOMES = {
  info: { label: "Needs additional information", tone: "warning" }, testing: { label: "Needs water testing", tone: "warning" },
  review: { label: "Needs technical review", tone: "warning" }, ready: { label: "Ready for approved recommendation", tone: "success" },
} as const;
const TESTS = /hardness|iron|manganese|^ph\b|nitrate|coliform|sulfide|lab/i;
function finish(r: Result, c: Call): Result {
  if (r.missing.length) r.status = "need";
  r.outcome = r.missing.length ? (r.missing.some((m) => TESTS.test(m)) ? "testing" : "info") : r.status === "review" || r.status === "service" ? "review" : "ready";
  // A pending test can change the answer, so no equipment is named until it is in.
  if (r.outcome === "testing" || (c.src === "well" && r.missing.length)) r.items = [];
  return r;
}
export const GPG = 17.1;
/* Limits. EPA secondary levels: iron 0.3 mg/L, manganese 0.05 mg/L, pH 6.5 to 8.5. EPA limit for nitrate as N: 10 mg/L.
   USGS: water up to 60 ppm (3.5 grains) is soft. Lab tests older than a year are not used. */
const LIMIT = { iron: 0.3, mn: 0.05, phLow: 6.5, phHigh: 8.5, nitrate: 10, soft: 3.5, labDays: 365, gallons: 75, sedGpm: 5, bigBaths: 4 };
/* From the "Recommending Systems" chart Oscar sent on December 30, 2026. It comes from his Skool
   training, so it is a suggestion and not Steady policy, and the supplier publishes no iron limit. These choose what to look at and every result they touch goes to review. ppm and mg/L are the same here. */
const CHART = { iron: 7, people: 5, baths: 3, dualBaths: 7 };
const NEEDS: { drain: string[]; power: string[]; two: string[]; grains: Record<string, number> } = { drain: ['complete', 'dual', 'combo', 'soft', 'well', 'iron'], power: ['complete', 'dual', 'combo', 'soft', 'well', 'iron', 'uv'], two: ['complete', 'dual', 'well', 'iron'], grains: { complete: 48000, dual: 48000, combo: 36000, soft: 48000, well: 48000, iron: 48000 } };
const num = (v: unknown): number | null => v === '' || v === null || v === undefined || isNaN(Number(v)) || Number(v) < 0 ? null : Number(v);
const hardClass = (g: number) => g < 3.5 ? 'soft' : g < 7 ? 'moderately hard' : g <= 10.5 ? 'hard' : 'very hard';

export function recommend(c: Call, now = new Date()): Result {
  const r: Result = { status: 'ready', missing: [], items: [], skip: [], checks: [], facts: [], grains: null, outcome: 'info' };
  const W = new Set(c.want || []), H = new Set(c.have || []), town = TOWNS.find(t => t.n === c.town), people = num(c.people), baths = num(c.baths);
  const put = (id: string, why: string) => { if (!r.items.some(i => i.id === id)) r.items.push({ id, why }); }, miss = (m: string) => r.missing.push(m), check = (m: string) => r.checks.push(m);
  const has = (id: string) => r.items.some(i => i.id === id);
  const typed = num(c.hard), tested = typed === null ? null : c.hardUnit === 'ppm' ? typed / GPG : typed;
  let service = false;
  if (!c.src) { miss('City water or a well'); return finish(r, c); }
  if (H.size) {
    if (!c.oldAge) miss('How old their current system is'); if (!c.oldWorks) miss('If their current system still works');
    if (c.src === 'well') check('Take the well sample before the current system, with it in bypass or from a tap ahead of it. Treated water doesn’t show what the well needs.');
    if (c.oldAge === 'under5' && c.oldWorks === 'yes') check('It’s fairly new and working. Check its settings, salt and filters before talking about replacing it.');
  }

  if (c.src === 'city') {
    if (!town) miss('Their town');
    else if (!c.confirmed) miss(town.sup ? `Confirm the water bill comes from ${town.sup}` : 'Who sends the water bill');
    const g = tested !== null ? tested : c.confirmed && town?.ppm ? town.ppm / GPG : null;
    r.grains = g;
    if (g !== null) r.facts.push(`${g.toFixed(1)} grains, ${hardClass(g)}. ${tested !== null ? 'Tested at the home.' : `${town!.sup} average, ${town!.src}. Not a test of this home.`}`);
    if (tested !== null && c.confirmed && town?.ppm && Math.abs(tested - town.ppm / GPG) > 3) { r.status = 'review'; check(`The home test says ${tested.toFixed(1)} grains, but ${town.sup} publishes ${(town.ppm / GPG).toFixed(1)}. Test again before you quote.`); }
    const dis = c.dis || (c.confirmed && town?.dis) || '';
    if (dis) r.facts.push(`Treated with ${dis.toLowerCase()}. ${c.dis ? 'From their supplier.' : `${town!.sup}, ${town!.src}.`}`);
    const hard = g !== null && g >= LIMIT.soft; let soften = false;
    if (W.has('spots')) {
      if (H.has('softener')) { service = true; check('They own a softener and still see spots. Check its salt, bypass and settings before selling anything.'); }
      else if (tested === null) miss('A hardness test at the home. The town figure is an average');
      else if (!hard) r.skip.push(['Softener', `${g!.toFixed(1)} grains is soft water. Spots are more likely water drying on glass, or the detergent.`]);
      else soften = true;
    }
    let taste = W.has('taste');
    if (taste && H.has('carbon')) { taste = false; service = true; check('They already have a carbon filter. It may be used up, or in bypass. Check it before replacing it.'); }
    const drink = W.has('drink') && !H.has('ro');
    if (W.has('drink') && H.has('ro')) { service = true; check('They already have reverse osmosis. Find out when the filters and membrane were last changed.'); }
    if (W.has('grit')) put('sed', 'Catches grit first in line');
    // Oscar's choice, December 31, 2026: one tank for a normal home, two only for a very large one.
    if (soften && taste) { if (baths !== null && baths > CHART.dualBaths) put('dual', 'Chlorine and hardness, a tank for each, because the home is so large'); else put('combo', 'Chlorine and hardness in one tank'); }
    else if (soften) put('soft', 'Treats the hardness');
    else if (taste) put('carbon', 'Reduces chlorine taste and smell at every tap');
    if (taste) { r.catalytic = dis !== 'Chlorine'; if (r.catalytic) check(dis ? 'Order it with catalytic carbon. This supplier uses chloramine.' : 'Order it with catalytic carbon. We don’t know which disinfectant they use, and it handles both.'); }
    if (drink && !has('complete')) put(c.sink === 'tight' ? 'ro7' : 'ro5', 'Drinking water at its own faucet');
  } else {
    /* Wells: every number below has to be in hand. A lab test they say they have is not a result. */
    const L = c.lab || {}, v: Record<string, number | null> = {}; for (const [k, label, , top] of LAB) { v[k] = k === 'hard' ? tested : num(L[k]); if (v[k] !== null && v[k] > (k === 'hard' ? 150 : top)) { miss(`${label} looks wrong. Read it off the report again`); v[k] = null; } }
    const [y, m, d] = String(c.labDate || '').split('-').map(Number), age = y ? (now.getTime() - new Date(y, m - 1, d).getTime()) / 864e5 : null;
    if (age === null) miss('Date on the certified lab report'); else if (age < -1) miss('The lab date is in the future. Check it'); else if (age > LIMIT.labDays) miss('A newer lab test. This one is over a year old');
    for (const [k, t] of [['hard', 'Hardness'], ['iron', 'Iron'], ['mn', 'Manganese'], ['ph', 'pH'], ['nitrate', 'Nitrate']]) if (v[k] === null && !r.missing.some(x => x.startsWith(t + ' looks'))) miss(t);
    if (!c.coli) miss('Coliform bacteria result');
    if (W.has('sulfur') && v.h2s === null) miss('Sulfide, because they smell rotten eggs');
    if (W.has('sulfur') && !c.smell) miss('Is the smell in all the water, or hot only');
    if (r.missing.length) return finish(r, c);
    const n = v as Record<string, number>;
    const iron = n.iron > LIMIT.iron || n.mn > LIMIT.mn, sulfur = (v.h2s || 0) > 0, hard = n.hard >= LIMIT.soft; r.grains = n.hard;
    r.facts.push(`${n.hard.toFixed(1)} grains, ${hardClass(n.hard)}`, `Iron ${n.iron} mg/L, ${n.iron > LIMIT.iron ? 'over' : 'within'} the 0.3 guide level`, `Manganese ${n.mn} mg/L, ${n.mn > LIMIT.mn ? 'over' : 'within'} the 0.05 guide level`, `pH ${n.ph}, ${n.ph < LIMIT.phLow ? 'acidic' : n.ph > LIMIT.phHigh ? 'high' : 'in the 6.5 to 8.5 range'}`);
    if (c.coli === 'present') { r.status = 'review'; r.stop = true; check('Bacteria are present. Don’t quote equipment yet. The well needs a professional to find and fix the source, disinfect it, and retest.'); check('Tell them to ask the county health department what to use for drinking water until then.'); return finish(r, c); }
    if (n.nitrate > LIMIT.nitrate) { r.status = 'review'; r.stop = true; check(`Nitrate is ${n.nitrate} mg/L. The EPA limit is 10. Send them to the county health department, and don’t quote until Oscar has reviewed it.`); check('Infants should not be given this water.'); return finish(r, c); }
    if (n.ph > LIMIT.phHigh) check('pH is above 8.5. Ask American Water Warehouse before choosing media.');
    if (W.has('grit')) put('sed', 'Catches grit first in line');
    if (n.ph < LIMIT.phLow) { put('ph', `Raises the pH from ${n.ph}`); check('Calcite adds some hardness. Retest hardness after the pH booster before setting the softener.'); if (n.ph < 6) check('pH is under 6. Ask American Water Warehouse if calcite alone is enough.'); }
    const hotOnly = c.smell === 'hot'; if (hotOnly && W.has('sulfur')) { check('Only the hot water smells. Have the water heater checked first.'); }
    if (sulfur && !(hotOnly && W.has('sulfur'))) put('iron', `Treats the sulfide${iron ? ', iron or manganese' : ''}. Includes a softener`); else if (n.iron > CHART.iron) put('iron', `Iron is over ${CHART.iron} mg/L, more than the two-tank well system is meant for. Includes a softener`); else if (iron) put('well', 'Treats the iron or manganese. Includes a softener'); else if (hard) { if (H.has('softener')) { service = true; check('They already have a softener. Check that it works before replacing it.'); } else put('soft', 'Treats the hardness'); }
    if ((has('iron') || has('well'))) { check(`Send the lab report to American Water Warehouse. Their brochures don’t publish the highest iron, manganese or sulfide this system handles.`); if (!hard) check('Hardness is low, so ask if they need the softener tank at all.'); if (H.has('softener')) check('They already own a softener. Ask if it can stay and only the first tank is needed.'); }
    if (W.has('spots') && !hard) r.skip.push(['Softener', `${n.hard.toFixed(1)} grains is soft water.`]);
    if (W.has('iron') && !iron) r.skip.push(['Iron system', 'The lab numbers are within the guide levels. Look at old pipes or the water heater for the stains.']);
    if (W.has('ph') && n.ph >= LIMIT.phLow) r.skip.push(['pH booster', `pH ${n.ph} isn’t acidic.`]);
    if (W.has('drink') && H.has('ro')) { service = true; check('They already have reverse osmosis. Find out when the filters were last changed.'); } else if (W.has('drink')) put(c.sink === 'tight' ? 'ro7' : 'ro5', 'Drinking water at its own faucet');
    check('Every well system needs Oscar’s sign-off before you give a price.');
    if (r.items.length) r.status = 'review';
  }

  /* The home itself */
  const ids = r.items.map(i => i.id), whole = ids.some(i => !['ro5', 'ro7'].includes(i));
  if (whole) {
    if (people === null || people < 1) miss('How many people live there');
    if (baths === null || baths < 1) miss('How many bathrooms');
    if (ids.some(i => NEEDS.drain.includes(i))) { if (!c.drain) miss('Is there a drain near the main line'); else if (c.drain === 'no') { r.status = 'review'; check('No drain nearby. A plumber has to confirm where the drain line can go before you price it.'); } }
    if (ids.some(i => NEEDS.power.includes(i))) { if (!c.power) miss('Is there an outlet near the main line'); else if (c.power === 'no') { r.status = 'review'; check('No outlet nearby. Add an electrician’s price before you quote.'); } }
    if (!c.space) miss('Room for one tank or two'); else if (c.space === 'one' && ids.some(i => NEEDS.two.includes(i))) { r.status = 'review'; check('This needs room for two tanks and a salt tank. Get a photo and have a plumber confirm the fit.'); } else if (c.space === 'one' && ids.filter(i => !['ro5', 'ro7', 'sed', 'uv'].includes(i)).length > 1) { r.status = 'review'; check('There is more than one tank here. Have a plumber confirm the fit from a photo.'); }
    const xl = ids.includes('combo') ? (people !== null && people > CHART.people) || (baths !== null && baths > CHART.baths) : ids.includes('dual') && baths !== null && baths > CHART.dualBaths;
    if (xl) { r.status = 'review'; check(`Look at the XL size, ${ids.includes('combo') ? '48,000' : '64,000'} grain, for a home this size. Confirm it with American Water Warehouse.`); }
    else if (baths !== null && baths >= LIMIT.bigBaths) { r.status = 'review'; check(`${baths} bathrooms. Ask American Water Warehouse to confirm the tank size for that much flow.`); }
    if (ids.includes('sed') && baths !== null && baths > 1) { r.status = 'review'; check('The sediment filter is rated for 5 gallons a minute. With more than one bathroom, ask about a larger one.'); }
    const cap = xl ? (ids.includes('combo') ? 48000 : 64000) : ids.map(i => NEEDS.grains[i]).find(Boolean);
    if (cap && people && r.grains !== null) { r.load = Math.round(people * LIMIT.gallons * r.grains); r.days = Math.floor(cap / r.load); r.cap = cap; if (r.days < 7) { r.status = 'review'; check(`That much hardness fills a ${cap.toLocaleString('en-US')} grain tank in under a week. Ask about the extra large size.`); } }
  }
  if (ids.includes('ro7')) { if (!c.sinkPower) miss('Is there an outlet under the kitchen sink'); else if (c.sinkPower === 'no') { r.status = 'review'; check('The tankless RO needs an outlet under the sink. Offer the 5-stage if the tank fits, or price an outlet.'); } }
  if (r.missing.length) r.status = 'need';
  else if (service && !r.items.length) r.status = 'service';
  else if (service) r.status = 'review';
  else if (!r.items.length) r.status = 'none';
  return finish(r, c);
}

