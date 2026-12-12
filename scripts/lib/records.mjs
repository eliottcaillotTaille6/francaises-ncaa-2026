// Record de points en NCAA (encart « Record NCAA » des cartes), d'après le journal de matchs ESPN de la joueuse
// (toutes ses saisons de Division I, playoffs de conférence et tournoi NCAA compris, quelle que soit la fac).
//
// Une ligne est un record si ses points sont au moins égaux au maximum de tous les matchs joués AVANT elle
// (saisons passées + matchs plus anciens de la saison). Égalité : « égale son record ». Premier match : pas d'encart.
//
// data/records.json garde le maximum des saisons passées (elles ne changent plus) et les matchs de la saison en cours,
// relus quand la joueuse a joué depuis la dernière lecture.
import fs from 'node:fs';
import { fetchJSON } from './http.mjs';

const FILE = 'data/records.json';
const SEASON = 2027;   // 2026-27 pour ESPN
const LOG = (id, season) => `https://site.web.api.espn.com/apis/common/v3/sports/basketball/womens-college-basketball/athletes/${id}/gamelog?season=${season}`;
const MIN_PTS = 10;   // en dessous, un « record » (2 points…) n'a pas d'intérêt : pas d'encart
const label = (y) => `${y - 1}-${String(y).slice(2)}`;

// Matchs d'une saison : { id, utc, opp, pts }
function rows(log) {
  const iPts = (log.labels ?? []).indexOf('PTS');
  const out = [];
  for (const st of log.seasonTypes ?? []) for (const c of st.categories ?? []) for (const e of c.events ?? []) {
    const ev = log.events?.[e.eventId];
    const pts = Number(e.stats?.[iPts]);
    if (!ev || !Number.isFinite(pts)) continue;
    out.push({ id: String(e.eventId), utc: ev.gameDate, opp: `${ev.atVs === '@' ? '@ ' : 'vs '}${ev.opponent?.displayName ?? '?'}`, pts });
  }
  return out;
}
const best = (rs) => rs.reduce((a, r) => (!a || r.pts > a.pts ? r : a), null);

/** Ajoute l.record = { ncaa: 'new'|'equal', prev, since } aux lignes des joueuses qui ont un numéro ESPN. */
export async function addRecords(games, players) {
  const errors = [];
  const store = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { players: {} };
  const today = new Date().toISOString().slice(0, 10);
  for (const p of players) {
    if (!p.espn_athlete_id) continue;
    const mine = games.filter((g) => g.lines?.[p.id]?.stats).sort((a, b) => (a.tipoff_utc ?? a.date_et).localeCompare(b.tipoff_utc ?? b.date_et));
    if (!mine.length) continue;
    let rec = store.players[p.id] ?? {};
    if (rec.espn !== p.espn_athlete_id) rec = { espn: p.espn_athlete_id };   // nouvelle joueuse ou numéro ESPN corrigé
    try {
      if (!rec.read || mine.at(-1).date_et >= rec.read) {
        const now = await fetchJSON(LOG(rec.espn, SEASON), { ttl: 0 });
        if (!rec.past) {
          const years = (now.filters?.find((f) => f.name === 'season')?.options ?? []).map((o) => Number(o.value)).filter((y) => y < SEASON);
          const all = [];
          for (const y of years) all.push(...rows(await fetchJSON(LOG(rec.espn, y), { ttl: 0 })).map((r) => ({ ...r, season: label(y) })));
          const b = best(all);
          rec.past = { seasons: years.sort(), best: b ? { pts: b.pts, opp: b.opp, season: b.season } : null };
        }
        rec.current = rows(now);
        rec.read = today;
      }
      store.players[p.id] = rec;
    } catch (e) {
      errors.push(`Records ${p.id} : ${e.message}`);
      if (!rec.past) continue;
    }
    for (const g of mine) {
      const l = g.lines[p.id];
      const t = Date.parse(g.tipoff_utc ?? `${g.date_et}T12:00:00Z`);
      const before = (rec.current ?? []).filter((r) => r.id !== String(g.espn_event_id) && Date.parse(r.utc) < t - 3600000)
        .map((r) => ({ pts: r.pts, opp: r.opp, season: label(SEASON) }));
      // nos propres lignes plus anciennes (stats lues sur le site de la fac quand ESPN n'a pas le match)
      for (const o of mine) {
        if (Date.parse(o.tipoff_utc ?? `${o.date_et}T12:00:00Z`) >= t - 3600000) continue;
        if ((rec.current ?? []).some((r) => r.id === String(o.espn_event_id))) continue;
        before.push({ pts: o.lines[p.id].stats.pts, opp: `${o.home.team === l.team || o.home.name === l.team ? 'vs ' : '@ '}${(o.home.team === l.team || o.home.name === l.team ? o.away : o.home).name}`, season: label(SEASON) });
      }
      const prev = best([rec.past?.best, ...before].filter(Boolean));
      const flag = !prev || l.stats.pts < MIN_PTS ? null : l.stats.pts > prev.pts ? 'new' : l.stats.pts === prev.pts && l.stats.pts > 0 ? 'equal' : null;
      if (flag) l.record = { ncaa: flag, prev, since: rec.past?.seasons?.[0] ? label(rec.past.seasons[0]) : label(SEASON) };
      else delete l.record;
    }
  }
  fs.writeFileSync(FILE, JSON.stringify(store, null, 1) + '\n');
  return errors;
}
