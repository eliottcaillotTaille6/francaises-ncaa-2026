// Recherche d'une vidéo de match sur une chaîne YouTube (page de recherche de la chaîne, JSON ytInitialData).
// Une vidéo n'est retenue que si son titre contient les deux équipes, une mention « women/féminin »
// et la date du match (± 1 jour). Chaque vidéo retenue est classée : match complet, résumé ou autre.
import { fetchText } from '../lib/http.mjs';
import * as ytapi from '../lib/ytapi.mjs';
import { teamSimilarity } from '../lib/match.mjs';
import { addDays } from '../lib/time.mjs';

const MONTHS = { jan: 1, feb: 2, fev: 2, mar: 3, apr: 4, avr: 4, may: 5, mai: 5, jun: 6, juin: 6, jul: 7, juil: 7, aug: 8, aou: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const plain = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// « Nov 2,2026 », « November 2, 2026 », « December 31 2026 », « 2 nov. 2026 », « 1er nov. 2026 », « 11/2/26 », « 11/02/2026 »
export function titleDate(title) {
  const t = plain(title);
  const us = /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/.exec(t);
  if (us && Number(us[1]) <= 12) return ymd(us[3].length === 2 ? `20${us[3]}` : us[3], Number(us[1]), us[2]);
  let m = /\b([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:\s*,\s*|\s+)(\d{4})\b/.exec(t);
  if (m && MONTHS[m[1]]) return ymd(m[3], MONTHS[m[1]], m[2]);
  m = /\b(\d{1,2})(?:er)?\s+([a-z]{3,4})[a-z]*\.?\s+(\d{4})/.exec(t);
  if (m && (MONTHS[m[2]] || MONTHS[m[2].slice(0, 3)])) return ymd(m[3], MONTHS[m[2]] ?? MONTHS[m[2].slice(0, 3)], m[1]);
  return null;
}

// « 1:52:07 » ou « 9:41 » → secondes
function seconds(text) {
  if (!/^\d+(:\d{2}){1,2}$/.test(text ?? '')) return null;
  return text.split(':').reduce((a, x) => a * 60 + Number(x), 0);
}

/**
 * « full » : match complet (titre « Full Game » et, si la durée est connue, au moins 45 min : 4 × 10 min de jeu,
 * temps morts coupés ; ou, sans « Full Game » dans le titre, au moins 45 min et pas un résumé : Walter Gaming publie
 * souvent les matchs complets sous « Tennessee State vs South Carolina | Women Basketball Nov 28,2026 », 56 min à 1 h 43).
 * « highlights » : résumé. « other » : le reste.
 */
export function videoKind(title, durationS) {
  const t = plain(title ?? '');
  if (/\b(full game|full replay|match complet|rediffusion)\b/.test(t) && (durationS == null || durationS >= 45 * 60)) return 'full';
  if (/\b(highlights?|resume|best of)\b/.test(t)) return 'highlights';
  if (durationS != null && durationS >= 45 * 60) return 'full';
  return 'other';
}

function videos(html) {
  const m = /var ytInitialData = (\{.*?\});<\/script>/s.exec(html);
  if (!m) return [];
  const out = [];
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== 'object') return;
    if (o.videoRenderer) {
      const v = o.videoRenderer;
      out.push({ id: v.videoId, title: (v.title?.runs ?? []).map((r) => r.text).join(''), duration_s: seconds(v.lengthText?.simpleText) });
    }
    Object.values(o).forEach(walk);
  };
  walk(JSON.parse(m[1]));
  return out;
}

export function matchesGame(title, game, names) {
  if (!/women|feminin|femenino/i.test(plain(title))) return false;
  const d = titleDate(title);
  if (!d || ![game.date_et, addDays(game.date_et, -1), addDays(game.date_et, 1)].includes(d)) return false;
  // « WOMEN'S BASKETBALL: Washington State vs. Eastern Washington | December 8, 2026 | Pac-12 » : préfixe ôté
  const matchup = title.split('|')[0].replace(/^[^:|]*\bbasketball\s*:\s*/i, '').replace(/\b(full game|match complet|highlights?|resume|résumé)\b.*$/i, '');
  const sides = matchup.split(/\s+(?:vs\.?|contre|at|@|v)\s+/i).map((s) => s.trim()).filter(Boolean);
  if (sides.length !== 2) return false;
  const best = (side) => (cands) => Math.max(...cands.map((c) => teamSimilarity(side, c)));
  const [a, b] = sides.map(best);
  const ok = (x, y) => x(names.home) >= 0.5 && y(names.away) >= 0.5;
  return ok(a, b) || ok(b, a);
}

/**
 * Cherche le match sur la chaîne. names = { home: [noms possibles], away: [...] }.
 * Renvoie { url, title, kind, duration_s } ou null.
 */
export async function findOnChannel(channel, game, names) {
  if (ytapi.hasApi() && channel.channel_id) {
    // API : toutes les vidéos de la chaîne des 13 derniers jours, lues une fois par mise à jour
    const since = `${addDays(new Date().toISOString().slice(0, 10), -13)}T00:00:00Z`;
    const hit = (await ytapi.channelVideos(channel.channel_id, since)).find((v) => matchesGame(v.title, game, names));
    return hit
      ? { url: `https://www.youtube.com/watch?v=${hit.id}`, title: hit.title, kind: videoKind(hit.title, hit.duration_s), duration_s: hit.duration_s }
      : null;
  }
  const query = `${names.home[0]} ${names.away[0]}`;
  const html = await fetchText(channel.search_url + encodeURIComponent(query), {
    retries: 1, // YouTube qui refuse la connexion ne répond pas mieux 4 fois de suite (coupe-circuit dans update.mjs)
    ttl: 300, // cache très court : le cache est gardé d'une mise à jour à l'autre, une vidéo publiée entre-temps doit être vue
    headers: { 'Accept-Language': 'en-US,en;q=0.8' },
  });
  const hit = videos(html).find((v) => matchesGame(v.title, game, names));
  return hit
    ? { url: `https://www.youtube.com/watch?v=${hit.id}`, title: hit.title, kind: videoKind(hit.title, hit.duration_s), duration_s: hit.duration_s }
    : null;
}
