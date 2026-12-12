// noodslyc — pencarian sopan ke sumber terbuka.
// Sumber: Wikipedia (selalu), Stack Overflow, Hacker News, OpenAlex (dipilih otomatis sesuai topik).
// Prinsip: cache dulu, User-Agent jujur, jeda antar permintaan per situs, berhenti kalau dibatasi.

const { dekode, tanpaHtml, potong } = require('./_util');

const UA = 'noodslyc/0.2 (https://noodslyc.my.id; https://github.com/MISYI-qh/noodslyc)';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 jam
const CACHE_MAX = 500;
const MIN_GAP_MS = 250; // jeda minimum antar permintaan ke situs yang sama
const MAKS_SUMBER = 6;

const cache = new Map();
const giliran = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function terbatas() {
  const e = new Error('Sumber sedang membatasi permintaan');
  e.code = 'rate_limited';
  return e;
}

async function politeFetch(url) {
  const host = new URL(url).host;
  const sekarang = Date.now();
  const giliranKu = Math.max(sekarang, giliran.get(host) || 0);
  giliran.set(host, giliranKu + MIN_GAP_MS);
  if (giliranKu > sekarang) await sleep(giliranKu - sekarang);
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
  if (res.status === 429 || res.status === 503) throw terbatas();
  if (!res.ok && res.status !== 400) throw new Error('Sumber membalas ' + res.status);
  return res.json();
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

/* ---------- pemilihan sumber ---------- */

const KODE = /\b(error|bug|exception|python|javascript|typescript|java|kotlin|swift|rust|golang|css|html|sql|react|node|nodejs|npm|git|github|docker|linux|api|json|regex|function|fungsi|kode|coding|pemrograman|programming|framework|library|compile|android|flutter|database|stack\s?trace)\b/;
const TEKNO = /\b(ai|llm|startup|teknologi|technology|tech|open source|gpu|machine learning|blockchain)\b/;
const RISET = /\b(penelitian|riset|jurnal|makalah|paper|papers|study|studies|research|ilmiah|meta-analysis|systematic review)\b/;

const SEMUA = ['wiki', 'so', 'hn', 'oa'];
const NAMA = { wiki: 'Wikipedia', so: 'Stack Overflow', hn: 'Hacker News', oa: 'OpenAlex' };

function pilihSumber(q, diminta) {
  const kecil = q.toLowerCase();
  const aktif = new Set(diminta);
  const tugas = [];
  if (aktif.has('wiki')) tugas.push(['wiki', wikipedia]);
  if (aktif.has('so') && KODE.test(kecil)) tugas.push(['so', stackoverflow]);
  if (aktif.has('hn') && (KODE.test(kecil) || TEKNO.test(kecil))) tugas.push(['hn', hackernews]);
  if (aktif.has('oa') && RISET.test(kecil)) tugas.push(['oa', openalex]);
  if (!tugas.length) tugas.push(['wiki', wikipedia]);
  return tugas;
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

  const sumber = [];
  const mesin = [];
  let dibatasi = false;
  let berhasilAda = false;
  hasil.forEach((h, i) => {
    if (h.status === 'fulfilled') {
      berhasilAda = true;
      if (h.value.length) { mesin.push(NAMA[tugas[i][0]]); sumber.push(...h.value); }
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

  const terpilih = sumber.slice(0, MAKS_SUMBER);
  if (terpilih.length === 0) {
    res.status(200).json({
      q, answer: '', sources: [], found: false, engines: tugas.map(([k]) => NAMA[k]),
      message: 'Belum ada jawaban untuk ini di sumber yang tersedia. Coba kata kunci lain.',
      ms: Date.now() - mulai,
    });
    return;
  }

  const nilai = { q, answer: susunJawaban(terpilih), sources: terpilih, found: true, engines: mesin };
  ingat(kunci, nilai);
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  res.status(200).json({ ...nilai, cached: false, ms: Date.now() - mulai });
};

module.exports.pilihSumber = pilihSumber;
module.exports.susunAbstrak = susunAbstrak;
