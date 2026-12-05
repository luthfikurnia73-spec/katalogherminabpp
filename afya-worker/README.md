# Paket Sinkronisasi AFYA ⇄ Katalog RS Hermina Balikpapan

Paket ini menghubungkan **SIMRS AFYA** (sumber kebenaran jadwal dokter) dengan
**web katalog** (yang dilihat pasien), tanpa AI di dalam operasional hariannya:

```
AFYA ──(worker terjadwal: Export XLSX)──► Backend Apps Script (sheet JadwalAFYA/StatusJadwal)
                                              ▲   │
Web katalog ──(booking pasien)──► AntreanBooking   └──► web membaca jadwal + badge status
                                              │
                                   Worker mode booking: cari pasien di AFYA
                                   (NIK → verifikasi) → buat Appointment →
                                   Booking Code tercatat + semua aktivitas
                                   masuk sheet Statistik per cabang.
```

Isi paket:

| File | Fungsi |
|---|---|
| `worker/afya-sync-worker.js` | Worker Node.js terjadwal: sinkron jadwal (mode `jadwal`) & proses antrean booking (mode `booking`). |
| `worker/package.json` | Dependensi worker (`playwright`, `xlsx`). |
| `worker/branches.example.json` | Contoh konfigurasi multi-cabang. Salin menjadi `branches.json`. |
| `backend/Code-AfyaSync.gs` | Modul tambahan Apps Script untuk ditempel ke proyek `Code.gs` katalog. |
| `web/jadwal-afya.js` | Skrip tempel untuk `index.html`: badge status dokter, booking tercatat + tetap ke WhatsApp, statistik aktivitas web. |

---

## Langkah 1 — Backend (Apps Script)

1. Buka proyek Apps Script katalog Anda, buka file `Code.gs`.
2. Tambahkan 5 entri sheet ke konstanta `SCHEMA` (persis seperti di komentar
   kepala `backend/Code-AfyaSync.gs`): `JadwalAFYA`, `StatusJadwal`,
   `AntreanBooking`, `Verifikasi`, `Statistik`.
3. Tempel **seluruh isi** `backend/Code-AfyaSync.gs` di bagian bawah `Code.gs`.
4. Tambahkan case-case baru ke `switch` di `doPost` dan `doGet`
   (potongan kodenya ada di komentar kepala file tersebut):
   - doPost: `syncJadwalAfya`, `submitBookingAfya`, `adminBookingQueue`, `bookingResult`, `trackEvent`, `submitVerifikasi`, `adminVerifikasiQueue`, `verifikasiResult`, `konfirmasiVerifikasi`
   - doGet: `getJadwalAfya`, `getVerifikasiStatus`
5. **Project Settings → Script Properties** → tambah properti:
   `WORKER_KEY` = kunci rahasia bebas Anda (contoh: rangkaian acak 24+ karakter).
   Kunci ini yang membedakan worker resmi dari publik: endpoint worker
   (`syncJadwalAfya`, `adminBookingQueue`, `bookingResult`) menolak tanpa kunci ini.
6. **Deploy → Manage deployments → Edit → Version: New version → Deploy.**
   (Wajib versi baru; tanpa itu action baru tidak dikenal.)
7. Uji: buka di browser
   `<API_URL>?action=getJadwalAfya&branch=BPP`
   → harus membalas `{"success":true,"data":{"branch":"BPP","doctors":[],"statuses":[]}}`
   (kosong itu normal sebelum worker jalan pertama kali). Sheet `JadwalAFYA`,
   `StatusJadwal`, `AntreanBooking`, `Statistik` otomatis terbuat di Spreadsheet.

## Langkah 2 — Worker (server/PC yang menyala terjadwal)

Prasyarat: Node.js ≥ 18 dan koneksi internet ke AFYA + Google.

```bash
cd worker
npm install
npx playwright install chromium
cp branches.example.json branches.json   # lalu sesuaikan backendUrl (API_URL Apps Script Anda)
```

Set environment variable (JANGAN tulis password di file mana pun):

