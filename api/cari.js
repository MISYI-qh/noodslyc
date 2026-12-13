// noodslyc — pencarian sopan ke sumber terbuka.
// Sumber: Wikipedia (selalu), Stack Overflow, Hacker News, OpenAlex (dipilih otomatis sesuai topik).
// Prinsip: cache dulu, User-Agent jujur, jeda antar permintaan per situs, berhenti kalau dibatasi.

const { dekode, tanpaHtml, potong } = require('./_util');
const Peringkat = require('../lib/peringkat.js');

const UA = 'noodslyc/0.2 (https://noodslyc.my.id; https://github.com/MISYI-qh/noodslyc)';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 jam
const CACHE_MAX = 500;
const MIN_GAP_MS = 250; // jeda minimum antar permintaan ke situs yang sama
const JEDA_KHUSUS = { 'export.arxiv.org': 3000 }; // arXiv meminta 1 permintaan per 3 detik
const MAKS_SUMBER = 6;

const cache = new Map();
const giliran = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function terbatas() {
  const e = new Error('Sumber sedang membatasi permintaan');
  e.code = 'rate_limited';
  return e;
}

async function politeFetch(url, opsi) {
  const o = opsi || {};
  const host = new URL(url).host;
  const sekarang = Date.now();
  const giliranKu = Math.max(sekarang, giliran.get(host) || 0);
  giliran.set(host, giliranKu + (JEDA_KHUSUS[host] || MIN_GAP_MS));
  if (giliranKu > sekarang) await sleep(giliranKu - sekarang);
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept': o.teks ? 'application/atom+xml,text/xml' : 'application/json', ...(o.headers || {}) },
  });
  if (res.status === 429 || res.status === 503) throw terbatas();
  if (!res.ok && res.status !== 400) throw new Error('Sumber membalas ' + res.status);
  return o.teks ? res.text() : res.json();
}

/* ---------- sumber ---------- */

async function wikiBahasa(lang, q) {
  const params = new URLSearchParams({
    action: 'query', format: 'json', generator: 'search', gsrsearch: q, gsrlimit: '3',
    prop: 'extracts|info', exintro: '1', explaintext: '1', exsentences: '3', exlimit: 'max',
    inprop: 'url', redirects: '1',
  });
  const data = await politeFetch(`https://${lang}.wikipedia.org/w/api.php?${params}`);
  const pages = data && data.query && data.query.pages ? Object.values(data.query.pages) : [];
  return pages
    .filter((p) => p.extract && p.extract.trim().length > 0)
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map((p) => ({ title: p.title, url: p.fullurl, host: `${lang}.wikipedia.org`, via: 'Wikipedia', text: bersih(p.extract) }));
}

async function wikipedia(q) {
  let hasil = await wikiBahasa('id', q);
  if (hasil.length === 0) hasil = await wikiBahasa('en', q);
  return hasil.slice(0, 3);
}

async function stackoverflow(q) {
  const p = new URLSearchParams({
    order: 'desc', sort: 'relevance', q, accepted: 'True', site: 'stackoverflow', pagesize: '3',
  });
  const d = await politeFetch('https://api.stackexchange.com/2.3/search/advanced?' + p);
  if (d.error_id || d.backoff) throw terbatas();
  const tanya = (d.items || []).filter((i) => i.accepted_answer_id).slice(0, 2);
  if (!tanya.length) return [];
  const ids = tanya.map((i) => i.accepted_answer_id).join(';');
  const a = await politeFetch(`https://api.stackexchange.com/2.3/answers/${ids}?site=stackoverflow&filter=withbody`);
  if (a.error_id || a.backoff) throw terbatas();
  const peta = new Map((a.items || []).map((x) => [x.answer_id, x]));
  return tanya
    .map((i) => {
      const jawab = peta.get(i.accepted_answer_id);
      if (!jawab) return null;
      const judul = dekode(i.title);
      return {
        title: judul, url: i.link, host: 'stackoverflow.com', via: 'Stack Overflow',
        text: potong('Pertanyaan: ' + judul + '. Jawaban terpilih: ' + tanpaHtml(jawab.body), 600),
      };
    })
    .filter(Boolean);
}

