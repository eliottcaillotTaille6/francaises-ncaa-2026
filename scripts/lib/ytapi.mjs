// API officielle YouTube (YouTube Data API v3), clé dans le secret GitHub YOUTUBE_API_KEY.
// Depuis le 1er décembre 2026, YouTube refuse souvent les pages de recherche aux serveurs de GitHub : l'API, accès
// prévu pour les programmes, n'est pas concernée. Quota gratuit : 10 000 unités par jour.
// - dernières vidéos d'une chaîne : 1 unité par page de 50 (playlist des mises en ligne) + 1 pour les durées ;
// - recherche : 100 unités (réservée aux résumés introuvables sur les chaînes connues, une fois par match et par jour).
// Sans clé (essai en local), les adaptateurs gardent la lecture des pages YouTube.
const KEY = process.env.YOUTUBE_API_KEY;
const API = 'https://www.googleapis.com/youtube/v3';
let units = 0;

export const hasApi = () => !!KEY;
export const usedUnits = () => units;

async function call(path, params, cost) {
  units += cost;
  const u = new URL(API + path);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  u.searchParams.set('key', KEY);
  const r = await fetch(u, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    const reason = /"reason":\s*"([^"]+)"/.exec(body)?.[1] ?? '';
    throw Object.assign(new Error(`API YouTube ${r.status} ${path}${reason ? ` (${reason})` : ''}`), { status: r.status });
  }
  return r.json();
}

// « PT1H32M5S » → secondes
const isoSeconds = (d) => {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d ?? '');
  return m ? ((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) : null;
};

/** Titre, chaîne, date de mise en ligne et durée de vidéos (50 au plus par appel). */
export async function details(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const j = await call('/videos', { part: 'snippet,contentDetails,liveStreamingDetails', id: ids.slice(i, i + 50).join(','), maxResults: 50 }, 1);
    for (const v of j.items ?? []) {
      // direct : la date de mise en ligne est celle de sa programmation (parfois des jours avant le match),
      // on retient l'heure où il a vraiment commencé
      const published = v.liveStreamingDetails?.actualStartTime ?? v.snippet.publishedAt;
      out.push({
        id: v.id, title: v.snippet.title, channel: v.snippet.channelTitle, channel_id: v.snippet.channelId,
        description: v.snippet.description ?? '', published, duration_s: isoSeconds(v.contentDetails.duration),
        age_days: (Date.now() - Date.parse(published)) / 86400000,
      });
    }
  }
  return out;
}

const uploadsMemo = new Map();
/** Vidéos mises en ligne par la chaîne depuis sinceIso (une fois par mise à jour : gardées en mémoire). */
export async function channelVideos(channelId, sinceIso) {
  const key = `${channelId}|${sinceIso}`;
  if (!uploadsMemo.has(key)) {
    uploadsMemo.set(key, (async () => {
      const ids = [];
      let page;
      for (let n = 0; n < 10; n++) {
        const j = await call('/playlistItems', { part: 'contentDetails', playlistId: `UU${channelId.slice(2)}`, maxResults: 50, pageToken: page }, 1);
        const items = j.items ?? [];
        for (const it of items) if ((it.contentDetails.videoPublishedAt ?? '') >= sinceIso) ids.push(it.contentDetails.videoId);
        page = j.nextPageToken;
        if (!page || items.some((it) => (it.contentDetails.videoPublishedAt ?? '') < sinceIso)) break;
      }
      return details(ids);
    })());
  }
  return uploadsMemo.get(key);
}

/** Recherche YouTube (100 unités). */
export async function search(q, sinceIso) {
  const j = await call('/search', { part: 'snippet', type: 'video', q, maxResults: 15, publishedAfter: sinceIso, relevanceLanguage: 'en' }, 100);
  return details((j.items ?? []).map((it) => it.id.videoId));
}