```bash
# Linux/macOS (contoh untuk cabang BPP)
export AFYA_BPP_USER="025260103"
export AFYA_BPP_PASS="********"
export BACKEND_KEY="<samakan dengan WORKER_KEY di Script Properties>"
```

Di Windows gunakan *Environment Variables* / `setx`, atau jalankan lewat
Task Scheduler dengan env yang di-set pada task-nya.

Uji mode jadwal (BACA saja dari AFYA, aman):

```bash
node afya-sync-worker.js --mode=jadwal
```

Periksa hasilnya:

- Console menampilkan jumlah baris Regular/Specific/Holiday dan ringkasan.
- **Format export AFYA asli (terverifikasi 5 Des 2026 dari file XLSX sungguhan):**
  - *Regular*: sheet "Sheet", 18 kolom (termasuk header `Schedule Updated By ` dengan spasi di akhir); ada `Is Active` & `Modified Date`.
  - *Specific Daily*: 13 kolom — `Doctor Name | Specialties | Clinic | Day | Date | Time | Duration per Slot | Max. Slot For All | Not BPJS | Max. Slot For BPJS | Prior Agreement | Created By | Created Date`. Kolom tanggal bernama persis `Date`. **Tidak ada** `Is Active`, `Modified Date`, maupun `Spesialisasi Key` di tab ini. Tab ini bisa kosong (0 baris / file header-only) dan itu normal.
  - *Holiday*: 9 kolom — `Doctor Name | Specialties | Clinic | Day | Schedule | Date | Not BPJS | Created By | Created Date`. Kolom `Date` berisi **teks bahasa Inggris** seperti `05 December 2026` (bukan datetime Excel) — parser sudah menanganinya secara eksplisit. Kolom `Schedule` boleh kosong; baris tetap diproses.
  - Parser tanggal tetap defensif sebagai fallback (`pickRowDate()`): bila nama kolom tanggal suatu saat berubah, worker tetap mencoba membacanya, rentang libur (From–To) tetap digabung, dan baris yang tanggalnya tidak terbaca dicatat sebagai peringatan di log, bukan diam-diam terlewat. Parser sudah diuji terhadap ketiga file export asli: Regular 815 baris terbaca, Specific Daily 0 baris tanpa error, Holiday 28 baris dengan tanggal ter-parse menjadi 2026-12-05.
- **PENTING — filter tanggal export:** export AFYA mengikuti filter tanggal yang sedang terpasang di layar. Contoh nyata: file Holiday dari pengecekan 5 Des 2026 hanya berisi 1 tanggal (28 baris untuk 5 Des 2026) karena filter layar diset 05/12/2026–05/12/2026. Worker karena itu otomatis mengisi filter tanggal dengan rentang lebar (**hari ini s/d +60 hari**) sebelum Export untuk tab Specific Daily & Holiday. Bila di log muncul peringatan "Filter tanggal ... TIDAK DITEMUKAN", hasil export mengikuti filter layar apa adanya — periksa log setiap habis AFYA berubah versi, karena libur/jadwal khusus mendatang bisa tidak ikut tertangkap.
- Sheet **JadwalAFYA** terisi baris dokter (kolom `payer` berisi `Non BPJS`
  dan/atau `BPJS`), sheet **StatusJadwal** terisi status 14 hari ke depan
  (`TIDAK_PRAKTEK` / `BERUBAH_SEMENTARA` beserta kolom `keterangan`,
  `berlakuMulai`, `berlakuSampai`).
- File lokal `worker/data/BPP/latest.json` tersimpan sebagai snapshot
  pembanding untuk mendeteksi perubahan permanen run berikutnya.

Bila sudah benar, jadikan terjadwal **tiap 15 menit**:

```cron
# contoh crontab Linux — sesuaikan path
*/15 * * * * cd /path/ke/worker && AFYA_BPP_USER=... AFYA_BPP_PASS=... BACKEND_KEY=... /usr/bin/node afya-sync-worker.js --mode=jadwal >> data/worker-jadwal.log 2>&1
```