async function hackernews(q) {
  const p = new URLSearchParams({ query: q, tags: 'story', hitsPerPage: '3' });
  const d = await politeFetch('https://hn.algolia.com/api/v1/search?' + p);
  return (d.hits || [])
    .filter((h) => h.title && h.objectID)
    .slice(0, 2)
    .map((h) => ({
      title: h.title,
      url: 'https://news.ycombinator.com/item?id=' + h.objectID,
      host: 'news.ycombinator.com', via: 'Hacker News',
      text: `${h.title}. Dibahas di Hacker News: ${h.points || 0} poin, ${h.num_comments || 0} komentar.` +
        (h.story_text ? ' ' + potong(tanpaHtml(h.story_text), 300) : ''),
    }));
}

function susunAbstrak(inv) {
  if (!inv) return '';
  const kata = [];
  for (const [w, posisi] of Object.entries(inv)) for (const i of posisi) kata[i] = w;
  return kata.filter(Boolean).join(' ');
}

async function openalex(q) {
  const p = new URLSearchParams({ search: q, 'per-page': '4', select: 'id,title,publication_year,doi,abstract_inverted_index' });
  const d = await politeFetch('https://api.openalex.org/works?' + p);
  return (d.results || [])
    .map((w) => ({ w, abs: susunAbstrak(w.abstract_inverted_index) }))
    .filter((x) => x.w.title && x.abs.length > 80)
    .slice(0, 2)
    .map(({ w, abs }) => ({
      title: tanpaHtml(w.title),
      url: w.doi || w.id,
      host: w.doi ? 'doi.org' : 'openalex.org',
      via: 'OpenAlex',
      text: `${tanpaHtml(w.title)}${w.publication_year ? ' (' + w.publication_year + ')' : ''}. ${potong(abs, 500)}`,
    }));
}

async function marginalia(q) {
  const p = new URLSearchParams({ query: q, count: '5' });
  const d = await politeFetch('https://api2.marginalia-search.com/search?' + p, { headers: { 'API-Key': 'public' } });
  return (d.results || [])
    .filter((r) => r.url && r.title && /^https?:\/\//.test(r.url))
    .slice(0, 3)
    .map((r) => {
      let host = '';
      try { host = new URL(r.url).hostname; } catch (e) {}
      const isi = tanpaHtml(r.description || '');
      return { title: tanpaHtml(r.title), url: r.url, host, via: 'Marginalia', text: isi ? potong(isi, 400) : tanpaHtml(r.title) };
    });
}

function ambilTag(blok, tag) {
  const m = blok.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>', 'i'));
  return m ? tanpaHtml(m[1]) : '';
}

async function arxiv(q) {
  const kata = q.split(/\s+/).map((t) => t.replace(/[^\p{L}\p{N}]/gu, '')).filter((t) => t.length > 2).slice(0, 6);
  if (!kata.length) return [];
  const sq = kata.map((t) => 'all:' + t).join('+AND+');
  const xml = await politeFetch(`https://export.arxiv.org/api/query?search_query=${sq}&start=0&max_results=3&sortBy=relevance`, { teks: true });
  const hasil = [];
  const re = /<entry>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = re.exec(xml)) && hasil.length < 2) {
    const judul = ambilTag(m[1], 'title');
    const abs = ambilTag(m[1], 'summary');
    const id = ambilTag(m[1], 'id');
    const tahun = (ambilTag(m[1], 'published') || '').slice(0, 4);
    if (!judul || abs.length < 80 || !/^https?:\/\//.test(id)) continue;
    hasil.push({ title: judul, url: id.replace(/^http:/, 'https:'), host: 'arxiv.org', via: 'arXiv', text: `${judul}${tahun ? ' (' + tahun + ')' : ''}. ${potong(abs, 500)}` });
  }
  return hasil;
}

async function europepmc(q) {
  const p = new URLSearchParams({ query: q, format: 'json', resultType: 'core', pageSize: '3' });
  const d = await politeFetch('https://www.ebi.ac.uk/europepmc/webservices/rest/search?' + p);
  return ((d.resultList && d.resultList.result) || [])
    .map((r) => ({ r, abs: tanpaHtml(r.abstractText || '') }))
    .filter((x) => x.r.title && x.r.id && x.r.source && x.abs.length > 80)
    .slice(0, 2)
    .map(({ r, abs }) => ({
      title: tanpaHtml(r.title), url: `https://europepmc.org/article/${r.source}/${r.id}`, host: 'europepmc.org', via: 'Europe PMC',
      text: `${tanpaHtml(r.title)}${r.pubYear ? ' (' + r.pubYear + (r.journalTitle ? ', ' + r.journalTitle : '') + ')' : ''}. ${potong(abs, 500)}`,
    }));
}

