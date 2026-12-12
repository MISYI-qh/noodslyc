// noodslyc — pencarian sopan ke sumber terbuka (versi awal: Wikipedia)
// Prinsip: cache dulu, User-Agent jujur, jeda antar permintaan, berhenti kalau ditolak.

const UA = 'noodslyc/0.1 (https://noodslyc.my.id; https://github.com/MISYI-qh/noodslyc)';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 jam
const CACHE_MAX = 500;
const MIN_GAP_MS = 250; // jeda minimum antar permintaan ke Wikipedia

const cache = new Map();
let lastCall = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function politeFetch(url) {
  const wait = lastCall + MIN_GAP_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
  if (res.status === 429 || res.status === 503) {
    const err = new Error('Sumber sedang membatasi permintaan');
    err.code = 'rate_limited';
    throw err;
  }
  if (!res.ok) throw new Error('Sumber membalas ' + res.status);
  return res.json();
}

async function searchWikipedia(lang, q) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: q,
    gsrlimit: '3',
    prop: 'extracts|info',
    exintro: '1',
    explaintext: '1',
    exsentences: '3',
    exlimit: 'max',
    inprop: 'url',
    redirects: '1',
  });
  const data = await politeFetch(`https://${lang}.wikipedia.org/w/api.php?${params}`);
  const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
  return pages
    .filter((p) => p.extract && p.extract.trim().length > 0)
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map((p) => ({
      title: p.title,
      url: p.fullurl,
      host: `${lang}.wikipedia.org`,
      text: bersih(p.extract),
    }));
}

// Buang aksara yang tidak punya font di kebanyakan HP (Jawa, Bali, Sunda) supaya tidak tampil kotak-kotak.
function bersih(t) {
  return t
    .replace(/[\uA980-\uA9DF\u1B00-\u1B7F\u1B80-\u1BBF]+/g, '')
    .replace(/\(\s*[,;]\s*/g, '(')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAnswer(sources) {
  // Jawaban ekstraktif: tiap bagian diambil dari teks sumber dan diberi nomor.
  // (Perangkum AI menyusul; sementara tidak ada kalimat yang dikarang.)
  const parts = sources.map((s, i) => `${s.text} [${i + 1}]`);
  return parts.join('\n\n');
}

function remember(key, value) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value); // buang yang paling lama
  cache.set(key, { value, at: Date.now() });
}

module.exports = async function handler(req, res) {
  const started = Date.now();
  const q = String((req.query && req.query.q) || '').trim().slice(0, 200);
  if (!q) {
    res.status(400).json({ error: 'Tulis pertanyaannya dulu.' });
    return;
  }

  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json({ ...hit.value, cached: true, ms: Date.now() - started });
    return;
  }

  try {
    let sources = await searchWikipedia('id', q);
    if (sources.length === 0) sources = await searchWikipedia('en', q);

    if (sources.length === 0) {
      res.status(200).json({
        q, answer: '', sources: [], found: false, engines: ['Wikipedia'],
        message: 'Belum ada jawaban untuk ini di sumber yang tersedia. Coba kata kunci lain.',
        ms: Date.now() - started,
      });
      return;
    }

    const value = { q, answer: buildAnswer(sources), sources, found: true, engines: ['Wikipedia'] };
    remember(key, value);
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json({ ...value, cached: false, ms: Date.now() - started });
  } catch (err) {
    if (err.code === 'rate_limited') {
      res.status(503).json({ error: 'Sumber sedang sibuk. Coba lagi beberapa saat lagi.' });
    } else {
      res.status(502).json({ error: 'Pencarian gagal. Coba lagi sebentar.' });
    }
  }
};
