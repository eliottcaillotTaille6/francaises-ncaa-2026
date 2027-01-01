// Recherche du match complet quand les chaînes de référence (Walter Gaming, Pac-12) ne l'ont pas :
// 1. chaînes des conférences (config/site.json → highlight_channels) : ACC Digital Network publie des « Full Game
//    Replay » officiels. Leurs titres n'ont pas de date : la date de mise en ligne fait foi ;
// 2. recherche sur tout YouTube (100 unités d'API), où des chaînes inconnues republient les matchs. Date obligatoire
//    dans le titre.
// Dans les deux cas : « Full Game » dans le titre (pas « Full Game Highlights »), match féminin annoncé, les deux
// équipes reconnues exactement de part et d'autre du « vs » (« Alabama A&M » n'est pas « Alabama »), 45 min à 2 h 45,
// mise en ligne après le début du match et dans les 5 jours.
import { addDays } from '../lib/time.mjs';
import { titleDate } from './youtube.mjs';
import { aliasesOf } from './highlights.mjs';
import * as ytapi from '../lib/ytapi.mjs';

const plain = (s) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const FULL = /\b(full game|full match|full replay|game replay)\b(?!\s*(highlights?|recap))/i;
const MIN_S = 45 * 60, MAX_S = 165 * 60;

// « #1 South Carolina », « No. 12 Duke Blue Devils » → nom exact de l'équipe ?
function isTeam(side, { names, codes }) {
  const raw = side.replace(/^\s*(?:#|no\.?\s*)\d+\s+/i, '').trim();
  return names.includes(plain(raw)) || codes.includes(raw);
}

/** La vidéo est-elle sûrement ce match en entier ? needDate : date exigée dans le titre (chaînes inconnues). */
export function isFullGameOf(v, game, home, away, needDate) {
  if (!FULL.test(v.title) || /\bhighlights?\b/i.test(v.title)) return false;
  if (!/\b(women|womens|wbb|ncaaw)\b/.test(plain(v.title))) return false;
  if (v.duration_s == null || v.duration_s < MIN_S || v.duration_s > MAX_S) return false;
  const start = Date.parse(game.tipoff_utc ?? `${game.date_et}T17:00:00Z`);
  const published = Date.parse(v.published);
  if (!(published > start && published < start + 5 * 86400e3)) return false;
  const d = titleDate(v.title);
  if (needDate && !d) return false;
  if (d && ![game.date_et, addDays(game.date_et, -1), addDays(game.date_et, 1)].includes(d)) return false;
  const matchup = v.title.split('|')[0].replace(/^[^:|]*\bbasketball\s*:\s*/i, '').replace(/\bfull (game|match|replay)\b.*$/i, '');
  const sides = matchup.split(/\s+(?:vs\.?|at|@|v)\s+/i).map((s) => s.trim()).filter(Boolean);
  if (sides.length !== 2) return false;
  return (isTeam(sides[0], home) && isTeam(sides[1], away)) || (isTeam(sides[0], away) && isTeam(sides[1], home));
}

const longest = (list) => [...list].sort((a, b) => b.duration_s - a.duration_s)[0];
const result = (v, found) => ({
  url: `https://www.youtube.com/watch?v=${v.id}`, title: v.title, kind: 'full', duration_s: v.duration_s, channel: v.channel, found,
});

/** names = { home, away } (pour la recherche), extra = { home: [alias], away: [alias] }. Renvoie { hit, searched }. */
export async function findFullGame(game, names, extra, today, opts = {}) {
  if (!ytapi.hasApi()) return { hit: null, searched: false };
  const home = await aliasesOf(game.home, extra.home);
  const away = await aliasesOf(game.away, extra.away);
  const since = `${addDays(today, -7)}T00:00:00Z`;   // même période que les résumés : listes déjà lues, rien en plus
  const pool = [];
  for (const id of Object.values(opts.channels ?? {})) if (/^UC/.test(id)) pool.push(...await ytapi.channelVideos(id, since));
  const official = longest(pool.filter((v) => isFullGameOf(v, game, home, away, false)));
  if (official) return { hit: result(official, 'chaine'), searched: false };
  if (!opts.allowSearch) return { hit: null, searched: false };
  const day = new Date(`${game.date_et}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const found = await ytapi.search(`${names.home} vs ${names.away} women's basketball full game ${day}`, `${game.date_et}T00:00:00Z`);
  const copy = longest(found.filter((v) => isFullGameOf(v, game, home, away, true)));
  return { hit: copy ? result(copy, 'recherche') : null, searched: true };
}

/** La vidéo est-elle toujours en ligne ? (les copies de matchs sont parfois retirées ; 1 unité) */
export const stillOnline = async (url) => (await ytapi.details([new URL(url).searchParams.get('v')])).length > 0;
