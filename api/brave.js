// noodslyc — hasil Brave Search memakai kunci API milik pengguna sendiri.
// Kunci dikirim pengguna lewat header per permintaan, diteruskan ke Brave, dan tidak disimpan atau dicatat.

const { tanpaHtml } = require('./_util');

const UA = 'noodslyc/0.2 (https://noodslyc.my.id; https://github.com/MISYI-qh/noodslyc)';

module.exports = async function handler(req, res) {
  const mulai = Date.now();
  res.setHeader('Cache-Control', 'private, no-store');

  const q = String((req.query && req.query.q) || '').trim().slice(0, 200);
  const kunci = String((req.headers && req.headers['x-brave-key']) || '').trim();
  if (!q) { res.status(400).json({ error: 'Tulis pertanyaannya dulu.' }); return; }
  if (!kunci || kunci.length > 200 || /\s/.test(kunci)) {
    res.status(400).json({ error: 'Kunci Brave belum diisi atau tidak valid.' });
    return;
  }

  try {
    const p = new URLSearchParams({ q, count: '5', country: 'ID' });
    const r = await fetch('https://api.search.brave.com/res/v1/web/search?' + p, {
      headers: { 'Accept': 'application/json', 'X-Subscription-Token': kunci, 'User-Agent': UA },
    });
    if (r.status === 401 || r.status === 403) { res.status(401).json({ error: 'Kunci Brave ditolak. Periksa kuncinya di Pengaturan.' }); return; }
    if (r.status === 429) { res.status(429).json({ error: 'Kuota Brave habis atau permintaan terlalu cepat.' }); return; }
    if (!r.ok) { res.status(502).json({ error: 'Brave membalas dengan kode ' + r.status + '.' }); return; }
    const d = await r.json();
    const hasil = ((d.web && d.web.results) || [])
      .map((x) => {
        let host = (x.meta_url && x.meta_url.hostname) || '';
        if (!host) { try { host = new URL(x.url).hostname; } catch (e) { host = ''; } }
        return { title: tanpaHtml(x.title), url: x.url, host, via: 'Brave Search', text: tanpaHtml(x.description || '') };
      })
      .filter((x) => x.title && /^https?:\/\//.test(x.url || '') && x.text);
    res.status(200).json({ results: hasil, ms: Date.now() - mulai });
  } catch (e) {
    res.status(502).json({ error: 'Brave tidak bisa dihubungi. Coba lagi sebentar.' });
  }
};
