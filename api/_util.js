// Fungsi bantu bersama untuk fungsi serverless (awalan _ = bukan endpoint).

function dekode(s) {
  return String(s)
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (e) { return ' '; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch (e) { return ' '; } });
}

// Buang HTML. Blok kode diganti penanda supaya jawaban tidak berisi potongan kode yang terpotong.
function tanpaHtml(s) {
  return dekode(
    String(s || '')
      .replace(/<pre[\s\S]*?<\/pre>/gi, ' [potongan kode] ')
      .replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ').replace(/\s+([.,;:!?)])/g, '$1').replace(/\(\s+/g, '(').trim();
}

function potong(t, n) {
  if (t.length <= n) return t;
  const p = t.slice(0, n);
  const spasi = p.lastIndexOf(' ');
  return (spasi > n * 0.6 ? p.slice(0, spasi) : p).replace(/[,;:\s]+$/, '') + '\u2026';
}

const dns = require('dns').promises;
const net = require('net');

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

// Pastikan nama host mengarah ke alamat publik (bukan jaringan internal).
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

module.exports = { dekode, tanpaHtml, potong, galat, alamatInternal, cekHost };
