// noodslyc — penyaring dan pengurut hasil pencarian (dipakai di server dan di browser).
// Tujuan: hasil yang tidak nyambung dengan pertanyaan dibuang, dan yang paling cocok naik ke atas.

(function (akar, pabrik) {
  if (typeof module === 'object' && module.exports) module.exports = pabrik();
  else akar.Peringkat = pabrik();
})(typeof self !== 'undefined' ? self : this, function () {
  var HENTI = {};
  ('apa itu adalah ialah siapa kapan dimana di mana kemana bagaimana gimana cara kenapa mengapa yang dan atau ke dari untuk dengan pada dalam oleh ' +
   'tentang soal arti definisi jelaskan sebutkan tolong dong sih deh the an is are was were what who when where how why of to in on for and or ' +
   'does do did can could please tell me about terbaru terkini latest newest').split(' ').forEach(function (k) { HENTI[k] = 1; });

  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  }
  function token(s) { var n = norm(s); return n ? n.split(' ') : []; }

  // Istilah kunci = kata pertanyaan tanpa kata tanya/penghubung.
  function kunci(q) {
    var seen = {}, hasil = [];
    token(q).forEach(function (t) {
      if (t.length < 2 || HENTI[t] || seen[t]) return;
      seen[t] = 1; hasil.push(t);
    });
    return hasil;
  }

  function cocok(k, kata) {
    for (var i = 0; i < kata.length; i++) {
      var w = kata[i];
      if (w === k) return true;
      if (k.length >= 5 && w.indexOf(k) === 0) return true;
      if (w.length >= 5 && k.indexOf(w) === 0) return true;
    }
    return false;
  }

  function penaltiHalaman(judulN, q, frasa) {
    var umum = /^\d{1,4}( sm| m| m\.)?$/.test(judulN) || /^(daftar|kategori|list of|category|portal|templat)\b/.test(judulN) || /disambiguasi|disambiguation/.test(judulN);
    if (!umum) return 0;
    if (/^\d+$/.test(frasa) || /\b(daftar|list|tahun|kategori)\b/.test(norm(q))) return 0;
    return 4;
  }

  function nilai(q, item, ks) {
    var judulN = norm(item.title), teksN = norm(String(item.text || '').slice(0, 400));
    var judulT = judulN ? judulN.split(' ') : [], isiT = teksN ? teksN.split(' ') : [];
    var frasa = ks.join(' ');
    var n = ks.length || 1;
    var jc = ks.filter(function (k) { return cocok(k, judulT); }).length / n;
    var ic = ks.filter(function (k) { return cocok(k, judulT) || cocok(k, isiT); }).length / n;
    var bonus = 0;
    if (frasa) {
      if (judulN === frasa) bonus += 3;
      else if (judulN.indexOf(frasa) === 0) bonus += 1.5;
      else if (judulN.indexOf(frasa) >= 0) bonus += 1;
      if (teksN.indexOf(frasa) >= 0) bonus += 1;
    }
    var prior = 1 / (1 + (item.rank || 0));
    var penalti = penaltiHalaman(judulN, q, frasa);
    var skor = 4 * jc + 2 * ic + bonus + 0.8 * prior - penalti;
    // Lolos bila nyambung: ada istilah kunci di judul, atau sebagian besar ada di teks.
    // Teratas dari Wikipedia selalu lolos (bisa saja terjemahan, mis. "fotosintesis" -> "Photosynthesis").
    var lolos = !ks.length || jc > 0 || ic >= 0.5 || (item.via === 'Wikipedia' && (item.rank || 0) === 0 && penalti === 0);
    return { skor: Math.round(skor * 100) / 100, lolos: lolos };
  }

  // Saring + urutkan. Hasil: item yang sama dengan tambahan .skor, dari yang paling cocok.
  function urutkan(q, items, opsi) {
    var ks = kunci(q), terlihat = {}, hasil = [];
    items.forEach(function (it, i) {
      var h = nilai(q, it, ks);
      if (!h.lolos) return;
      var kopi = {}; for (var p in it) kopi[p] = it[p];
      kopi.skor = h.skor; kopi._i = i;
      var u = String(it.url || '').replace(/[#?].*$/, '').replace(/\/+$/, '').toLowerCase();
      if (u && terlihat[u] !== undefined) {
        if (hasil[terlihat[u]].skor >= kopi.skor) return;
        hasil[terlihat[u]] = kopi; return;
      }
      terlihat[u] = hasil.length; hasil.push(kopi);
    });
    hasil.sort(function (a, b) { return b.skor - a.skor || a._i - b._i; });
    hasil.forEach(function (x) { delete x._i; });
    var maks = (opsi && opsi.maks) || hasil.length;
    return hasil.slice(0, maks);
  }

  return { kunci: kunci, nilai: nilai, urutkan: urutkan, norm: norm };
});
