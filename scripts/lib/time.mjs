// Dates : la référence d'un match est sa date US Eastern (YYYY-MM-DD).

const etFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

export const etDate = (d) => etFmt.format(new Date(d));

// Date d'un match à partir de son heure de début : la soirée US à laquelle il appartient. Un match qui commence
// avant 6 h du matin à New York (fin de soirée à Hawaï, en Alaska ou sur la côte Ouest) compte pour la veille :
// sinon il ouvrirait à lui seul une nouvelle journée (19/12/2026 : Ball State–San Francisco à Maui, 0 h 30 à New
// York, seul sur la page d'accueil, les sept matchs de la soirée relégués au 18).
const EVENING_SHIFT_MS = 6 * 3600 * 1000;
export function gameDate(d) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(d))) return String(d); // date seule : déjà la bonne journée
  return etDate(new Date(d).getTime() - EVENING_SHIFT_MS);
}

export function todayET() {
  return etDate(Date.now());
}

export function addDays(ymd, n) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function dateRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// « Nov 2 (Mon) » → 2026-11-02, l'année étant déduite de la saison 2026-27.
export function parseMonthDay(text, seasonStartYear = 2026) {
  const m = /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})/.exec(text ?? '');
  if (!m) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const year = month >= 8 ? seasonStartYear : seasonStartYear + 1;
  return `${year}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}
