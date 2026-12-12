// noodslyc — peramban bawaan (mode baca)
// Mengunduh satu halaman atas permintaan pengguna dan mengambil teks utamanya.
// Aturan: hanya http/https, tidak boleh ke alamat internal, patuhi robots.txt, batas ukuran dan waktu.

const dns = require('dns').promises;
const net = require('net');

const UA = 'noodslyc/0.1 (+https://noodslyc.my.id; pembaca halaman atas permintaan pengguna)';
const MAX_BYTES = 1500000;
const MAX_TEKS = 6000;
const TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 100;
const cache = new Map();

function galat(kode, pesan) {
  const e = new Error(pesan || kode);
  e.kode = kode;
  return e;
}

function alamatInternal(ip) {
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    return (
      p[0] === 0 || p[0] === 10 || p[0] === 127 ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      p[0] >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:');
  }
  return true;
}

async function cekHost(host) {
  const bersih = host.replace(/^\[|\]$/g, '');
  if (net.isIP(bersih)) {
    if (alamatInternal(bersih)) throw galat('internal', 'Alamat ini tidak boleh dibuka.');
    return;
  }
  let hasil;
  try {
    hasil = await dns.lookup(bersih, { all: true });
  } catch (e) {
    throw galat('dns', 'Alamat web tidak ditemukan.');
  }
  if (!hasil.length || hasil.some((a) => alamatInternal(a.address))) {
    throw galat('internal', 'Alamat ini tidak boleh dibuka.');
  }
}

async function fetchBatas(url, opsi) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...opsi, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function polaRobots(aturan) {
  const esc = aturan.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + esc.replace(/\\\$$/, '$'));
}

async function bolehRobots(u) {
  try {
    const res = await fetchBatas(u.origin + '/robots.txt', {
      redirect: 'follow',
      headers: { 'User-Agent': UA },
    });
    if (!res.ok) return true;
    const teks = (await res.text()).slice(0, 50000);
    let agen = [];
    let sedangAturan = false;
    const larang = [];
    const izin = [];
    for (const mentah of teks.split(/\r?\n/)) {
      const baris = mentah.split('#')[0].trim();
      const m = baris.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
      if (!m) continue;
      const k = m[1].toLowerCase();
      const v = m[2].trim();
      if (k === 'user-agent') {
        if (sedangAturan) { agen = []; sedangAturan = false; }
        agen.push(v.toLowerCase());
      } else if (k === 'disallow' || k === 'allow') {
        sedangAturan = true;
        if (agen.some((a) => a === '*' || a.includes('noodslyc')) && v) {
          (k === 'disallow' ? larang : izin).push(v);
        }
      }
    }
    const path = u.pathname + u.search;
    const terpanjang = (daftar) =>
      daftar.reduce((maks, a) => (polaRobots(a).test(path) ? Math.max(maks, a.length) : maks), -1);
    return terpanjang(larang) <= terpanjang(izin);
  } catch (e) {
    return true; // robots.txt tidak terbaca: anggap tidak ada larangan
  }
}

async function ambil(urlMentah) {
  let u;
  try { u = new URL(urlMentah); } catch (e) { throw galat('url', 'Alamat web tidak valid.'); }
  for (let i = 0; i < 4; i++) {
    if (!/^https?:$/.test(u.protocol)) throw galat('url', 'Hanya alamat http/https yang bisa dibuka.');
    if (u.port && !['80', '443'].includes(u.port)) throw galat('url', 'Port ini tidak didukung.');
    if (u.username || u.password) throw galat('url', 'Alamat web tidak valid.');
    await cekHost(u.hostname);
    if (!(await bolehRobots(u))) throw galat('robots', 'Situs ini meminta bot tidak membaca halamannya.');
    const res = await fetchBatas(u.href, {
      redirect: 'manual',
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'id,en;q=0.8' },
    });
    const lokasi = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && lokasi) {
      u = new URL(lokasi, u);
      continue;
    }
    return { res, u };
  }
  throw galat('redirect', 'Terlalu banyak pengalihan.');
}

async function bacaBadan(res) {
  const reader = res.body.getReader();
  const potongan = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    potongan.push(value);
    if (total >= MAX_BYTES) { try { await reader.cancel(); } catch (e) {} break; }
  }
  const buf = Buffer.concat(potongan.map((p) => Buffer.from(p)));
  const cs = (res.headers.get('content-type') || '').match(/charset=([\w-]+)/i);
  try { return new TextDecoder(cs ? cs[1] : 'utf-8').decode(buf); }
  catch (e) { return new TextDecoder('utf-8').decode(buf); }
}

function dekode(s) {
  return s
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (e) { return ' '; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch (e) { return ' '; } });
}

function ekstrak(html) {
  const jdl = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const judul = jdl ? dekode(jdl.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
  let h = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ');
  const utama = h.match(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i);
  if (utama && utama[2].length > 500) h = utama[2];
  const blok = [];
  const re = /<(h[1-3]|p|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let x;
  while ((x = re.exec(h))) {
    const t = dekode(x[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const tag = x[1].toLowerCase();
    const min = tag[0] === 'h' ? 3 : tag === 'li' ? 25 : 40;
    if (t.length >= min) blok.push(t);
  }
  let teks = '';
  for (const b of blok) {
    if ((teks + '\n\n' + b).length > MAX_TEKS) break;
    teks += (teks ? '\n\n' : '') + b;
  }
  return { judul, teks };
}

function simpan(kunci, nilai) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(kunci, { nilai, at: Date.now() });
}

module.exports = async function handler(req, res) {
  const mulai = Date.now();
  const mentah = String((req.query && req.query.url) || '').trim().slice(0, 2000);
  if (!mentah) { res.status(400).json({ error: 'Tulis alamat webnya dulu.' }); return; }

  const hit = cache.get(mentah);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 's-maxage=600');
    res.status(200).json({ ...hit.nilai, cached: true, ms: Date.now() - mulai });
    return;
  }

  try {
    const { res: balasan, u } = await ambil(mentah);
    if (!balasan.ok) throw galat('status', 'Situs membalas dengan kode ' + balasan.status + '.');
    const tipe = (balasan.headers.get('content-type') || '').toLowerCase();
    if (!/text\/html|application\/xhtml/.test(tipe)) throw galat('tipe', 'Hanya halaman web (HTML) yang bisa dibaca di sini.');
    const html = await bacaBadan(balasan);
    const { judul, teks } = ekstrak(html);
    if (teks.length < 80) {
      throw galat('kosong', 'Halaman ini hampir tidak berisi teks yang bisa dibaca (mungkin butuh JavaScript). Buka langsung di tab baru.');
    }
    const nilai = { url: u.href, host: u.hostname, title: judul || u.hostname, text: teks };
    simpan(mentah, nilai);
    res.setHeader('Cache-Control', 's-maxage=600');
    res.status(200).json({ ...nilai, cached: false, ms: Date.now() - mulai });
  } catch (e) {
    const peta = { url: 400, internal: 400, dns: 404, robots: 403, tipe: 422, kosong: 422, status: 502, redirect: 502 };
    const kode = peta[e.kode];
    if (kode) { res.status(kode).json({ error: e.message }); return; }
    if (e.name === 'AbortError') { res.status(504).json({ error: 'Situs terlalu lama membalas.' }); return; }
    res.status(502).json({ error: 'Halaman gagal dibuka. Coba lagi sebentar.' });
  }
};

module.exports.ekstrak = ekstrak;
module.exports.alamatInternal = alamatInternal;
