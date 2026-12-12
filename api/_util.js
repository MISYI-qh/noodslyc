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

module.exports = { dekode, tanpaHtml, potong };
