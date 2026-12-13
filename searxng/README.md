# SearXNG untuk noodslyc

SearXNG adalah mesin pencari meta open source. Ia menyebar pertanyaan ke banyak mesin pencari lain lalu menggabungkan hasilnya. Folder ini berisi cara memasangnya di VPS sendiri supaya noodslyc punya sumber pencarian web umum.

## Syarat
- VPS Linux dengan Docker dan Docker Compose.
- Subdomain, misalnya `cari.noodslyc.my.id`, dengan record **A** ke alamat IP VPS (di Cloudflare, atur ke *DNS only*).
- Port 80 dan 443 terbuka.

## Pasang
```bash
git clone https://github.com/MISYI-qh/noodslyc.git
cd noodslyc/searxng
cp .env.contoh .env
nano .env            # isi SEARXNG_HOST, SEARXNG_SECRET, SEARXNG_KEY
docker compose up -d
```

Uji dari komputer lain (harus membalas JSON):
```bash
curl -H "X-Noodslyc-Key: ISI_KUNCI" "https://cari.noodslyc.my.id/search?q=tes&format=json" | head -c 300
```
Tanpa header kunci, balasannya harus `403`.

## Sambungkan ke noodslyc
Di Vercel (Project noodslyc, Settings, Environment Variables) isi:
- `SEARXNG_URL` = `https://cari.noodslyc.my.id`
- `SEARXNG_KEY` = nilai yang sama dengan di `.env`

Lalu deploy ulang. Setelah itu SearXNG otomatis ikut dicari untuk semua pertanyaan.

## Catatan jujur
- SearXNG mengambil hasil dari mesin lain (Google, Bing, dan seterusnya), dan banyak dari mereka melarang pengambilan otomatis. Tanggung jawab kepatuhannya ada pada pemilik instance.
- Kalau terlalu ramai, mesin-mesin itu bisa memblokir IP VPS (CAPTCHA, hasil kosong). noodslyc menyimpan hasil selama satu jam untuk mengurangi permintaan.
- Instance ini dikunci dengan `X-Noodslyc-Key`, jadi tidak terbuka untuk umum.