(Windows: Task Scheduler → Trigger "Daily, repeat every 15 minutes" →
Action menjalankan `node afya-sync-worker.js --mode=jadwal` dengan folder
worker sebagai *Start in*. Simpan kredensial sebagai Environment Variable
mesin, bukan di file task.)

Mode booking — **WAJIB bertahap**:

```bash
# Tahap A (seminggu pertama): simulasi. Worker mengambil antrean & mencatat
# langkahnya di log, TIDAK mengklik simpan apa pun di AFYA.
DRY_RUN=1 node afya-sync-worker.js --mode=booking

# Tahap B (setelah hasil simulasi diperiksa & Anda setuju): LIVE.
DRY_RUN=0 node afya-sync-worker.js --mode=booking
```

Jadwalkan mode booking lebih rapat dari mode jadwal bila antrean ramai
(mis. tiap 5 menit), tetap dengan `DRY_RUN` sesuai tahap Anda.
Pengaman bawaan mode booking:

- **Versi AFYA berubah** dari run terakhir → mode booking **ditahan**
  otomatis (hanya mode jadwal yang jalan) + event `afya_version_changed`
  tercatat. Periksa selector worker, uji lagi dengan `DRY_RUN=1`, lalu
  perbarui nilai `afyaVersion` di `worker/data/<KODE>/state.json`.
- **Login gagal** → worker berhenti total (maksimal 1 percobaan), event
  `afya_login_failed` tercatat. Tidak ada retry berulang → akun tidak terkunci.
- **Pasien tidak ditemukan / ambigu** → booking `DITAHAN`/`TIDAK_DITEMUKAN`,
  **tidak pernah** dibuatkan pasien baru (anti rekam medis ganda).
- **Anti-dobel** → sebelum membuat appointment, worker memeriksa
  Appointment List; hasil akhir selalu dilaporkan balik (`bookingResult`)
  sehingga sheet Statistik mencatat `booking_terbooking`, dsb.

## Aturan kanal booking & tampilan (Padma vs Mobile JKN vs Tidak Ditampilkan)

Perintah user 6 Des 2026 — **aturan FINAL** yang ditegakkan di tiga lapis
(web, backend, worker). Ada **tiga kelompok** jadwal:

- **PADMA — booking di website HANYA untuk jadwal PADMA** — klinik yang
  namanya mengandung kata "Padma" (kolom `Clinic` AFYA, mis. *Klinik
  Jantung dan Pembuluh Darah Padma*) — **dan HANYA untuk dokter
  spesialis**, dengan payer Non BPJS. **Dokter Gigi Umum termasuk boleh
  booking** (perintah user 6 Des 2026), selama kliniknya Padma.
  **Appointment hanya dibuat untuk kelompok ini.**
- **MOBILE_JKN — tampil sebagai informasi, booking diarahkan.** Semua
  jadwal lain yang tampil — **Kamala, spesialis tanpa label Padma,
  semua baris BPJS** — kanalnya `MOBILE_JKN`: kartu dokter berpenanda
  "Booking via Mobile JKN", tombol booking diganti arahan *"Booking
  jadwal ini melalui aplikasi Mobile JKN"*, dan tidak ada appointment
  yang dibuat.
- **TIDAK DITAMPILKAN — Dokter Umum & Fisioterapis.** Jadwal mereka
  **tidak muncul di website sama sekali** (bukan diarahkan ke Mobile
  JKN — hilang dari keluaran web), untuk semua klinik & payer. Ini
  hanya filter tampilan di transformasi worker; **data AFYA tidak
  diubah**. Status jadwal mereka (Tidak Praktek dll) juga tidak
  dihasilkan, dan booking untuk mereka ditolak sebagai
  `TIDAK_TERSEDIA`.
