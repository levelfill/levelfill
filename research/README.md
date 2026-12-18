# Riset tahap 1 (17 Des 2026)
Pertanyaan: di RFQ yang sudah ada, apakah taker di waktu yang sama membayar harga berbeda?
Data: semua event fill kontrak RFQ Arcus di Robinhood Chain selama ±48 jam (`arcus-fetch.mjs`), dihitung `arcus-dispersion.mjs`.
- 3.319 fill, $1,40 juta, 439 taker, 5 maker (2 maker = 92% fill).
- Saham + sisi + menit yang sama dengan 2+ taker: 207 grup, 505 fill (15% dari semua fill).
- Selisih termahal vs termurah di grup: median 1,4 bps, p90 9,3 bps, maks 64 bps. Total kelebihan bayar cuma ±$31, dan sebagian itu gerak pasar biasa.
Batasan: hanya RFQ Arcus (bukan 0x/Bebop/Rialto/AMM), harga sebelum fee, cap waktu hasil interpolasi (meleset median 0,9 dtk, terburuk 7,2 dtk dari 25 sampel).
Kesimpulan: masalah "harga beda-beda" di sini KECIL. Jangan klaim produk ini menghemat banyak uang.

Pembanding: CoW Protocol (satu harga untuk semua dalam satu batch, docs.cow.fi/overview/batch-auctions), Arcus (docs.arcus.xyz/concepts/spot-rfq), 0x RFQ, Bebop, Rialto. Bedanya kita: quote langsung bisa diisi tanpa nunggu batch, MM tunggal pun terikat, koreksinya dibayar dari bond.
