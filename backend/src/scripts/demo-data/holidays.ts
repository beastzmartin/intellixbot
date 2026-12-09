/**
 * Indian holidays used by the demo calendars. Festival dates follow the lunar calendar and are
 * illustrative for demo purposes; fixed national days are exact.
 */
export interface HolidaySeed {
  name: string;
  date: string; // YYYY-MM-DD
  type: 'NATIONAL' | 'FESTIVAL' | 'COMPANY';
  optional?: boolean;
}

const FIXED: Array<{ name: string; md: string; type: HolidaySeed['type'] }> = [
  { name: 'Republic Day', md: '01-26', type: 'NATIONAL' },
  { name: 'Labour Day', md: '05-01', type: 'NATIONAL' },
  { name: 'Independence Day', md: '08-15', type: 'NATIONAL' },
  { name: 'Gandhi Jayanti', md: '10-02', type: 'NATIONAL' },
  { name: 'Christmas', md: '12-25', type: 'FESTIVAL' },
];

const MOVABLE: Record<number, Array<{ name: string; date: string; optional?: boolean }>> = {
  2025: [
    { name: 'Holi', date: '2025-03-14' },
    { name: 'Eid ul-Fitr', date: '2025-03-31' },
    { name: 'Good Friday', date: '2025-04-18', optional: true },
    { name: 'Raksha Bandhan', date: '2025-08-09', optional: true },
    { name: 'Ganesh Chaturthi', date: '2025-08-27' },
    { name: 'Dussehra', date: '2025-10-02' },
    { name: 'Diwali', date: '2025-10-20' },
    { name: 'Govardhan Puja', date: '2025-10-22', optional: true },
    { name: 'Guru Nanak Jayanti', date: '2025-11-05' },
  ],
  2026: [
    { name: 'Holi', date: '2026-03-04' },
    { name: 'Eid ul-Fitr', date: '2026-03-20' },
    { name: 'Good Friday', date: '2026-04-03', optional: true },
    { name: 'Bakrid (Eid al-Adha)', date: '2026-05-27' },
    { name: 'Muharram', date: '2026-06-26', optional: true },
    { name: 'Raksha Bandhan', date: '2026-08-28', optional: true },
    { name: 'Janmashtami', date: '2026-09-04' },
    { name: 'Ganesh Chaturthi', date: '2026-09-14' },
    { name: 'Dussehra', date: '2026-10-20' },
    { name: 'Diwali', date: '2026-11-09' },
    { name: 'Govardhan Puja', date: '2026-11-10', optional: true },
    { name: 'Guru Nanak Jayanti', date: '2026-11-24' },
  ],
  2027: [
    { name: 'Eid ul-Fitr', date: '2027-03-10' },
    { name: 'Holi', date: '2027-03-22' },
    { name: 'Good Friday', date: '2027-03-26', optional: true },
    { name: 'Bakrid (Eid al-Adha)', date: '2027-05-17' },
    { name: 'Raksha Bandhan', date: '2027-08-17', optional: true },
    { name: 'Ganesh Chaturthi', date: '2027-09-04' },
    { name: 'Dussehra', date: '2027-10-09' },
    { name: 'Diwali', date: '2027-10-29' },
    { name: 'Guru Nanak Jayanti', date: '2027-11-14' },
  ],
};

/** National + festival + company holidays for one year. Optional holidays are not days off by default. */
export function holidaysForYear(
  year: number,
  company: Array<{ name: string; date: string }> = [],
): HolidaySeed[] {
  const out: HolidaySeed[] = FIXED.map((f) => ({
    name: f.name,
    date: `${year}-${f.md}`,
    type: f.type,
  }));
  for (const m of MOVABLE[year] || [])
    out.push({ name: m.name, date: m.date, type: 'FESTIVAL', optional: m.optional });
  for (const c of company) out.push({ name: c.name, date: `${year}-${c.date}`, type: 'COMPANY' });
  // One holiday per date: the first listed wins (a company day never hides a national one)
  const seen = new Set<string>();
  return out
    .filter((h) => (seen.has(h.date) ? false : (seen.add(h.date), true)))
    .sort((a, b) => a.date.localeCompare(b.date));
}