- Konstanta yang mengatur (user bisa menyesuaikan — ubah di ketiga file
  agar gerbangnya tetap sama):
  - `BUKAN_SPESIALIS` (worker) / `AFYA_BUKAN_SPESIALIS_` (backend) /
    `BUKAN_SPESIALIS_WEB` (web): `dokter umum`, `umum`, `kedokteran
    umum`, `general practitioner`. Klinik yang namanya mengandung
    `IGD`, `MCU`, atau `Klinik Umum` juga dianggap bukan spesialis.
    *Catatan: `dokter gigi umum` SENGAJA tidak ada di daftar ini.*
  - `SEMBUNYIKAN_SPESIALISASI` (worker) / `AFYA_SEMBUNYIKAN_SPESIALISASI_`
    (backend) / `SEMBUNYIKAN_SPESIALISASI_WEB` (web): `dokter umum`,
    `umum`, `kedokteran umum`, `general practitioner`, `fisioterapis`,
    `fisioterapi`, `physiotherapist`, `physiotherapy`.
- Penegakan berlapis:
  1. **Worker (mode jadwal)** melewati baris tersembunyi di
     transformasi (jumlahnya dilaporkan sebagai `meta.hiddenCount` +
     log), menandai setiap baris yang tampil dengan `kanal`
     (`PADMA`/`MOBILE_JKN`) + `bookingEligible`, dan tidak menghasilkan
     status untuk dokter tersembunyi. Baris payer `BPJS` tidak pernah
     eligible — booking website adalah jalur Padma Non BPJS.
  2. **Web** menyaring ulang baris tersembunyi di `muatJadwalAfya`
     (pengaman ganda), mengganti/menonaktifkan tombol booking untuk
     kanal `MOBILE_JKN`, dan `kirimBookingAfya()` menolak meneruskan
     booking non-Padma maupun booking tersembunyi ke backend/WhatsApp.
  3. **Backend** (`submitBookingAfya`) menolak booking tersembunyi
     (dicatat berstatus `TIDAK_TERSEDIA` + event Statistik
     `booking_ditolak_tidak_tersedia`, balasan
     `{success:false, tidakTersedia:true}`) dan booking non-Padma /
     non-spesialis (dicatat berstatus `ARAHKAN_MOBILE_JKN` + event
     Statistik `booking_diarahkan_mobile_jkn`, balasan
     `{success:false, diarahkan:"MOBILE_JKN"}`).
  4. **Worker (mode booking)** memeriksa ulang sebelum mencari pasien:
     tersembunyi → hasil `TIDAK_TERSEDIA`; tidak eligible → hasil
     `ARAHKAN_MOBILE_JKN`. Keduanya: pasien tidak dicari, appointment
     tidak dibuat.

## Verifikasi data oleh pasien (Cek Data Saya)

Perintah user 6 Des 2026: pasien bisa mencari datanya sendiri **sebelum**
appointment — dengan No. Rekam Medis (MRN), NIK, Nama, Tanggal Lahir,
No. HP, atau **kombinasinya** — dan pasien **wajib mengonfirmasi** bahwa
itu benar datanya sebelum booking dieksekusi ke AFYA.

Alurnya:

1. **Form "Cek Data Saya"** di website (modul `AFYA_VERIF` di
   `web/jadwal-afya.js` — pasang wadah `<div id="afya-verif"></div>` di
   dekat form booking lalu panggil `AFYA_VERIF.renderForm('afya-verif')`).
   Aturan kombinasi kunci (sama di web, backend, dan worker):
   - minimal **dua** kunci yang valid — satu kunci saja **ditolak**
     (terlalu lemah & rawan menebak data orang lain);
   - NIK / No. RM wajib disertai ≥ 1 pendamping (nama / tanggal lahir /
     no. HP);
   - tanpa NIK / No. RM wajib **Nama + Tanggal Lahir + No. HP** bertiga.
2. Web mengirim `submitVerifikasi` → backend mencatat ke sheet
   **Verifikasi** berstatus `PENDING` dan membalas `verifikasiId`.