async function openlibrary(q) {
  const p = new URLSearchParams({ q, limit: '3', fields: 'key,title,author_name,first_publish_year,subject' });
  const d = await politeFetch('https://openlibrary.org/search.json?' + p);
  return (d.docs || [])
    .filter((b) => b.title && b.key)
    .slice(0, 2)
    .map((b) => ({
      title: b.title, url: 'https://openlibrary.org' + b.key, host: 'openlibrary.org', via: 'Open Library',
      text: `${b.title}${b.author_name ? ' oleh ' + b.author_name.slice(0, 3).join(', ') : ''}${b.first_publish_year ? ' (terbit pertama ' + b.first_publish_year + ')' : ''}.` +
        (b.subject ? ' Subjek: ' + b.subject.slice(0, 5).join(', ') + '.' : ''),
    }));
}

async function npmpaket(q) {
  const p = new URLSearchParams({ text: q, size: '3' });
  const d = await politeFetch('https://registry.npmjs.org/-/v1/search?' + p);
  return (d.objects || [])
    .map((o) => o.package)
    .filter((k) => k && k.name && k.description)
    .slice(0, 2)
    .map((k) => ({
      title: k.name, url: (k.links && k.links.npm) || 'https://www.npmjs.com/package/' + k.name, host: 'npmjs.com', via: 'npm',
      text: `${k.name}: ${tanpaHtml(k.description)}${k.version ? ' (versi ' + k.version + ')' : ''}`,
    }));
}

