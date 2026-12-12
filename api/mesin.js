// noodslyc — mesin pencari web milik pengguna sendiri.
// Brave, Tavily, Serper (hasil Google) memakai kunci API pengguna; SearXNG memakai alamat instance pengguna.
// Kunci dikirim lewat header per permintaan, diteruskan ke penyedia, dan tidak disimpan atau dicatat.

const { tanpaHtml, potong, galat, cekHost } = require('./_util');

const UA = 'noodslyc/0.3 (https://noodslyc.my.id; https://github.com/MISYI-qh/noodslyc)';
const TIMEOUT_MS = 8000;
const MAKS_BYTES = 1500000;

function host(u) {
  try { return new URL(u).hostname; } catch (e) { return ''; }
}

function rapikan(daftar, via) {
  return daftar
    .map((x) => ({ title: tanpaHtml(x.title || ''), url: x.url || '', host: x.host || host(x.url || ''), via, text: potong(tanpaHtml(x.text || ''), 500) }))
    .filter((x) => x.title && /^https?:\/\//.test(x.url) && x.text)
    .slice(0, 5);
}

async function panggil(url, opsi) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { ...opsi, signal: ctrl.signal });
    return r;
  } finally {
    clearTimeout(timer);
  }
}

function galatPenyedia(r, nama) {
  if (r.status === 401 || r.status === 403) return galat('kunci', `Kunci ${nama} ditolak. Periksa kuncinya di Pengaturan.`);
  if (r.status === 429) return galat('kuota', `Kuota ${nama} habis atau permintaan terlalu cepat.`);
  return galat('hulu', `${nama} membalas dengan kode ${r.status}.`);
}

const PENYEDIA = {
  async brave(q, kunci) {
    const p = new URLSearchParams({ q, count: '5', country: 'ID' });
    const r = await panggil('https://api.search.brave.com/res/v1/web/search?' + p, {
      headers: { 'Accept': 'application/json', 'X-Subscription-Token': kunci, 'User-Agent': UA },
    });
    if (!r.ok) throw galatPenyedia(r, 'Brave');
    const d = await r.json();
    return rapikan(((d.web && d.web.results) || []).map((x) => ({ title: x.title, url: x.url, host: x.meta_url && x.meta_url.hostname, text: x.description })), 'Brave Search');
  },

  async tavily(q, kunci) {
    const r = await panggil('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + kunci, 'User-Agent': UA },
      body: JSON.stringify({ query: q, max_results: 5, search_depth: 'basic', include_answer: false }),
    });
    if (!r.ok) throw galatPenyedia(r, 'Tavily');
    const d = await r.json();
    return rapikan((d.results || []).map((x) => ({ title: x.title, url: x.url, text: x.content })), 'Tavily');
  },

  async serper(q, kunci) {
    const r = await panggil('https://google.serper.dev/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': kunci, 'User-Agent': UA },
      body: JSON.stringify({ q, gl: 'id', hl: 'id', num: 5 }),
    });
    if (!r.ok) throw galatPenyedia(r, 'Serper');
    const d = await r.json();
    return rapikan((d.organic || []).map((x) => ({ title: x.title, url: x.link, text: x.snippet })), 'Google (lewat Serper)');
  },
};

async function searxng(q, alamat) {
  let u;
  try { u = new URL(alamat); } catch (e) { throw galat('url', 'Alamat SearXNG tidak valid.'); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw galat('url', 'Alamat SearXNG tidak valid.');
  if (u.port && !['80', '443'].includes(u.port)) throw galat('url', 'Port SearXNG harus 80 atau 443.');
  await cekHost(u.hostname); // hanya instance yang bisa diakses publik
  const dasar = u.origin + u.pathname.replace(/\/+$/, '');
  const p = new URLSearchParams({ q, format: 'json', language: 'id' });
  const r = await panggil(`${dasar}/search?${p}`, {
    redirect: 'manual',
    headers: { 'Accept': 'application/json', 'User-Agent': UA },
  });
  if (r.status >= 300 && r.status < 400) throw galat('hulu', 'SearXNG mengalihkan permintaan. Pakai alamat akhir instance-mu.');
  if (r.status === 403) throw galat('hulu', 'SearXNG menolak format JSON. Aktifkan "json" di search.formats pada settings.yml.');
  if (r.status === 429) throw galat('kuota', 'SearXNG membatasi permintaan.');
  if (!r.ok) throw galat('hulu', 'SearXNG membalas dengan kode ' + r.status + '.');
  const teks = await r.text();
  if (teks.length > MAKS_BYTES) throw galat('hulu', 'Balasan SearXNG terlalu besar.');
  let d;
  try { d = JSON.parse(teks); } catch (e) { throw galat('hulu', 'Balasan SearXNG bukan JSON. Pastikan format json diaktifkan.'); }
  return rapikan((d.results || []).map((x) => ({ title: x.title, url: x.url, text: x.content })), 'SearXNG (' + u.hostname + ')');
}

module.exports = async function handler(req, res) {
  const mulai = Date.now();
  res.setHeader('Cache-Control', 'private, no-store');

  const q = String((req.query && req.query.q) || '').trim().slice(0, 200);
  const p = String((req.query && req.query.p) || '').trim();
  if (!q) { res.status(400).json({ error: 'Tulis pertanyaannya dulu.' }); return; }

  try {
    let hasil;
    if (p === 'searxng') {
      const alamat = String((req.headers && req.headers['x-mesin-url']) || '').trim().slice(0, 300);
      if (!alamat) { res.status(400).json({ error: 'Alamat SearXNG belum diisi.' }); return; }
      hasil = await searxng(q, alamat);
    } else if (PENYEDIA[p]) {
      const kunci = String((req.headers && req.headers['x-mesin-key']) || '').trim();
      if (!kunci || kunci.length > 200 || /\s/.test(kunci)) { res.status(400).json({ error: 'Kunci belum diisi atau tidak valid.' }); return; }
      hasil = await PENYEDIA[p](q, kunci);
    } else {
      res.status(400).json({ error: 'Penyedia tidak dikenal.' });
      return;
    }
    res.status(200).json({ results: hasil, ms: Date.now() - mulai });
  } catch (e) {
    const peta = { url: 400, internal: 400, dns: 404, kunci: 401, kuota: 429, hulu: 502 };
    if (e.kode && peta[e.kode]) { res.status(peta[e.kode]).json({ error: e.message }); return; }
    if (e.name === 'AbortError') { res.status(504).json({ error: 'Penyedia terlalu lama membalas.' }); return; }
    res.status(502).json({ error: 'Penyedia tidak bisa dihubungi. Coba lagi sebentar.' });
  }
};