3. Worker **mode verifikasi** (`--mode=verifikasi`, atau ikut mode
   `--mode=semua` sebelum booking) mengambil antrean `PENDING`
   (`adminVerifikasiQueue`), mencari di Registration AFYA dengan kategori
   terkuat (NIK → No. RM → No. HP → Tanggal Lahir → Nama), lalu menilai
   kecocokan **semua** kunci: tepat 1 cocok → `DITEMUKAN`; 0 →
   `TIDAK_DITEMUKAN`; >1 atau pendamping tidak cocok → `TIDAK_COCOK`.
   Hasil dilaporkan lewat `verifikasiResult` **hanya dalam bentuk
   ter-mask**: nama ter-mask (kata pertama utuh + sisanya bintang),
   No. RM ter-mask (3 karakter terakhir), tanggal lahir hanya tahunnya.
   **NIK dan No. HP utuh tidak pernah dikirim ke web** — backend bahkan
   menolak `hasilMasked` yang terdeteksi memuat NIK/HP utuh.
4. Web me-polling `getVerifikasiStatus` tiap 5 detik (maks 2 menit)
   sambil menampilkan jujur *"sedang dicari di data RS…"* — karena worker
   berjalan periodik, hasil **tidak instan**; bila waktu habis, pasien
   ditawari lanjut lewat WhatsApp petugas.
5. Pasien menekan **"Ya, ini data saya"** / **"Bukan data saya"** →
   `konfirmasiVerifikasi` mencatat status `KONFIRMASI` /
   `DITOLAK_PASIEN`. Konfirmasi "Ya" juga **mengaktifkan kembali**
   booking terkait yang sedang `DITAHAN_VERIFIKASI` menjadi `BARU`.
6. **Gerbang booking**: `submitBookingAfya` menerima `verifikasiId`
   (tersimpan di kolom `verifikasiId` sheet AntreanBooking;
   `adminBookingQueue` menyertakan `statusVerifikasi` + NIK/No. RM
   verifikasi). Worker mode booking **hanya** mengeksekusi booking yang
   verifikasinya `KONFIRMASI` dengan NIK/No. RM yang sama — selain itu
   booking ditahan sebagai `DITAHAN_VERIFIKASI` (bukan error; menunggu
   pasien). Di website, urutan alurnya: isi form → cek data → tampilkan
   ter-mask → pasien konfirmasi → tombol WhatsApp + submit booking aktif.
7. Semua tahap tercatat di sheet **Statistik**: `verifikasi_submit`,
   `verifikasi_ditemukan`, `verifikasi_konfirmasi`, `verifikasi_ditolak`,
   `booking_ditahan_verifikasi`.

Jadwalkan mode verifikasi bersama mode booking (atau pakai
`--mode=semua` untuk jadwal → verifikasi → booking dalam satu run).
Mode verifikasi murni membaca AFYA, jadi tetap jalan walau versi AFYA
berubah (yang ditahan penjaga versi hanya mode booking).

## Langkah 3 — Web (index.html katalog)

1. Unggah `web/jadwal-afya.js` ke hosting yang sama dengan `index.html`,
   lalu tambahkan sebelum `</body>` (setelah skrip utama katalog):
   ```html
   <script src="jadwal-afya.js"></script>
   ```
2. Tambahkan 3 field ke form booking (potongan HTML lengkap ada di komentar
   kepala `jadwal-afya.js`): **NIK (16 digit)**, **Tanggal lahir**,
   **No. HP pasien**. Tanpa NIK, verifikasi pasien di AFYA tidak bisa jalan.
3. Pada handler tombol **"Lanjut ke WhatsApp"**, panggil
   `kirimBookingAfya({...})` (contoh lengkap di file tersebut): booking
   tercatat ke antrean backend **dulu**, lalu WhatsApp petugas tetap dibuka
   seperti alur lama — pasien tidak merasakan perubahan, RS mendapatkan
   salinan booking yang bisa diproses ke AFYA.
   **Syarat baru (verifikasi pasien):** `kirimBookingAfya()` menolak
   meneruskan booking yang belum punya verifikasi terkonfirmasi
   (`perluVerifikasi: true`). Pasang form **"Cek Data Saya"** sebelum
   form booking: taruh `<div id="afya-verif"></div>` lalu panggil
   `AFYA_VERIF.renderForm('afya-verif')` — lihat bagian
   *Verifikasi data oleh pasien* di atas.
