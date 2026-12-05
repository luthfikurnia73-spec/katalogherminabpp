# Teks Pull Request (siap tempel)

Judul: Sinkronisasi AFYA: worker terjadwal, status jadwal, antrean booking

Tautan buka PR: https://github.com/luthfikurnia73-spec/katalogherminabpp/compare/main...afya-sync?expand=1
(Catatan: API menolak pembuatan PR karena token fine-grained user tidak memiliki permission "Pull requests" — buka lewat tautan di atas, atau tambahkan permission Pull requests: Read and write lalu minta dibuatkan ulang.)

## Ringkasan
Branch ini memasang paket sinkronisasi AFYA untuk Katalog RS Hermina Balikpapan — diuji di branch terpisah, belum live sampai PR ini di-merge dan langkah manual di bawah selesai.

Isi:
- afya-worker/ — worker Node.js berkode tetap (bukan AI): --mode=jadwal mengekspor 3 tab Doctor Practice Schedule dari AFYA, mengubahnya ke struktur web, dan menghitung status Praktek / Berubah Sementara / Tidak Praktek lengkap dengan keterangan sampai kapan; --mode=booking memproses antrean booking (verifikasi pasien terdaftar via NIK — tidak pernah membuat pasien baru). Default DRY_RUN=1 (simulasi).
- .github/workflows/afya-sync.yml — menjalankan worker tiap 15 menit + bisa dipicu manual (pilihan mode). Bila secrets AFYA belum diisi, run dilewati dengan peringatan (sukses, tanpa error).
- backend/Code-AfyaSync.gs — modul tambahan Apps Script: sheet JadwalAFYA, StatusJadwal, AntreanBooking, Statistik + action syncJadwalAfya, getJadwalAfya, submitBookingAfya, adminBookingQueue, bookingResult, trackEvent.
- jadwal-afya.js (root) — badge status dokter + keterangan, pencatat statistik aktivitas web, dan alur booking: tercatat ke antrean dulu, lalu tetap membuka WhatsApp petugas (keputusan opsi B).
- index.html — memuat jadwal-afya.js sebelum </body> dan menambah field NIK, tanggal lahir, dan no. HP pada form booking (syarat verifikasi anti-dobel).

## Langkah manual yang masih diperlukan
1. Secrets GitHub (Settings > Secrets and variables > Actions): Secrets AFYA_BPP_USER, AFYA_BPP_PASS, BACKEND_KEY; Variable DRY_RUN = 1 (biarkan 1 sampai dinyatakan siap live).
2. Apps Script: tempel isi backend/Code-AfyaSync.gs ke proyek Code.gs, gabungkan potongan switch doPost/doGet di komentar kepala file, set Script Property WORKER_KEY sama persis dengan secret BACKEND_KEY, lalu deploy sebagai versi baru dari deployment yang sama (URL tidak berubah).
3. Matikan sinkron publik lama (doctor_sync di Settings database) — lakukan SETELAH worker terbukti jalan, karena sinkron publik itu menimpa sheet Doctors tiap jam dan akan mengalahkan hasil AFYA.

## Aturan kanal booking & tampilan (Padma vs Mobile JKN vs Tidak Ditampilkan)

Perintah user 6 Des 2026 (aturan FINAL), ditegakkan di web, backend, dan worker. Tiga kelompok jadwal:

- **PADMA** — booking website **hanya** untuk jadwal **Padma** (klinik berlabel "Padma") dan **hanya dokter spesialis**, payer Non BPJS. **Dokter Gigi Umum termasuk boleh booking** selama kliniknya Padma. Baris payer BPJS tidak pernah bisa dibooking di website.
- **MOBILE_JKN** — jadwal **Kamala / tanpa label Padma / BPJS** tetap tampil sebagai informasi jadwal dengan kanal `MOBILE_JKN` — tombol booking diganti arahan "Booking jadwal ini melalui aplikasi Mobile JKN", dan tidak ada appointment yang dibuat.
- **TIDAK DITAMPILKAN** — **Dokter Umum & Fisioterapis**: jadwalnya tidak muncul di website sama sekali (semua klinik & payer). Hanya filter tampilan di transformasi worker — data AFYA tidak diubah. Status jadwal mereka juga tidak dihasilkan; booking untuk mereka dicatat `TIDAK_TERSEDIA`.
- Konstanta pengatur: `BUKAN_SPESIALIS` + `SEMBUNYIKAN_SPESIALISASI` (worker) beserta cerminnya di backend (`AFYA_BUKAN_SPESIALIS_`, `AFYA_SEMBUNYIKAN_SPESIALISASI_`) dan web (`BUKAN_SPESIALIS_WEB`, `SEMBUNYIKAN_SPESIALISASI_WEB`) — user bisa menyesuaikan daftarnya di ketiga tempat. Catatan: `dokter gigi umum` SENGAJA tidak ada di daftar bukan-spesialis.
- Backend tetap mencatat booking yang ditolak: `TIDAK_TERSEDIA` + event statistik `booking_ditolak_tidak_tersedia` (tersembunyi) dan `ARAHKAN_MOBILE_JKN` + event statistik `booking_diarahkan_mobile_jkn` (Mobile JKN), agar keduanya ikut terukur.

## Pengujian
- Sintaks worker, skrip web & backend: lolos node --check / kompilasi vm.
- Parser diuji terhadap export AFYA asli 5 Des 2026: Regular 815 baris, Specific Daily 0 baris (aman), Holiday 28 baris tanggal teks ter-parse dan status Tidak Praktek terbentuk (25 status untuk 5 Des 2026).
- Aturan FINAL (uji 6 Des 2026, 33 pemeriksaan lolos semua): Regular 815 baris → **797 baris web** (PADMA 408, MOBILE_JKN 389), **61 baris reguler disembunyikan** (Dokter Umum & Fisioterapis — tidak ada satu pun di keluaran, statusnya pun tidak dibuat). Dokter Gigi (Umum) di klinik Padma terverifikasi `bookingEligible=true`; booking tersembunyi → `TIDAK_TERSEDIA`; booking Kamala → `ARAHKAN_MOBILE_JKN` (regresi aman).
- Workflow YAML tervalidasi; index.html branch terverifikasi memuat script tepat 1x dan struktur HTML utuh.
- Kebersihan repo: `files.zip` dihapus dari branch ini (arsip duplikat; salinan tetap ada di Drive & di main sampai merge) dan `.gitignore` ditambahkan untuk artefak run worker.
