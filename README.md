# noodslyc

Mesin pencari yang mencari ke sumber terbuka, menggabungkan hasilnya jadi satu jawaban, dan selalu menampilkan sumbernya.

Situs: https://noodslyc.my.id

## Status

Versi awal. Sumber terbuka tanpa kunci: Wikipedia dan Marginalia (selalu), lalu sesuai topik: Stack Overflow, Hacker News, npm, OpenAlex, arXiv, Europe PMC, Open Library. Opsional, milik pengguna sendiri: Brave Search, Tavily, Serper (hasil Google), dan instance SearXNG.
Jawaban masih ekstraktif (diambil langsung dari teks sumber, tidak dikarang). Perangkum AI menyusul.

## Cara kerja

1. Pertanyaan masuk ke `/api/cari`.
2. Cek simpanan (cache) dulu. Kalau sudah pernah dicari dan masih baru, langsung dijawab.
3. Kalau belum, cari ke sumber dengan sopan: `User-Agent` jujur, jeda antar permintaan, berhenti kalau dibatasi.
4. Hasil digabung jadi satu jawaban, tiap bagian diberi nomor sumber.

## Prinsip bot

- Hanya memakai API resmi dan sumber yang membolehkan akses otomatis.
- Tidak menyamar sebagai manusia dan tidak melewati CAPTCHA.
- Tidak melakukan scraping halaman hasil mesin pencari lain.

## Struktur

- `index.html` — tampilan chat (hanya teks), riwayat dan pengaturan disimpan di perangkat (localStorage)
- `api/cari.js` — pencarian Wikipedia (jawaban + sumber)
- `lib/peringkat.js` — algoritma penyaring dan pengurut hasil (dipakai di server dan browser)
- `searxng/` — cara memasang SearXNG milik noodslyc di VPS (aktif lewat variabel `SEARXNG_URL` dan `SEARXNG_KEY`)
- `api/mesin.js` — meneruskan pencarian ke Brave/Tavily/Serper/SearXNG dengan kunci atau alamat milik pengguna (tidak disimpan)
- `api/baca.js` — peramban bawaan (mode baca halaman web)
- `tentang.html`, `privasi.html`, `ketentuan.html` — halaman informasi
- `assets/` — logo dan ikon

## Jalan lokal

```bash
npx vercel dev
```

## Lisensi teks sumber

Teks dari Wikipedia berlisensi CC BY-SA 4.0. Tiap jawaban menautkan artikel asalnya.