4. Tampilkan status dokter:
   - Badge di kartu dokter: sisipkan hasil `renderStatusBadge_(doctor)`
     (hijau *Praktek*, kuning *Berubah Sementara s/d …*, merah
     *Tidak Praktek s/d …*).
   - Di dialog profil dokter, tambahkan elemen `<div id="afya-status-detail"></div>`
     dan panggil `tampilkanStatusDokter(namaDokter)` saat dialog dibuka —
     keterangan lengkapnya (termasuk "kembali praktek …" / "kembali ke
     jadwal normal mulai …") tampil di sana.
5. Statistik aktivitas: event `page_view` tercatat otomatis. Untuk aktivitas
   lain, tambahkan atribut `data-track` pada elemen yang ingin diukur
   (contoh di komentar file): `doctor_click`, `search`, `booking_click_wa`,
   `telemedicine_click`, `ambulance_click`, `paket_click`, dst. Semua masuk
   sheet **Statistik** dengan kolom `branch` — itulah bahan dashboard kinerja
   katalog Anda (gabungkan dengan sheet `Visits`/`Leads` yang sudah ada).
6. Unggah ulang `index.html` (Netlify) seperti biasa.

## Langkah 4 — Menambah cabang RS lain

1. Tambah satu objek di `worker/branches.json`:
   ```json
   { "code": "XXX", "name": "RS Hermina <Kota>",
     "afyaBase": "https://afya-xxx.herminahospitals.com",
     "afyaUserEnv": "AFYA_XXX_USER", "afyaPassEnv": "AFYA_XXX_PASS",
     "backendUrl": "<API_URL katalog cabang / atau yang sama>",
     "backendKeyEnv": "BACKEND_KEY" }
   ```
2. Set env user + password AFYA cabang itu di server worker
   (`AFYA_XXX_USER`, `AFYA_XXX_PASS`). `WORKER_KEY`/`BACKEND_KEY` boleh sama
   untuk semua cabang.
3. Di web cabang tersebut, set `AFYA_CFG.branch = 'XXX'`
   (di `web/jadwal-afya.js`).
4. Selesai — jadwal, antrean booking, dan statistik otomatis terpisah per
   kolom `branch`; dashboard tinggal memfilter/menggabungkan per cabang.

## Langkah 5 — Keamanan & catatan penting

- **JANGAN PERNAH** mengunggah file rahasia ke hosting publik (Netlify dsb.):
  file kunci privat VAPID (`RAHASIA-vapid-private.txt`), file `.env`,
  dan kredensial apa pun. `branches.json` hanya berisi *nama* env — aman —
  tetapi tetap simpan hanya di server worker.
- Password AFYA **hanya** hidup sebagai environment variable di server
  worker. Tidak ada password di kode, di `branches.json`, di Spreadsheet,
  atau di log (worker tidak pernah mencatat kredensial).
- Ganti password AFYA? Cukup perbarui env-nya di server worker — tidak ada
  perubahan kode. (Header AFYA menampilkan hitungan kedaluwarsa akun, jadi
  rotasi password memang akan rutin terjadi.)
- AFYA update versi? Worker menahan penulisan (booking) secara otomatis
  sampai Anda memeriksa — lihat pengaman di Langkah 2.
- **Prinsip booking**: sistem ini hanya membookingkan pasien yang **sudah
  terdaftar** di AFYA (terverifikasi NIK/No. RM). Pasien yang tidak ditemukan
  **tidak** dibuatkan data baru — mereka diarahkan ke petugas untuk
  registrasi pertama. Inilah pagar anti rekam medis ganda.
- Uji berkala: sebulan sekali jalankan `DRY_RUN=1 --mode=booking` dan
  periksa log, untuk memastikan selector AFYA masih cocok sebelum antrean
  menumpuk.