// SearXNG milik noodslyc sendiri: aktif hanya kalau SEARXNG_URL diisi di pengaturan hosting.
async function searxngBawaan(q) {
  const dasar = (process.env.SEARXNG_URL || '').replace(/\/+$/, '');
  if (!dasar) return [];
  const p = new URLSearchParams({ q, format: 'json', language: 'id' });
  const headers = process.env.SEARXNG_KEY ? { 'X-Noodslyc-Key': process.env.SEARXNG_KEY } : {};
  const d = await politeFetch(dasar + '/search?' + p, { headers });
  return (d.results || [])
    .filter((r) => r.title && /^https?:\/\//.test(r.url || ''))
    .map((r) => {
      let host = '';
      try { host = new URL(r.url).hostname; } catch (e) {}
      return { title: tanpaHtml(r.title), url: r.url, host, via: 'SearXNG', text: potong(tanpaHtml(r.content || ''), 400) };
    })
    .filter((r) => r.text)
    .slice(0, 5);
}

/* ---------- pemilihan sumber ---------- */

const KODE = /\b(error|bug|exception|python|javascript|typescript|java|kotlin|swift|rust|golang|css|html|sql|react|node|nodejs|npm|git|github|docker|linux|api|json|regex|function|fungsi|kode|coding|pemrograman|programming|framework|library|compile|android|flutter|database|stack\s?trace)\b/;
const TEKNO = /\b(ai|llm|startup|teknologi|technology|tech|open source|gpu|machine learning|blockchain)\b/;
const RISET = /\b(penelitian|riset|jurnal|makalah|paper|papers|study|studies|research|ilmiah|meta-analysis|systematic review)\b/;

const SAINS = /\b(machine learning|neural|llm|algoritma|algorithm|quantum|kuantum|fisika|physics|matematika|mathematics)\b/;
const SEHAT = /\b(penyakit|gejala|obat|vaksin|terapi|kanker|diabetes|kesehatan|medis|klinis|disease|symptom|treatment|clinical|therapy|vitamin|infeksi|virus)\b/;
const BUKU = /\b(buku|novel|penulis|pengarang|book|author|isbn|penerbit)\b/;
const PAKET = /\b(npm|package|paket|pustaka|library|nodejs|node\.js|react|vue|express)\b/;

const SEMUA = ['wiki', 'mg', 'so', 'hn', 'oa', 'ax', 'pm', 'ol', 'npm'];
const ADA_SEARXNG = () => !!process.env.SEARXNG_URL;
const NAMA = {
  wiki: 'Wikipedia', mg: 'Marginalia', so: 'Stack Overflow', hn: 'Hacker News', oa: 'OpenAlex',
  ax: 'arXiv', pm: 'Europe PMC', ol: 'Open Library', npm: 'npm', sx: 'SearXNG',
};

function pilihSumber(q, diminta) {
  const kecil = q.toLowerCase();
  const aktif = new Set(diminta);
  const tugas = [];
  if (aktif.has('wiki')) tugas.push(['wiki', wikipedia]);
  if (aktif.has('mg')) tugas.push(['mg', marginalia]);
  if (aktif.has('so') && KODE.test(kecil)) tugas.push(['so', stackoverflow]);
  if (aktif.has('hn') && (KODE.test(kecil) || TEKNO.test(kecil))) tugas.push(['hn', hackernews]);
  if (aktif.has('oa') && RISET.test(kecil)) tugas.push(['oa', openalex]);
  if (aktif.has('ax') && (RISET.test(kecil) || SAINS.test(kecil))) tugas.push(['ax', arxiv]);
  if (aktif.has('pm') && SEHAT.test(kecil)) tugas.push(['pm', europepmc]);
  if (aktif.has('ol') && BUKU.test(kecil)) tugas.push(['ol', openlibrary]);
  if (aktif.has('npm') && PAKET.test(kecil)) tugas.push(['npm', npmpaket]);
  if (ADA_SEARXNG()) tugas.push(['sx', searxngBawaan]);
  if (!tugas.length) tugas.push(['wiki', wikipedia]);
  return tugas;
}

// Buang aksara yang tidak punya font di kebanyakan HP (Jawa, Bali, Sunda) supaya tidak tampil kotak-kotak.
function bersih(t) {
  return t
    .replace(/[\uA980-\uA9DF\u1B00-\u1B7F\u1B80-\u1BBF\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]+/g, '')
    .replace(/\b(?:Hanzi|Hanja|Kanji|Hangul|Aksara [A-Za-z]+)\s*:\s*[;,]?\s*/g, '')
    .replace(/\(\s*[,;]\s*/g, '(')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function susunJawaban(sumber) {
  // Jawaban ekstraktif: tiap bagian diambil dari teks sumber dan diberi nomor. Tidak ada kalimat yang dikarang.
  return sumber.map((s, i) => `${s.text} [${i + 1}]`).join('\n\n');
}

function ingat(kunci, nilai) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(kunci, { nilai, at: Date.now() });
}

module.exports = async function handler(req, res) {
  const mulai = Date.now();
  const q = String((req.query && req.query.q) || '').trim().slice(0, 200);
  if (!q) { res.status(400).json({ error: 'Tulis pertanyaannya dulu.' }); return; }

  const diminta = String((req.query && req.query.s) || SEMUA.join(','))
    .split(',').map((x) => x.trim()).filter((x) => SEMUA.includes(x));
  const kunci = q.toLowerCase() + '|' + diminta.slice().sort().join(',');

  const hit = cache.get(kunci);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json({ ...hit.nilai, cached: true, ms: Date.now() - mulai });
    return;
  }

  const tugas = pilihSumber(q, diminta.length ? diminta : SEMUA);
  const hasil = await Promise.allSettled(tugas.map(([, fn]) => fn(q)));

  const kandidat = [];
  let dibatasi = false;
  let berhasilAda = false;
  hasil.forEach((h, i) => {
    if (h.status === 'fulfilled') {
      berhasilAda = true;
      h.value.forEach((x, urut) => kandidat.push({ ...x, rank: urut }));
    } else if (h.reason && h.reason.code === 'rate_limited') {
      dibatasi = true;
    }
  });

  if (!berhasilAda) {
    res.status(dibatasi ? 503 : 502).json({
      error: dibatasi ? 'Sumber sedang sibuk. Coba lagi beberapa saat lagi.' : 'Pencarian gagal. Coba lagi sebentar.',
    });
    return;
  }

  // Algoritma sendiri: buang yang tidak nyambung dengan pertanyaan, urutkan dari yang paling cocok.
  const terpilih = Peringkat.urutkan(q, kandidat, { maks: MAKS_SUMBER });
  const mesin = [...new Set(terpilih.map((x) => x.via))];
  if (terpilih.length === 0) {
    res.status(200).json({
      q, answer: '', sources: [], found: false, engines: tugas.map(([k]) => NAMA[k]),
      message: 'Belum ada jawaban untuk ini di sumber yang tersedia. Coba kata kunci lain.',
      ms: Date.now() - mulai,
    });
    return;
  }

  const catatan = [];
  if (mesin.includes('Europe PMC')) catatan.push('Sumber kesehatan bersifat informasi umum, bukan nasihat medis');
  const nilai = { q, answer: susunJawaban(terpilih), sources: terpilih, found: true, engines: mesin, notes: catatan };
  ingat(kunci, nilai);
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  res.status(200).json({ ...nilai, cached: false, ms: Date.now() - mulai });
};

module.exports.pilihSumber = pilihSumber;
module.exports.bersih = bersih;
module.exports.susunAbstrak = susunAbstrak;
module.exports.ambilTag = ambilTag;
