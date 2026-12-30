/**
 * What local water suppliers publish, checked in December 2026 from their annual reports. An average for a whole town
 * is never a test of one home, so the recommendation below only uses it to decide what to ask next.
 * Hardness is in ppm. Null means the supplier doesn't publish it.
 */
export type Town = { n: string; county: string; sup: string; ppm: number | null; dis: string; src: string; note?: string };
export const TOWNS: Town[] = ([
  [['Charlotte', 'Matthews', 'Mint Hill', 'Pineville', 'Huntersville', 'Cornelius', 'Davidson'], 'Mecklenburg, NC', 'Charlotte Water', 32, 'Chlorine', '2025 report'],
  [['Waxhaw', 'Weddington', 'Marvin', 'Wesley Chapel', 'Indian Trail', 'Stallings'], 'Union, NC', 'Union County Water', 23, 'Chloramine', '2022 data'],
  [['Monroe'], 'Union, NC', 'City of Monroe', null, 'Chloramine', '2023 report', 'Switches to chlorine for about a month each March.'],
  [['Mineral Springs'], 'Union, NC', '', null, '', '', 'Ask who sends the water bill, then pull that report.'],
  [['Concord', 'Harrisburg'], 'Cabarrus, NC', 'City of Concord', null, 'Chlorine', '2025 report'],
  [['Kannapolis'], 'Cabarrus, NC', 'City of Kannapolis', null, 'Chlorine', '2025 report'],
  [['Mount Pleasant'], 'Cabarrus, NC', 'Town of Mount Pleasant', null, '', '', 'Look up the town report.'],
  [['Midland'], 'Cabarrus, NC', '', null, '', '', 'Ask who sends the water bill, then pull that report.'],
  [['Mooresville'], 'Iredell, NC', 'Town of Mooresville', null, 'Chlorine', 'Town report'],
  [['Statesville'], 'Iredell, NC', 'City of Statesville', null, 'Chlorine', '2025 report'],
  [['Troutman'], 'Iredell, NC', 'Town of Troutman', null, '', '', 'Buys from Statesville and EnergyUnited. Check which one.'],
  [['Denver'], 'Lincoln, NC', 'Lincoln County', null, 'Chlorine', '2024 report', 'Plenty of homes here are on wells.'],
  [['Lincolnton'], 'Lincoln, NC', 'City of Lincolnton', null, 'Chlorine', '2024 report'],
  [['Gastonia', 'Cramerton', 'Stanley'], 'Gaston, NC', 'Two Rivers Utilities', 14, 'Chlorine', '2025 report'],
  [['Belmont'], 'Gaston, NC', 'City of Belmont', 15, 'Chlorine', '2020 report'],
  [['Mount Holly'], 'Gaston, NC', 'City of Mount Holly', 12, 'Chlorine', '2023 report'],
  [['Fort Mill'], 'York, SC', 'Town of Fort Mill (Rock Hill water)', 35, 'Chlorine', '2025 report'],
  [['Tega Cay'], 'York, SC', 'City of Tega Cay (Rock Hill water)', 35, 'Chlorine', '2024 report'],
  [['Rock Hill', 'York'], 'York, SC', 'City of Rock Hill', 35, 'Chlorine', '2025 report'],
  [['Clover'], 'York, SC', 'Two Rivers Utilities', 14, 'Chlorine', '2025 report'],
  [['Lake Wylie'], 'York, SC', '', null, '', '', 'Depends on the neighborhood: York County, a small private system, or a well.'],
  [['Indian Land', 'Lancaster'], 'Lancaster, SC', 'Lancaster County Water & Sewer', 26, 'Chloramine', 'Plant FAQ'],
] as [string[], string, string, number | null, string, string, string?][]).flatMap(([names, county, sup, ppm, dis, src, note]) => names.map(n => ({ n, county, sup, ppm, dis, src, note }))).sort((a, b) => a.n.localeCompare(b.n));
/** key, label, unit, and the highest value that could be real */
export const LAB: [string, string, string, number][] = [['hard', 'Hardness', 'grains', 150], ['iron', 'Iron', 'mg/L', 50], ['mn', 'Manganese', 'mg/L', 20], ['ph', 'pH', '', 14], ['nitrate', 'Nitrate (as N)', 'mg/L', 200], ['h2s', 'Sulfide', 'mg/L', 50]];
