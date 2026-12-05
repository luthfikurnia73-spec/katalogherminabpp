#!/usr/bin/env node
/*
 * ============================================================================
 *  afya-sync-worker.js — Worker Sinkronisasi AFYA <-> Katalog RS Hermina
 * ============================================================================
 *  Program BERKODE TETAP (bukan AI). Dijalankan terjadwal oleh cron /
 *  Task Scheduler. Token AI tidak terpakai sama sekali oleh worker ini.
 *
 *  Mode:
 *    node afya-sync-worker.js --mode=jadwal     (BACA saja dari AFYA)
 *    node afya-sync-worker.js --mode=verifikasi (cari data pasien yang
 *         diminta pasien sendiri lewat form "Cek Data Saya" di website;
 *         BACA saja — hasilnya dikembalikan ke backend dalam bentuk
 *         TERMASK, pasien wajib mengonfirmasi sebelum booking dieksekusi)
 *    node afya-sync-worker.js --mode=booking    (proses antrean booking)
 *    node afya-sync-worker.js --mode=semua      (jadwal -> verifikasi ->
 *         booking; verifikasi SELALU sebelum booking)
 *    node afya-sync-worker.js --mode=jadwal --branch=BPP   (satu cabang)
 *
 *  Environment variable:
 *    AFYA_<KODE>_USER / AFYA_<KODE>_PASS  -> kredensial AFYA per cabang
 *      (nama env persisnya diambil dari branches.json: afyaUserEnv/afyaPassEnv)
 *    BACKEND_KEY (atau nama env di branches.json: backendKeyEnv)
 *      -> harus sama dengan Script Property WORKER_KEY di Apps Script.
 *    DRY_RUN=1 (DEFAULT) -> mode booking hanya simulasi, TIDAK klik simpan.
 *    DRY_RUN=0            -> mode booking benar-benar menulis ke AFYA.
 *    DELAY_MS=3000        -> jeda antar booking (ms).
 *    MAX_PER_RUN=20       -> batas booking diproses per run.
 *    HEADLESS=0           -> tampilkan browser (berguna saat debugging awal).
 *    BRANCHES_FILE=path   -> lokasi branches.json (default: ./branches.json)
 *
 *  ATURAN KEAMANAN WORKER:
 *  - Kredensial TIDAK PERNAH ditulis hardcoded dan TIDAK PERNAH di-log.
 *  - Versi AFYA dibaca tiap login. Bila versi berubah dari state terakhir,
 *    mode booking (TULIS) DITAHAN — hanya mode jadwal (BACA) yang jalan —
 *    sampai manusia memeriksa & memperbarui state (lihat README).
 *  - Login gagal -> berhenti total (maksimal 1x percobaan), tidak retry
 *    berulang agar akun AFYA tidak terkunci.
 *  - Worker TIDAK PERNAH membuat pasien baru di AFYA. Booking yang pasiennya
 *    tidak ditemukan / ambigu -> status DITAHAN / TIDAK_DITEMUKAN, naik ke
 *    petugas. Ini gerbang anti rekam medis ganda.
 *  - ATURAN KANAL FINAL (6 Des 2026): booking website HANYA jadwal Padma
 *    + dokter spesialis (termasuk Dokter Gigi Umum). Jadwal lain yang
 *    tampil -> status ARAHKAN_MOBILE_JKN tanpa pencarian pasien & tanpa
 *    appointment. Jadwal Dokter Umum & Fisioterapis TIDAK DITAMPILKAN
 *    sama sekali di website; bookingnya -> status TIDAK_TERSEDIA
 *    (lihat konstanta BUKAN_SPESIALIS & SEMBUNYIKAN_SPESIALISASI).
 * ============================================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const XLSX = require('xlsx');

/* ------------------------------------------------------------------ */
/*  Konfigurasi & utilitas umum                                        */
/* ------------------------------------------------------------------ */

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const DRY_RUN = String(process.env.DRY_RUN || '1') !== '0';
const DELAY_MS = parseInt(process.env.DELAY_MS || '3000', 10);
const MAX_PER_RUN = parseInt(process.env.MAX_PER_RUN || '20', 10);
const HEADLESS = String(process.env.HEADLESS || '1') !== '0';

const DAY_EN_TO_ID = {
  Monday: 'Senin', Tuesday: 'Selasa', Wednesday: 'Rabu', Thursday: 'Kamis',
  Friday: 'Jumat', Saturday: 'Sabtu', Sunday: 'Minggu',
};
// Indeks hari JS (getDay): 0=Minggu .. 6=Sabtu. AFYA memakai nama Inggris.
const DAY_EN_BY_JSDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const NAMA_HARI_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const NAMA_BULAN_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli',
  'Agustus', 'September', 'Oktober', 'November', 'Desember'];
// Nama bulan Inggris -> nomor bulan '01'..'12'. Dibutuhkan karena kolom
// "Date" pada export Holiday AFYA berisi TEKS Inggris, mis. "05 December 2026"
// (terverifikasi dari file export asli 5 Des 2026).
const BULAN_EN_TO_NUM = {
  january: '01', february: '02', march: '03', april: '04', may: '05', june: '06',
  july: '07', august: '08', september: '09', october: '10', november: '11', december: '12',
  jan: '01', feb: '02', mar: '03', apr: '04', jun: '06', jul: '07', aug: '08',
  sep: '09', sept: '09', oct: '10', nov: '11', dec: '12',
};

/* ------------------------------------------------------------------ */
/*  ATURAN KANAL & TAMPILAN — perintah user 6 Des 2026 (ATURAN FINAL): */
/*  Ada TIGA kelompok jadwal:                                          */
/*  1) PADMA — booking di website: klinik berlabel "Padma" (mis.       */
/*     "Klinik Jantung dan Pembuluh Darah Padma") + dokter spesialis   */
/*     + payer Non BPJS. Dokter Gigi Umum TERMASUK yang boleh booking  */
/*     (perintah user 6 Des 2026), selama kliniknya Padma.             */
/*  2) MOBILE_JKN — tetap DITAMPILKAN sebagai informasi jadwal, tapi  */
/*     tidak bisa dibooking di website: Kamala, spesialis tanpa label  */
/*     Padma, semua baris BPJS, dll. Pasien diarahkan ke Mobile JKN.   */
/*  3) TIDAK DITAMPILKAN — Dokter Umum & Fisioterapis: jadwalnya       */
/*     hilang dari keluaran web sama sekali (lihat konstanta           */
/*     SEMBUNYIKAN_SPESIALISASI). Data AFYA TIDAK diubah; ini hanya    */
/*     filter tampilan di transformasi worker.                         */
/* ------------------------------------------------------------------ */
// Daftar spesialisasi yang dianggap BUKAN dokter spesialis (huruf kecil;
// dicocokkan PERSIS dengan kolom Specialties AFYA setelah dinormalisasi
// huruf kecil + trim). CATATAN: "dokter gigi umum" SENGAJA tidak ada di
// sini — Dokter Gigi Umum BOLEH booking di website (aturan Padma tetap
// berlaku). User bisa menyesuaikan daftar ini — cukup ubah baris-baris
// di konstanta ini (dan cerminnya di backend & web).
const BUKAN_SPESIALIS = [
  'dokter umum',
  'umum',
  'kedokteran umum',
  'general practitioner',
];
// Nama klinik yang mengandung salah satu kata ini juga dianggap BUKAN
// layanan dokter spesialis (instalasi gawat darurat, MCU, klinik umum).
const KLINIK_BUKAN_SPESIALIS = ['igd', 'mcu', 'klinik umum'];
// Daftar spesialisasi yang jadwalnya TIDAK DITAMPILKAN di website sama
// sekali (Dokter Umum & Fisioterapis), untuk SEMUA klinik & payer.
// Dicocokkan PERSIS dengan kolom Specialties AFYA setelah dinormalisasi
// huruf kecil + trim. Baris tersembunyi juga tidak menghasilkan status
// jadwal (TIDAK_PRAKTEK dll) dan bookingnya ditolak worker dengan
// status TIDAK_TERSEDIA. User bisa menyesuaikan daftar ini — ubah di
// sini dan cerminnya di backend & web.
const SEMBUNYIKAN_SPESIALISASI = [
  'dokter umum',
  'umum',
  'kedokteran umum',
  'general practitioner',
  'fisioterapis',
  'fisioterapi',
  'physiotherapist',
  'physiotherapy',
];

/** true bila spesialisasi ini disembunyikan dari website (Dokter Umum / Fisioterapis). */
function isTersembunyi(specialization) {
  return SEMBUNYIKAN_SPESIALISASI.includes(String(specialization || '').trim().toLowerCase());
}

function isKlinikPadma(clinic) {
  return /padma/i.test(String(clinic || ''));
}
function isSpesialis(specialization, clinic) {
  const spec = String(specialization || '').trim().toLowerCase();
  const klinik = String(clinic || '').toLowerCase();
  if (!spec) return false;
  if (BUKAN_SPESIALIS.includes(spec)) return false;
  if (KLINIK_BUKAN_SPESIALIS.some(k => klinik.includes(k))) return false;
  return true;
}
/**
 * Kanal satu baris jadwal web. PADMA (boleh booking di website) HANYA
 * bila: klinik berlabel Padma DAN dokter spesialis DAN payer "Non BPJS"
 * (jalur Padma adalah jalur Non BPJS). Selain itu MOBILE_JKN.
 */
function kanalBaris(clinic, specialization, payer) {
  const eligible = isKlinikPadma(clinic) && isSpesialis(specialization, clinic) &&
    String(payer || '').trim().toLowerCase() === 'non bpjs';
  return eligible
    ? { kanal: 'PADMA', bookingEligible: true }
    : { kanal: 'MOBILE_JKN', bookingEligible: false };
}
/** Kelayakan booking dari sisi klinik + spesialisasi saja (untuk antrean booking). */
function bookingEligibleFor(clinic, specialization) {
  return isKlinikPadma(clinic) && isSpesialis(specialization, clinic);
}

function log(branch, msg) {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  console.log(`[${ts}] [${branch || '-'}] ${msg}`);
}
function logWarn(branch, msg) { log(branch, '!!! PERINGATAN: ' + msg); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function loadBranches() {
  const file = process.env.BRANCHES_FILE || path.join(ROOT, 'branches.json');
  if (!fs.existsSync(file)) {
    throw new Error(`File konfigurasi cabang tidak ditemukan: ${file}. Salin branches.example.json menjadi branches.json lalu sesuaikan.`);
  }
  const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(arr) || !arr.length) throw new Error('branches.json kosong / bukan array.');
  return arr;
}

function envOf(branch, envName, label) {
  const v = process.env[envName];
  if (!v) throw new Error(`Env ${envName} (${label} cabang ${branch.code}) belum di-set.`);
  return v;
}

function branchDir(code) {
  const d = path.join(DATA_DIR, code);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function statePath(code) { return path.join(branchDir(code), 'state.json'); }
function loadState(code) {
  try { return JSON.parse(fs.readFileSync(statePath(code), 'utf8')); }
  catch (_) { return {}; }
}
function saveState(code, state) {
  fs.writeFileSync(statePath(code), JSON.stringify(state, null, 2));
}

/* ---------- format tanggal ---------- */
// Semua tanggal internal worker memakai string 'yyyy-mm-dd'.
function toYMD(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function addDays(ymd, n) {
  const d = new Date(ymd + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return toYMD(d);
}
function fmtTanggalID(ymd) {
  if (!ymd) return '-';
  const d = new Date(ymd + 'T00:00:00');
  return `${NAMA_HARI_ID[d.getDay()]}, ${d.getDate()} ${NAMA_BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
}
function fmtTanggalSingkat(ymd) {
  if (!ymd) return '-';
  const d = new Date(ymd + 'T00:00:00');
  return `${d.getDate()} ${NAMA_BULAN_ID[d.getMonth()]} ${d.getFullYear()}`;
}
/** Normalisasi nilai tanggal dari sel XLSX (Date / serial Excel / string) -> 'yyyy-mm-dd' atau ''. */
function normalizeDateCell(v) {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date && !isNaN(v)) return toYMD(v);
  if (typeof v === 'number' && v > 20000 && v < 80000) { // serial Excel
    const d = XLSX.SSF ? new Date(Math.round((v - 25569) * 86400 * 1000)) : null;
    if (d && !isNaN(d)) return toYMD(new Date(d.getTime() + d.getTimezoneOffset() * 60000));
    return '';
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);            // yyyy-mm-dd
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);          // dd/mm/yyyy atau mm/dd/yyyy (AFYA memakai dd/mm/yyyy)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})/);            // dd-mm-yyyy
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  // Teks tanggal dengan NAMA BULAN INGGRIS — format kolom "Date" pada export
  // Holiday AFYA (terverifikasi): "05 December 2026". Diparse eksplisit di
  // sini, JANGAN mengandalkan new Date() yang hasilnya bergantung locale mesin.
  m = s.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);      // "05 December 2026"
  if (m && BULAN_EN_TO_NUM[m[2].toLowerCase()]) {
    return `${m[3]}-${BULAN_EN_TO_NUM[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  }
  m = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);    // "December 05, 2026" / "December 5 2026"
  if (m && BULAN_EN_TO_NUM[m[1].toLowerCase()]) {
    return `${m[3]}-${BULAN_EN_TO_NUM[m[1].toLowerCase()]}-${m[2].padStart(2, '0')}`;
  }
  const d = new Date(s);
  return isNaN(d) ? '' : toYMD(d);
}
/* ---------- pembacaan tanggal defensif (koreksi verifikasi 5 Des 2026) ----------
 * FORMAT EXPORT ASLI — TERVERIFIKASI dari file XLSX AFYA 5 Des 2026:
 * - Regular: sheet "Sheet", 18 kolom (termasuk header 'Schedule Updated By '
 *   dengan spasi di akhir), ada "Is Active" & "Modified Date".
 * - Specific Daily: 13 kolom persis: Doctor Name | Specialties | Clinic |
 *   Day | Date | Time | Duration per Slot | Max. Slot For All | Not BPJS |
 *   Max. Slot For BPJS | Prior Agreement | Created By | Created Date.
 *   Kolom tanggal bernama persis "Date". TIDAK ada "Is Active", TIDAK ada
 *   "Modified Date", TIDAK ada "Spesialisasi Key" di tab ini — parser TIDAK
 *   BOLEH mensyaratkan kolom-kolom itu untuk tab Specific Daily. Tab ini
 *   bisa kosong (0 baris, file header-only) dan itu NORMAL, bukan error.
 * - Holiday: 9 kolom persis: Doctor Name | Specialties | Clinic | Day |
 *   Schedule | Date | Not BPJS | Created By | Created Date. Kolom "Date"
 *   berisi TEKS Inggris seperti "05 December 2026" (bukan datetime Excel),
 *   dan kolom "Schedule" BOLEH kosong (null) — abaikan tanpa error.
 * Meski formatnya kini terverifikasi, tanggal tetap dibaca lewat
 * pickRowDate() sebagai FALLBACK defensif: coba daftar nama kolom yang
 * mungkin dulu, lalu pindai semua sel baris itu dan pakai nilai pertama
 * yang bisa dinormalisasi menjadi tanggal. Bila export memakai rentang
 * (From–To), pickRowEndDate() membaca ujung rentang agar libur berurutan
 * tetap tergabung. Bila tidak ada tanggal yang bisa dibaca, baris dilewat
 * DENGAN log peringatan (bukan diam-diam) — supaya pasien tidak pernah
 * kehilangan info dokter libur/berubah hanya gara-gara nama kolom berubah. */
const DATE_HEADER_CANDIDATES = [
  'Date', 'Tanggal', 'Holiday Date', 'Specific Date', 'Schedule Date',
  'From Date', 'Start Date', 'Tanggal Mulai', 'Tanggal Libur',
];
const END_DATE_HEADER_CANDIDATES = [
  'To Date', 'End Date', 'Until Date', 'Tanggal Selesai', 'Tanggal Akhir',
];
function pickRowDate(row) {
  if (!row || typeof row !== 'object') return '';
  for (const h of DATE_HEADER_CANDIDATES) {
    const ymd = normalizeDateCell(row[h]);
    if (ymd) return ymd;
  }
  // Fallback: pindai semua sel; pakai nilai pertama yang berupa tanggal.
  // (Header lain seperti "Doctor Name" tidak akan lolos normalizeDateCell.)
  for (const key of Object.keys(row)) {
    if (/doctor|clinic|special|time|slot|active|day|status|note|keterangan/i.test(key)) continue;
    const ymd = normalizeDateCell(row[key]);
    if (ymd) return ymd;
  }
  return '';
}
function pickRowEndDate(row) {
  if (!row || typeof row !== 'object') return '';
  for (const h of END_DATE_HEADER_CANDIDATES) {
    const ymd = normalizeDateCell(row[h]);
    if (ymd) return ymd;
  }
  return '';
}
/** "16:30 - 17:30" (AFYA) -> "16.30-17.30" (format web katalog). */
function timeToWeb(t) {
  if (!t) return '';
  return String(t).split('-').map(x => x.trim().replace(':', '.')).join('-');
}
/** "16.30-17.30" / "16:30 - 17:30" -> "16:30" (jam mulai, untuk pencocokan slot). */
function timeStart(t) {
  if (!t) return '';
  const first = String(t).split('-')[0].trim().replace('.', ':');
  const m = first.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : first;
}
function toBool(v) {
  if (v === true) return true;
  const s = String(v).trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}
function toInt(v, def) {
  const n = parseInt(String(v === undefined || v === null ? '' : v).replace(/[^0-9-]/g, ''), 10);
  return isNaN(n) ? (def || 0) : n;
}
function normName(s) {
  // Samakan nama untuk pencocokan pasien: huruf kecil, buang gelar & tanda baca.
  return String(s || '').toLowerCase()
    .replace(/\b(dr|drg|prof|hj|h|s\.?\s?ked|sp\.?\s?[a-z]+)\b\.?/g, ' ')
    .replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}
function nameSimilar(a, b) {
  const na = normName(a), nb = normName(b);
  if (!na || !nb) return false;
  if (na === nb || na.includes(nb) || nb.includes(na)) return true;
  const ta = new Set(na.split(' ')), tb = new Set(nb.split(' '));
  let sama = 0; ta.forEach(t => { if (tb.has(t)) sama++; });
  return sama >= Math.min(ta.size, tb.size) && sama >= 2; // semua token nama pendek ada di nama panjang
}

/* ------------------------------------------------------------------ */
/*  VERIFIKASI DATA OLEH PASIEN SENDIRI (perintah user 6 Des 2026)     */
/*  Pasien mencari datanya SEBELUM appointment memakai No. RM (MRN),   */
/*  NIK, Nama, Tanggal Lahir, No. HP — atau KOMBINASI-nya. Pasien      */
/*  wajib MENGONFIRMASI data TERMASK yang ditemukan ("Ya, ini data     */
/*  saya") sebelum booking-nya boleh dieksekusi ke AFYA.               */
/* ------------------------------------------------------------------ */

/** Normalisasi nomor HP Indonesia -> format '62...' untuk perbandingan. */
function normHp(v) {
  let s = String(v || '').replace(/\D/g, '');
  if (!s) return '';
  if (s.startsWith('0')) s = '62' + s.slice(1);
  else if (s.startsWith('8')) s = '62' + s;
  return s;
}
/** Dua nomor HP dianggap sama bila salah satunya adalah akhiran yang lain (min. 9 digit). */
function hpSama(a, b) {
  const na = normHp(a), nb = normHp(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const pendek = na.length <= nb.length ? na : nb;
  const panjang = na.length <= nb.length ? nb : na;
  return pendek.length >= 9 && panjang.endsWith(pendek);
}

/**
 * Validasi kombinasi kunci pencarian pasien (CERMIN dari
 * afyaValidasiKunciVerifikasi_ di backend & AFYA_VERIF.validasiKunci()
 * di web — ubah di ketiga tempat bersamaan).
 * Aturan: minimal DUA kunci valid; bila ada NIK/No. RM wajib >= 1 kunci
 * pendamping (nama/tglLahir/noHp); tanpa NIK/No. RM wajib bertiga
 * (nama + tglLahir + noHp). Satu kunci saja selalu ditolak.
 * Mengembalikan {ok, kunci:{nik,noRm,nama,tglLahir,noHp}, error}.
 */
function validasiKunciVerifikasi(data) {
  const d = data || {};
  const nik = String(d.nik || '').replace(/\D/g, '');
  const noRm = String(d.noRm || d.noRM || d.medicalRecordNo || '').trim();
  const nama = String(d.nama || d.namaPasien || '').trim();
  const tgl = normalizeDateCell(d.tglLahir || '');
  const noHp = String(d.noHp || '').replace(/[\s-]/g, '');
  const kunci = {
    nik: /^\d{16}$/.test(nik) ? nik : '',
    noRm: noRm.length >= 3 ? noRm : '',
    nama: nama.replace(/[^a-zA-Z\s.'-]/g, '').trim().length >= 3 ? nama : '',
    tglLahir: tgl && tgl <= toYMD(new Date()) ? tgl : '',
    noHp: /^(\+?62|0)8\d{7,13}$/.test(noHp) ? noHp : '',
  };
  const jumlah = Object.values(kunci).filter(Boolean).length;
  const punyaUtama = !!(kunci.nik || kunci.noRm);
  const pendamping = ['nama', 'tglLahir', 'noHp'].filter(k => !!kunci[k]).length;
  if (jumlah < 2) return { ok: false, kunci, error: 'Minimal DUA kunci wajib terisi valid (satu kunci saja ditolak).' };
  if (punyaUtama && pendamping < 1) return { ok: false, kunci, error: 'NIK / No. RM wajib disertai kunci pendamping (nama / tanggal lahir / no. HP).' };
  if (!punyaUtama && !(kunci.nama && kunci.tglLahir && kunci.noHp)) {
    return { ok: false, kunci, error: 'Tanpa NIK / No. RM, wajib memakai Nama + Tanggal Lahir + No. HP sekaligus.' };
  }
  return { ok: true, kunci, error: '' };
}

/**
 * Pilih kategori pencarian Registration AFYA terkuat dari kunci yang ada.
 * Kategori persis AFYA: "NIK" | "Medical Record No." | "Phone Number" |
 * "Date Of Birth" | "Patient Name". Urutan kekuatan: NIK > No. RM >
 * No. HP > Tanggal Lahir > Nama.
 */
function pilihKategoriPencarian(kunci) {
  if (kunci.nik) return { kategori: 'NIK', nilai: kunci.nik };
  if (kunci.noRm) return { kategori: 'Medical Record No.', nilai: kunci.noRm };
  if (kunci.noHp) return { kategori: 'Phone Number', nilai: kunci.noHp };
  if (kunci.tglLahir) return { kategori: 'Date Of Birth', nilai: kunci.tglLahir };
  if (kunci.nama) return { kategori: 'Patient Name', nilai: kunci.nama };
  return { kategori: '', nilai: '' };
}

/** true bila satu baris kandidat cocok pada kunci tsb (kunci kosong = tidak diuji). */
function cocokSatuKunci(jenis, nilaiKunci, baris) {
  if (!nilaiKunci) return true;
  switch (jenis) {
    case 'nik': return String(baris.nik || '').replace(/\D/g, '') === nilaiKunci;
    case 'noRm': return String(baris.medicalRecordNo || '').trim().toUpperCase() === String(nilaiKunci).trim().toUpperCase();
    case 'nama': return nameSimilar(baris.patientName, nilaiKunci);
    case 'tglLahir': return !!baris.tglLahir && normalizeDateCell(baris.tglLahir) === nilaiKunci;
    case 'noHp': return hpSama(baris.noHp, nilaiKunci);
    default: return false;
  }
}

/**
 * Nilai hasil pencarian multi-kunci terhadap daftar kandidat dari grid
 * Registration. Kandidat = {medicalRecordNo, patientName, nik, tglLahir, noHp}
 * (kolom yang tidak terbaca dari grid boleh kosong — kunci tsb lalu hanya
 * diuji bila nilainya tersedia di baris).
 *  - tepat 1 baris cocok pada SEMUA kunci yang teruji -> DITEMUKAN
 *  - ada kandidat, tetapi kunci pendamping tidak ada yang lolos -> TIDAK_COCOK
 *  - tidak ada kandidat sama sekali -> TIDAK_DITEMUKAN
 *  - lebih dari 1 lolos -> TIDAK_COCOK (ambigu)
 * Kunci yang nilainya tidak tersedia di SEMUA baris kandidat (mis. grid
 * tidak menampilkan tanggal lahir) tidak bisa dipakai menyaring; kunci
 * utama (yang dipakai sebagai kategori pencarian) selalu dianggap teruji
 * karena grid AFYA sudah menyaringnya.
 */
function nilaiVerifikasi(kunci, kandidat, kategoriUtama) {
  const rows = Array.isArray(kandidat) ? kandidat : [];
  if (!rows.length) return { status: 'TIDAK_DITEMUKAN', pasien: null };
  const jenisUtama = { 'NIK': 'nik', 'Medical Record No.': 'noRm', 'Phone Number': 'noHp', 'Date Of Birth': 'tglLahir', 'Patient Name': 'nama' }[kategoriUtama] || '';
  const lolos = rows.filter(baris => {
    for (const jenis of ['nik', 'noRm', 'nama', 'tglLahir', 'noHp']) {
      if (!kunci[jenis]) continue;
      const tersedia = jenis === jenisUtama || (baris[jenis === 'noRm' ? 'medicalRecordNo' : jenis] !== undefined && String(baris[jenis === 'noRm' ? 'medicalRecordNo' : jenis] || '') !== '');
      if (!tersedia) continue;
      if (!cocokSatuKunci(jenis, kunci[jenis], baris)) return false;
    }
    return true;
  });
  if (lolos.length === 1) return { status: 'DITEMUKAN', pasien: lolos[0] };
  if (lolos.length > 1) return { status: 'TIDAK_COCOK', pasien: null };
  return { status: 'TIDAK_COCOK', pasien: null };
}

/* ---------- Masking data pasien (untuk ditampilkan kembali ke pasien) ----------
 * ATURAN KERAS: NIK dan No. HP TIDAK PERNAH masuk hasil masked dalam
 * bentuk apa pun. Nama: kata pertama utuh + sisa nama ter-mask.
 * No. RM: hanya 3 karakter terakhir. Tanggal lahir: hanya tahunnya. */
function maskNama(nama) {
  const s = String(nama || '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  const sp = s.indexOf(' ');
  if (sp < 0) return s.slice(0, 2) + '***';
  const sisa = s.slice(sp + 1);
  return s.slice(0, sp) + ' ' + sisa.charAt(0) + '*'.repeat(Math.max(3, sisa.length - 1));
}
function maskNoRm(noRm) {
  const s = String(noRm || '').trim();
  if (!s) return '';
  if (s.length <= 3) return '***';
  return '******' + s.slice(-3);
}
function maskTglLahir(ymd) {
  const t = normalizeDateCell(ymd);
  return t ? 'tahun ' + t.slice(0, 4) : '';
}
/** Susun hasil masked dari satu baris pasien. TIDAK memuat nik / noHp. */
function buatHasilMasked(pasien) {
  if (!pasien) return {};
  return {
    namaMasked: maskNama(pasien.patientName),
    noRmMasked: maskNoRm(pasien.medicalRecordNo),
    tglLahirMasked: maskTglLahir(pasien.tglLahir),
  };
}

/**
 * GERBANG VERIFIKASI BOOKING (perintah user 6 Des 2026).
 * Booking hanya boleh dieksekusi ke AFYA bila verifikasi terkait
 * berstatus KONFIRMASI dan identitasnya sama dengan booking:
 *  - bila verifikasi membawa NIK -> wajib sama persis dengan NIK booking;
 *  - bila verifikasi membawa No. RM -> diterima sebagai identitas
 *    terverifikasi (No. RM itu hasil pencarian worker sendiri di AFYA),
 *    dan nama verifikasi harus mirip nama booking;
 *  - tanpa keduanya -> ditahan.
 * Mengembalikan {lolos:boolean, alasan:string}. Booking yang ditahan
 * BUKAN error — statusnya DITAHAN_VERIFIKASI, menunggu pasien
 * mengonfirmasi datanya di website.
 */
function gerbangVerifikasiBooking(booking) {
  const status = String((booking && booking.statusVerifikasi) || '').toUpperCase();
  if (!booking || !booking.verifikasiId) {
    return { lolos: false, alasan: 'booking tidak membawa verifikasiId — pasien belum mengecek datanya di website' };
  }
  if (status !== 'KONFIRMASI') {
    return { lolos: false, alasan: `verifikasi ${booking.verifikasiId} berstatus "${status || '(tidak ditemukan)'}" — belum dikonfirmasi pasien` };
  }
  const nikVerif = String(booking.verifikasiNik || '').replace(/\D/g, '');
  const nikBooking = String(booking.nik || '').replace(/\D/g, '');
  if (nikVerif) {
    return nikVerif === nikBooking
      ? { lolos: true, alasan: '' }
      : { lolos: false, alasan: 'NIK hasil verifikasi berbeda dengan NIK booking' };
  }
  if (booking.verifikasiNoRm) {
    if (booking.verifikasiNama && !nameSimilar(booking.verifikasiNama, booking.namaPasien)) {
      return { lolos: false, alasan: 'nama hasil verifikasi berbeda dengan nama booking' };
    }
    return { lolos: true, alasan: '' };
  }
  return { lolos: false, alasan: 'verifikasi terkonfirmasi tidak membawa NIK / No. RM yang bisa dicocokkan' };
}

/* ------------------------------------------------------------------ */
/*  Komunikasi ke backend Apps Script katalog                          */
/* ------------------------------------------------------------------ */

async function postBackend(branch, payload) {
  const key = envOf(branch, branch.backendKeyEnv || 'BACKEND_KEY', 'kunci backend');
  const body = Object.assign({}, payload, { key });
  const res = await fetch(branch.backendUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'follow',
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (_) {
    throw new Error(`Backend membalas bukan JSON (HTTP ${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok || json.success === false) {
    throw new Error(`Backend error (HTTP ${res.status}): ${json.error || text.slice(0, 200)}`);
  }
  return json;
}

async function trackEvent(branch, event, meta, extra) {
  try {
    await postBackend(branch, Object.assign(
      { action: 'trackEvent', branch: branch.code, event, category: 'worker', label: '', value: '', meta: meta || {} },
      extra || {}));
  } catch (e) {
    log(branch.code, `trackEvent ${event} gagal dicatat (diabaikan): ${e.message}`);
  }
}

/* ------------------------------------------------------------------ */
/*  Lapisan AFYA (Playwright)                                          */
/*  CATATAN TITIK RAWAN: AFYA adalah ASP.NET + DevExpress. Selector di */
/*  bawah memakai name/id ASP.NET hasil inspeksi 4-5 Des 2026. Bila   */
/*  AFYA berubah versi, periksa fungsi-fungsi di bagian ini dulu.      */
/* ------------------------------------------------------------------ */

const SEL = {
  // LoginForm.aspx — terverifikasi dari inspeksi halaman login.
  user: 'input[name="ctl00$Content1$ASPxRoundPanel1$txtUser"]',
  pass: 'input[name="ctl00$Content1$ASPxRoundPanel1$txtPassword"]',
  signIn: 'input[type="submit"], button:has-text("Sign In")',
};

async function loginAfya(page, branch) {
  const user = envOf(branch, branch.afyaUserEnv, 'user AFYA');
  const pass = envOf(branch, branch.afyaPassEnv, 'password AFYA');
  log(branch.code, 'Login AFYA (1x percobaan, tanpa retry)...');
  await page.goto(branch.afyaBase + '/LoginForm.aspx?logout=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.fill(SEL.user, user);
  await page.fill(SEL.pass, pass);
  await page.click(SEL.signIn);
  // Sukses = sampai di IndexHome.aspx. Gagal = tetap di LoginForm -> lempar error.
  try {
    await page.waitForURL(/IndexHome\.aspx/i, { timeout: 30000 });
  } catch (_) {
    throw new Error('LOGIN_GAGAL: tetap di halaman login (user/password berubah atau AFYA berubah). Worker berhenti, TIDAK mencoba ulang.');
  }
  const version = await readAfyaVersion(page);
  log(branch.code, `Login berhasil. Versi AFYA terbaca: ${version || '(tidak terbaca)'}`);
  return version;
}

async function readAfyaVersion(page) {
  try {
    const text = await page.evaluate(() => document.body ? document.body.innerText : '');
    const m = text.match(/VERSION\s*([0-9]{4}\.[0-9]{2}\.[0-9]{2})/i) || text.match(/\b(20\d{2}\.\d{2}\.\d{2})\b/);
    return m ? m[1] : '';
  } catch (_) { return ''; }
}

async function logoutAfya(page, branch) {
  try {
    await page.goto(branch.afyaBase + '/LoginForm.aspx?logout=1', { waitUntil: 'domcontentloaded', timeout: 30000 });
    log(branch.code, 'Logout AFYA selesai.');
  } catch (e) {
    log(branch.code, `Logout tidak bersih (diabaikan): ${e.message}`);
  }
}

/** Tunggu grid DevExpress selesai loading: overlay "Loading…" hilang & grid terisi. */
async function waitGridReady(page, timeoutMs) {
  const timeout = timeoutMs || 45000;
  await page.waitForLoadState('domcontentloaded').catch(() => {});
  // Overlay loading DevExpress biasanya berupa elemen berisi teks "Loading".
  await page.waitForFunction(() => {
    const els = Array.from(document.querySelectorAll('div,span,td'));
    const loadingVisible = els.some(el => /loading/i.test(el.textContent || '') &&
      el.offsetParent !== null && (el.textContent || '').trim().length < 40);
    return !loadingVisible;
  }, { timeout }).catch(() => {});
  await page.waitForTimeout(1200); // beri waktu render grid setelah overlay hilang
}

/** Klik tab pada halaman jadwal berdasarkan teks tabnya ("Regular Schedule", dst). */
async function clickScheduleTab(page, tabText) {
  // SESUAIKAN BILA AFYA BERUBAH: tab DevExpress dirender sebagai elemen teks biasa.
  const tab = page.locator(`text="${tabText}"`).first();
  await tab.click({ timeout: 20000 });
  await waitGridReady(page);
}

/** Klik tombol "Show Data" bila ada (beberapa tab perlu memicu tampil data dulu). */
async function clickShowDataIfAny(page) {
  const btn = page.locator('text="Show Data"').first();
  if (await btn.count().catch(() => 0)) {
    await btn.click().catch(() => {});
    await waitGridReady(page);
  }
}

/** Format tanggal untuk field filter AFYA: dd/mm/yyyy. */
function fmtDMY(ymd) {
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * PENTING — FILTER TANGGAL EXPORT (terverifikasi 5 Des 2026):
 * Export AFYA MENGIKUTI filter tanggal yang sedang terpasang di layar.
 * Contoh nyata: file Holiday hasil cek hanya berisi 1 tanggal (28 baris,
 * 5 Des 2026) karena filter layar sedang diset 05/12/2026–05/12/2026.
 * Bila filter tidak dibersihkan, libur & jadwal khusus MENDATANG akan
 * hilang dari hasil sinkron dan pasien tidak pernah tahu. Karena itu,
 * KHUSUS tab Specific Daily & Holiday, worker mengisi filter tanggal
 * dengan rentang lebar: hari ini s/d +60 hari, SEBELUM klik Show Data /
 * Export. Bila field filter tidak ditemukan, worker mencatat PERINGATAN
 * besar dan tetap export apa adanya (hasilnya harus diperiksa manusia).
 *
 * SESUAIKAN BILA AFYA BERUBAH: editor tanggal DevExpress dirender sebagai
 * <input> teks. Fungsi ini mencari input yang terlihat (visible) yang
 * id/name/placeholder-nya mengandung petunjuk From/To/Date, mengisinya
 * lewat pengisian nilai native + event input/change agar DevExpress
 * menangkap perubahan, lalu memicu postback lewat tombol "Show Data"
 * (dipanggil pemanggil SETELAH fungsi ini).
 */
async function setWideDateFilter(page, branch, tabText) {
  const fromYmd = toYMD(new Date());
  const toYmd = addDays(fromYmd, 60);
  const from = fmtDMY(fromYmd), to = fmtDMY(toYmd);
  let result = { fromFound: false, toFound: false };
  try {
    result = await page.evaluate(({ from, to }) => {
      const out = { fromFound: false, toFound: false };
      const visible = el => !!(el.offsetParent !== null) && !el.disabled && !el.readOnly;
      const hints = el => `${el.id || ''} ${el.name || ''} ${el.getAttribute('placeholder') || ''}`.toLowerCase();
      const setVal = (el, val) => {
        const proto = Object.getPrototypeOf(el);
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
      };
      const inputs = Array.from(document.querySelectorAll('input[type="text"], input:not([type])')).filter(visible);
      const fromEl = inputs.find(el => /(from|start|awal|mulai)/.test(hints(el))) ||
        inputs.find(el => /date|tanggal|tgl/.test(hints(el)));
      const toEl = inputs.find(el => /(^|[^a-z])(to|until|end|akhir|sampai)([^a-z]|$)/.test(hints(el))) ||
        inputs.filter(el => /date|tanggal|tgl/.test(hints(el)))[1];
      if (fromEl) { setVal(fromEl, from); out.fromFound = true; }
      if (toEl && toEl !== fromEl) { setVal(toEl, to); out.toFound = true; }
      return out;
    }, { from, to });
  } catch (e) {
    logWarn(branch.code, `setWideDateFilter tab "${tabText}" gagal dieksekusi: ${e.message}`);
  }
  if (result.fromFound || result.toFound) {
    log(branch.code, `Filter tanggal tab "${tabText}" diset lebar: ${from} s/d ${to} ` +
      `(from ditemukan: ${result.fromFound}, to ditemukan: ${result.toFound}).`);
  } else {
    logWarn(branch.code, `============================================================`);
    logWarn(branch.code, `Filter tanggal tab "${tabText}" TIDAK DITEMUKAN di layar AFYA.`);
    logWarn(branch.code, `Export akan mengikuti filter layar apa adanya — libur/jadwal`);
    logWarn(branch.code, `khusus mendatang bisa TIDAK ikut tertangkap. Periksa selector`);
    logWarn(branch.code, `di setWideDateFilter() pada afya-sync-worker.js.`);
    logWarn(branch.code, `============================================================`);
  }
  await page.waitForTimeout(800); // beri waktu DevExpress memproses perubahan filter
  return result;
}

/**
 * Export XLSX satu tab halaman Doctor Practice Schedule.
 * Mengembalikan path file unduhan.
 */
async function exportScheduleTab(page, branch, tabText, outDir) {
  await page.goto(branch.afyaBase + '/HealthProvider/JadwalPraktekDokter.aspx',
    { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitGridReady(page);
  if (tabText !== 'Regular Schedule') await clickScheduleTab(page, tabText);
  // Tab Specific Daily & Holiday: lebarkan filter tanggal DULU (hari ini
  // s/d +60 hari) agar libur & jadwal khusus mendatang ikut tertangkap —
  // lihat penjelasan di setWideDateFilter(). Tab Regular tidak berfilter
  // tanggal sehingga langkah ini dilewati.
  if (tabText !== 'Regular Schedule') await setWideDateFilter(page, branch, tabText);
  await clickShowDataIfAny(page);
  // SESUAIKAN BILA AFYA BERUBAH: tombol export berlabel "Export XLSX".
  const exportBtn = page.locator('text="Export XLSX"').first();
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 60000 }),
    exportBtn.click({ timeout: 20000 }),
  ]);
  const safe = tabText.replace(/[^a-z0-9]+/gi, '_');
  const dest = path.join(outDir, `export-${safe}.xlsx`);
  await download.saveAs(dest);
  log(branch.code, `Export tab "${tabText}" tersimpan: ${path.basename(dest)}`);
  return dest;
}

/**
 * Baca file XLSX hasil export -> array objek dengan kunci = header persis AFYA.
 * AMAN untuk file header-only (mis. Specific Daily yang sedang kosong):
 * sheet_to_json mengembalikan [] dan itu diperlakukan sebagai 0 baris,
 * BUKAN error.
 */
function parseXlsx(file) {
  const wb = XLSX.readFile(file, { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { defval: '', raw: true });
  return rows;
}

/* ------------------------------------------------------------------ */
/*  MODE JADWAL                                                        */
/* ------------------------------------------------------------------ */

function rowKeyRegular(r) {
  return [r['Doctor Name'], r['Clinic'], r['Day'], r['Spesialisasi Key']].join('|');
}

/** Hitung baris jadwal reguler yang disembunyikan dari website (Dokter Umum / Fisioterapis). */
function hitungDisembunyikan(regularRows) {
  let n = 0;
  for (const r of regularRows) {
    if (String(r['Is Active']).trim() !== '1') continue;
    if (isTersembunyi(r['Specialties'])) n++;
  }
  return n;
}

function transformDoctors(regularRows) {
  const doctors = [];
  for (const r of regularRows) {
    if (String(r['Is Active']).trim() !== '1') continue; // hanya jadwal aktif
    // ATURAN FINAL 6 Des 2026: jadwal Dokter Umum & Fisioterapis TIDAK
    // DITAMPILKAN di website sama sekali — barisnya dilewati di sini
    // (data AFYA tidak diubah; jumlahnya dihitung hitungDisembunyikan()).
    if (isTersembunyi(r['Specialties'])) continue;
    const base = {
      name: String(r['Doctor Name'] || '').trim(),
      specialization: String(r['Specialties'] || '').trim(),
      clinic: String(r['Clinic'] || '').trim(),
      spesialisasiKey: String(r['Spesialisasi Key'] || '').trim(),
      schedule: timeToWeb(r['Time']),
      day: DAY_EN_TO_ID[r['Day']] || String(r['Day'] || ''),
      maxSlotAll: toInt(r['Max. Slot For All']),
      maxSlotBpjs: toInt(r['Max. Slot For BPJS']),
      durationPerSlot: String(r['Duration per Slot'] || '').trim(),
    };
    if (!base.name || !base.day || !base.schedule) continue;
    // Setiap baris web membawa kanal + bookingEligible (aturan 6 Des 2026):
    // PADMA hanya untuk klinik Padma + spesialis + payer Non BPJS.
    const kNonBpjs = kanalBaris(base.clinic, base.specialization, 'Non BPJS');
    doctors.push(Object.assign({}, base, {
      payer: 'Non BPJS', kanal: kNonBpjs.kanal, bookingEligible: kNonBpjs.bookingEligible,
    }));
    // Baris BPJS hanya bila jadwal memang terintegrasi BPJS & ada kuota BPJS.
    // Baris BPJS TIDAK PERNAH bisa dibooking di website — kanalBaris()
    // selalu menghasilkan MOBILE_JKN untuk payer BPJS (info jadwal saja,
    // bookingnya lewat Mobile JKN), termasuk untuk klinik Padma.
    if (!toBool(r['Not BPJS']) && base.maxSlotBpjs > 0) {
      const kBpjs = kanalBaris(base.clinic, base.specialization, 'BPJS');
      doctors.push(Object.assign({}, base, {
        payer: 'BPJS', kanal: kBpjs.kanal, bookingEligible: kBpjs.bookingEligible,
      }));
    }
  }
  return doctors;
}

/** Peta jadwal reguler mingguan per dokter+klinik: key -> { 'Monday': [rows], ... } */
function buildWeeklyMap(regularRows) {
  const map = new Map();
  for (const r of regularRows) {
    if (String(r['Is Active']).trim() !== '1') continue;
    const key = `${r['Doctor Name']}|${r['Clinic']}`;
    if (!map.has(key)) map.set(key, {});
    const perDay = map.get(key);
    (perDay[r['Day']] = perDay[r['Day']] || []).push(r);
  }
  return map;
}

/** Tanggal praktek reguler berikutnya SETELAH ymd, dicari dari peta mingguan (maks 31 hari). */
function nextRegularDate(weeklyMap, key, afterYmd) {
  const perDay = weeklyMap.get(key);
  if (!perDay) return '';
  for (let i = 1; i <= 31; i++) {
    const cand = addDays(afterYmd, i);
    const dayEn = DAY_EN_BY_JSDAY[new Date(cand + 'T00:00:00').getDay()];
    if (perDay[dayEn] && perDay[dayEn].length) return cand;
  }
  return '';
}

function buildStatuses(regularRows, specificRows, holidayRows, horizonDays) {
  const weekly = buildWeeklyMap(regularRows);
  // ATURAN FINAL 6 Des 2026: dokter tersembunyi (Dokter Umum /
  // Fisioterapis) tidak dihasilkan status jadwalnya sama sekali.
  const hiddenKeys = new Set();
  for (const r of regularRows) {
    if (isTersembunyi(r['Specialties'])) hiddenKeys.add(`${r['Doctor Name']}|${r['Clinic']}`);
  }
  const today = toYMD(new Date());
  const endDate = addDays(today, (horizonDays || 14) - 1);
  const statuses = [];

  /* --- Kelompokkan Holiday: tanggal libur BERURUTAN per dokter+klinik ---
   * Format asli (terverifikasi): kolom "Date" berisi TEKS Inggris
   * "05 December 2026" (diparse normalizeDateCell), dan kolom "Schedule"
   * boleh kosong/null — kolom itu memang TIDAK dibaca di sini, jadi baris
   * dengan Schedule kosong diproses normal tanpa error. */
  const holidayByKey = new Map(); // key -> Map(ymd -> row)
  let holidaySkipped = 0;
  for (const h of holidayRows) {
    const ymd = pickRowDate(h);
    if (!ymd) { holidaySkipped++; continue; }
    const key = `${h['Doctor Name']}|${h['Clinic']}`;
    if (!holidayByKey.has(key)) holidayByKey.set(key, new Map());
    holidayByKey.get(key).set(ymd, h);
    // Bila export memakai rentang (From Date s/d To Date), isi semua tanggal
    // di antaranya agar libur berurutan tetap tergabung jadi satu keterangan.
    const endYmd = pickRowEndDate(h);
    if (endYmd && endYmd > ymd) {
      for (let d = addDays(ymd, 1); d <= endYmd; d = addDays(d, 1)) {
        holidayByKey.get(key).set(d, h);
      }
    }
  }
  if (holidaySkipped) logWarn(null, `Export Holiday: ${holidaySkipped} baris dilewat — tanggalnya tidak terbaca (periksa nama kolom tanggal export).`);
  const holidayGroupOf = new Map(); // key|ymd -> {start,end}
  for (const [key, perDate] of holidayByKey) {
    const dates = Array.from(perDate.keys()).sort();
    let start = dates[0], prev = dates[0];
    const flush = () => { for (let d = start; ; d = addDays(d, 1)) { holidayGroupOf.set(`${key}|${d}`, { start, end: prev }); if (d === prev) break; } };
    for (let i = 1; i < dates.length; i++) {
      if (addDays(prev, 1) === dates[i]) { prev = dates[i]; }
      else { flush(); start = dates[i]; prev = dates[i]; }
    }
    if (dates.length) flush();
  }

  /* --- Specific Daily per dokter+klinik+tanggal ---
   * Format asli (terverifikasi): 13 kolom, tanggal di kolom "Date"
   * (datetime Excel ATAU teks — keduanya diterima normalizeDateCell).
   * Tab ini TIDAK punya "Is Active" / "Modified Date" / "Spesialisasi Key",
   * jadi TIDAK ADA syarat kolom itu di sini; spesialisasiKey diambil dari
   * jadwal reguler dokter yang sama (lihat pemakaian specKey di bawah). */
  const specificByKey = new Map(); // key|ymd -> row
  let specificSkipped = 0;
  for (const s of specificRows) {
    const ymd = pickRowDate(s);
    if (!ymd) { specificSkipped++; continue; }
    specificByKey.set(`${s['Doctor Name']}|${s['Clinic']}|${ymd}`, s);
  }
  if (specificSkipped) logWarn(null, `Export Specific Daily: ${specificSkipped} baris dilewat — tanggalnya tidak terbaca (periksa nama kolom tanggal export).`);

  for (let d = today; d <= endDate; d = addDays(d, 1)) {
    const dayEn = DAY_EN_BY_JSDAY[new Date(d + 'T00:00:00').getDay()];
    for (const [key, perDay] of weekly) {
      if (hiddenKeys.has(key)) continue; // dokter tersembunyi: tanpa status
      const [doctorName, clinic] = key.split('|');
      const regRows = perDay[dayEn] || [];
      const specKey = regRows.length ? String(regRows[0]['Spesialisasi Key'] || '') : '';

      // 1) TIDAK PRAKTEK (Holiday menimpa segalanya di tanggal itu)
      const hGroup = holidayGroupOf.get(`${key}|${d}`);
      if (hGroup) {
        const kembali = nextRegularDate(weekly, key, hGroup.end);
        statuses.push({
          doctorName, clinic, spesialisasiKey: specKey, date: d,
          status: 'TIDAK_PRAKTEK',
          keterangan: `Tidak praktek ${fmtTanggalSingkat(hGroup.start)} s/d ${fmtTanggalSingkat(hGroup.end)}.` +
            (kembali ? ` Kembali praktek ${fmtTanggalID(kembali)}.` : ' Kembali praktek mengikuti jadwal reguler berikutnya.'),
          berlakuMulai: hGroup.start, berlakuSampai: hGroup.end,
        });
        continue;
      }
      // 2) BERUBAH SEMENTARA (Specific Daily menimpa reguler hari itu)
      const spec = specificByKey.get(`${key}|${d}`);
      if (spec) {
        const timeBaru = timeToWeb(spec['Time']);
        const timeReguler = regRows.length ? timeToWeb(regRows[0]['Time']) : '(tidak ada jadwal reguler)';
        statuses.push({
          doctorName, clinic,
          spesialisasiKey: String(spec['Spesialisasi Key'] || specKey),
          date: d, status: 'BERUBAH_SEMENTARA',
          keterangan: `Berubah sementara pada ${fmtTanggalID(d)}: jam praktek ${timeBaru} (jadwal normal ${timeReguler}). ` +
            `Berlaku hanya ${fmtTanggalSingkat(d)}, kembali ke jadwal normal mulai ${fmtTanggalSingkat(addDays(d, 1))}.`,
          berlakuMulai: d, berlakuSampai: d,
        });
      }
    }
  }
  return statuses;
}

/** Diff Regular snapshot baru vs snapshot sebelumnya -> perubahan PERMANEN. */
function diffRegular(prevRegular, currRegular) {
  const changes = [];
  if (!Array.isArray(prevRegular)) return changes; // snapshot pertama: belum ada pembanding
  const prevMap = new Map(prevRegular.map(r => [rowKeyRegular(r), r]));
  const currMap = new Map(currRegular.map(r => [rowKeyRegular(r), r]));
  const FIELDS = [
    ['Time', 'jam praktek'], ['Max. Slot For All', 'kuota semua pasien'],
    ['Max. Slot For BPJS', 'kuota BPJS'], ['Is Active', 'status aktif'],
    ['Duration per Slot', 'durasi per slot'],
  ];
  for (const [key, curr] of currMap) {
    const prev = prevMap.get(key);
    const modDate = normalizeDateCell(curr['Modified Date']);
    const sejak = modDate ? fmtTanggalSingkat(modDate) : fmtTanggalSingkat(toYMD(new Date()));
    if (!prev) {
      changes.push({
        type: 'PERMANEN', doctorName: curr['Doctor Name'], clinic: curr['Clinic'],
        day: DAY_EN_TO_ID[curr['Day']] || curr['Day'], field: 'jadwal',
        lama: '', baru: 'jadwal reguler baru', modifiedDate: modDate,
        keterangan: `Jadwal berubah permanen mulai ${sejak}: jadwal reguler baru ${curr['Day']} ${timeToWeb(curr['Time'])}, berlaku seterusnya sampai ada perubahan berikutnya.`,
      });
      continue;
    }
    for (const [col, label] of FIELDS) {
      const lama = String(prev[col] === undefined ? '' : prev[col]).trim();
      const baru = String(curr[col] === undefined ? '' : curr[col]).trim();
      if (lama !== baru) {
        const tampil = col === 'Time' ? (v => timeToWeb(v)) : (v => v);
        changes.push({
          type: 'PERMANEN', doctorName: curr['Doctor Name'], clinic: curr['Clinic'],
          day: DAY_EN_TO_ID[curr['Day']] || curr['Day'], field: label,
          lama: tampil(lama), baru: tampil(baru), modifiedDate: modDate,
          keterangan: `Jadwal berubah permanen mulai ${sejak}: ${label} ${tampil(lama) || '-'} -> ${tampil(baru) || '-'}, berlaku seterusnya sampai ada perubahan berikutnya.`,
        });
      }
    }
  }
  for (const [key, prev] of prevMap) {
    if (!currMap.has(key)) {
      changes.push({
        type: 'PERMANEN', doctorName: prev['Doctor Name'], clinic: prev['Clinic'],
        day: DAY_EN_TO_ID[prev['Day']] || prev['Day'], field: 'jadwal',
        lama: `${prev['Day']} ${timeToWeb(prev['Time'])}`, baru: 'dihapus/dinonaktifkan', modifiedDate: '',
        keterangan: `Jadwal berubah permanen: jadwal reguler ${prev['Day']} ${timeToWeb(prev['Time'])} dihapus/dinonaktifkan, berlaku seterusnya sampai ada perubahan berikutnya.`,
      });
    }
  }
  return changes;
}

async function runModeJadwal(page, branch, afyaVersion) {
  const dir = branchDir(branch.code);
  const tmpDir = path.join(dir, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });

  log(branch.code, 'Export jadwal: Regular Schedule...');
  const fReg = await exportScheduleTab(page, branch, 'Regular Schedule', tmpDir);
  log(branch.code, 'Export jadwal: Specific Daily Schedule...');
  const fSpec = await exportScheduleTab(page, branch, 'Specific Daily Schedule', tmpDir);
  log(branch.code, 'Export jadwal: Holiday...');
  const fHol = await exportScheduleTab(page, branch, 'Holiday', tmpDir);

  const regular = parseXlsx(fReg);
  const specific = parseXlsx(fSpec);
  const holiday = parseXlsx(fHol);
  log(branch.code, `Baris terbaca — Regular: ${regular.length}, Specific: ${specific.length}, Holiday: ${holiday.length}`);

  // Snapshot mentah (untuk audit & diff berikutnya)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshot = { branch: branch.code, generatedAt: new Date().toISOString(), afyaVersion, regular, specific, holiday };
  fs.writeFileSync(path.join(dir, `snapshot-${stamp}.json`), JSON.stringify(snapshot, null, 2));
  const latestPath = path.join(dir, 'latest.json');
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(latestPath, 'utf8')); } catch (_) {}
  fs.writeFileSync(latestPath, JSON.stringify(snapshot, null, 2));

  const doctors = transformDoctors(regular);
  const statuses = buildStatuses(regular, specific, holiday, 14);
  const changes = diffRegular(prev ? prev.regular : null, regular);
  const hiddenCount = hitungDisembunyikan(regular);

  const payload = {
    branch: branch.code, generatedAt: snapshot.generatedAt, afyaVersion,
    doctors, statuses, changes,
    meta: { hiddenCount },
  };
  log(branch.code, `Hasil transformasi — doctors: ${doctors.length} baris, status 14 hari: ${statuses.length}, perubahan permanen: ${changes.length}, disembunyikan dari web (Dokter Umum/Fisioterapis): ${hiddenCount} baris.`);

  const res = await postBackend(branch, { action: 'syncJadwalAfya', branch: branch.code, payload });
  log(branch.code, `Backend menerima syncJadwalAfya: ${JSON.stringify(res.data || res).slice(0, 200)}`);
  await trackEvent(branch, 'jadwal_sync', {
    jumlahDokter: doctors.length, jumlahStatus: statuses.length, jumlahPerubahan: changes.length,
    hiddenCount,
  }, { label: 'mode=jadwal', value: doctors.length });
  return { doctors: doctors.length, statuses: statuses.length, changes: changes.length };
}

/* ------------------------------------------------------------------ */
/*  MODE VERIFIKASI — cari data pasien yang diminta pasien sendiri     */
/*  lewat form "Cek Data Saya" di website. Mode ini BACA SAJA: hasil   */
/*  dikembalikan ke backend dalam bentuk TERMASK (buatHasilMasked)     */
/*  dan pasien wajib mengonfirmasi sebelum booking dieksekusi.         */
/*  Worker TIDAK PERNAH mengirim NIK / No. HP utuh sebagai hasil.      */
/* ------------------------------------------------------------------ */

async function processVerifikasi(page, branch, item) {
  const valid = validasiKunciVerifikasi(item);
  if (!valid.ok) {
    // Backend seharusnya sudah menolak kombinasi lemah; ini pengaman ganda.
    log(branch.code, `Verifikasi ${item.id} -> TIDAK_COCOK (kunci tidak memenuhi aturan: ${valid.error}).`);
    return { status: 'TIDAK_COCOK', hasilMasked: {}, note: 'Kombinasi kunci tidak memenuhi aturan minimal dua kunci.' };
  }
  const hasil = await searchPatientMultiKunci(page, branch, valid.kunci);
  if (hasil.status === 'DITEMUKAN' && hasil.pasien) {
    const masked = buatHasilMasked(hasil.pasien);
    log(branch.code, `Verifikasi ${item.id} -> DITEMUKAN (kategori ${hasil.kategori}, kandidat ${hasil.jumlahKandidat}). Hasil ter-mask diserahkan ke backend; menunggu konfirmasi pasien.`);
    return { status: 'DITEMUKAN', hasilMasked: masked, note: '' };
  }
  log(branch.code, `Verifikasi ${item.id} -> ${hasil.status} (kategori ${hasil.kategori}, kandidat ${hasil.jumlahKandidat}).`);
  return {
    status: hasil.status, hasilMasked: {},
    note: hasil.status === 'TIDAK_DITEMUKAN'
      ? 'Tidak ada data pasien yang cocok dengan kunci pencarian.'
      : 'Data yang ditemukan tidak cocok pada semua kunci / lebih dari satu kandidat.',
  };
}

async function runModeVerifikasi(page, branch) {
  const res = await postBackend(branch, { action: 'adminVerifikasiQueue', branch: branch.code });
  const queue = (res.data && res.data.queue) || res.queue || [];
  log(branch.code, `Antrean verifikasi PENDING dari backend: ${queue.length}. Diproses maks ${MAX_PER_RUN}.`);
  const summary = { processed: 0, DITEMUKAN: 0, TIDAK_DITEMUKAN: 0, TIDAK_COCOK: 0, ERROR: 0 };
  for (const item of queue.slice(0, MAX_PER_RUN)) {
    try {
      const hasil = await processVerifikasi(page, branch, item);
      await postBackend(branch, {
        action: 'verifikasiResult', branch: branch.code, id: item.id,
        status: hasil.status, hasilMasked: hasil.hasilMasked || {}, note: hasil.note || '',
      });
      summary.processed++;
      if (summary[hasil.status] !== undefined) summary[hasil.status]++;
    } catch (e) {
      summary.processed++; summary.ERROR++;
      log(branch.code, `Verifikasi ${item.id} ERROR: ${e.message} (dibiarkan PENDING untuk run berikutnya).`);
    }
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  await trackEvent(branch, 'verifikasi_run', summary, { label: 'mode=verifikasi', value: summary.processed });
  return summary;
}

/* ------------------------------------------------------------------ */
/*  MODE BOOKING                                                       */
/*  Urutan per booking:                                                */
/*    1. Cari pasien di Registration AFYA (kategori NIK).              */
/*    2. Nilai kecocokan -> TERVERIFIKASI / TIDAK_DITEMUKAN / DITAHAN. */
/*    3. Cek Appointment List agar tidak dobel.                        */
/*    4. Buat appointment di BookAppointment (pilih dokter & slot).    */
/*    5. Ambil Booking Code dari Appointment List.                     */
/*  Worker TIDAK PERNAH membuat pasien baru.                           */
/* ------------------------------------------------------------------ */

/**
 * Ekstrak kandidat pasien dari grid hasil pencarian Registration.
 * Dipakai bersama oleh pencarian booking (NIK) dan mode verifikasi
 * (multi-kunci). Kolom grid yang terverifikasi: sel pertama = No. RM,
 * sel kedua = nama pasien. Kolom lain (NIK 16 digit, No. HP, tanggal
 * lahir) dikenali dari POLA nilainya di sel mana pun pada baris — jadi
 * fungsi ini tetap bekerja walau urutan kolom grid berubah.
 * Fungsi murni (tanpa DOM) agar bisa diuji unit.
 */
function ekstrakKandidatDariSel(rowsSel) {
  const out = [];
  for (const cells of rowsSel || []) {
    if (!Array.isArray(cells) || cells.length < 2) continue;
    const kandidat = {
      medicalRecordNo: String(cells[0] || '').trim(),
      patientName: String(cells[1] || '').trim(),
      nik: '', tglLahir: '', noHp: '', raw: cells,
    };
    for (const c of cells) {
      const s = String(c || '').trim();
      if (!kandidat.nik && /^\d{16}$/.test(s.replace(/\D/g, '')) && s.replace(/\D/g, '').length === 16) {
        kandidat.nik = s.replace(/\D/g, '');
      }
      const ymd = normalizeDateCell(s);
      if (!kandidat.tglLahir && ymd && /\d{1,4}[\/\-. ]\d{1,2}[\/\-. ]\d{2,4}|\d{1,2}\s+[A-Za-z]+\s+\d{4}/.test(s)) {
        kandidat.tglLahir = ymd;
      }
      if (!kandidat.noHp && /^(\+?62|0)8\d{7,13}$/.test(s.replace(/[\s-]/g, ''))) {
        kandidat.noHp = s.replace(/[\s-]/g, '');
      }
    }
    out.push(kandidat);
  }
  return out;
}

/**
 * Cari pasien di halaman Registration AFYA dengan SATU kategori.
 * kategori persis salah satu dari: "Medical Record No." | "Patient Name"
 * | "Date Of Birth" | "NIK" | "Phone Number" (terverifikasi 5 Des 2026).
 * Mengembalikan array kandidat {medicalRecordNo, patientName, nik,
 * tglLahir, noHp, raw}. Untuk kategori Date Of Birth, nilai dikirim
 * dalam format dd/mm/yyyy seperti tampilan AFYA.
 * SESUAIKAN BILA AFYA BERUBAH: kategori adalah dropdown <select> dan
 * kotak pencarian menerima minimal 3 karakter.
 */
async function searchPatientRegistration(page, branch, kategori, nilai) {
  await page.goto(branch.afyaBase + '/HealthProvider/Administration/Registration.aspx',
    { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitGridReady(page);

  // Pilih kategori pada dropdown kategori pencarian.
  const selects = page.locator('select');
  const nSel = await selects.count();
  let picked = false;
  for (let i = 0; i < nSel && !picked; i++) {
    const opts = await selects.nth(i).locator('option').allTextContents().catch(() => []);
    if (opts.some(o => o.trim() === kategori)) {
      const val = await selects.nth(i).locator('option', { hasText: kategori }).first()
        .getAttribute('value').catch(() => null);
      if (val !== null) { await selects.nth(i).selectOption(val); picked = true; }
    }
  }
  if (!picked) throw new Error(`Dropdown kategori pencarian "${kategori}" tidak ditemukan di Registration (AFYA berubah?).`);

  // Nilai tanggal lahir dikirim sebagai dd/mm/yyyy (format layar AFYA).
  let nilaiKirim = String(nilai);
  if (kategori === 'Date Of Birth') {
    const ymd = normalizeDateCell(nilai);
    if (ymd) nilaiKirim = fmtDMY(ymd);
  }
  const searchBox = page.locator('input[type="text"]:visible').first();
  await searchBox.fill(nilaiKirim);
  await page.locator('text="Search"').first().click({ timeout: 20000 });
  await waitGridReady(page);

  // Baca SEMUA baris grid hasil (penyaringan kecocokan dilakukan worker).
  const rowsSel = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('table tr').forEach(tr => {
      const cells = Array.from(tr.querySelectorAll('td')).map(td => (td.textContent || '').trim());
      if (cells.length >= 2 && cells[0] && cells[1]) out.push(cells);
    });
    return out;
  });
  return ekstrakKandidatDariSel(rowsSel);
}

/**
 * Cari pasien berdasarkan NIK di halaman Registration (dipakai mode
 * booking). Mengembalikan array baris hasil {medicalRecordNo,
 * patientName, nik, ...} yang memuat NIK tsb.
 */
async function searchPatientByNik(page, branch, nik) {
  const rows = await searchPatientRegistration(page, branch, 'NIK', String(nik));
  return rows.filter(r => !r.nik || r.nik === String(nik).replace(/\D/g, ''));
}

/**
 * Pencarian MULTI-KUNCI untuk mode verifikasi: cari dengan kategori
 * terkuat, lalu nilai kecocokan SEMUA kunci dengan nilaiVerifikasi().
 * Mengembalikan {status, pasien, kategori, jumlahKandidat}.
 */
async function searchPatientMultiKunci(page, branch, kunci) {
  const { kategori, nilai } = pilihKategoriPencarian(kunci);
  if (!kategori) return { status: 'TIDAK_COCOK', pasien: null, kategori: '', jumlahKandidat: 0 };
  const kandidat = await searchPatientRegistration(page, branch, kategori, nilai);
  const hasil = nilaiVerifikasi(kunci, kandidat, kategori);
  return { status: hasil.status, pasien: hasil.pasien, kategori, jumlahKandidat: kandidat.length };
}

/**
 * Cek apakah pasien (No RM) sudah punya appointment dengan dokter pada tanggal tsb.
 * Mengembalikan {exists:boolean, bookingCode:string}.
 * SESUAIKAN BILA AFYA BERUBAH: filter Appointment List = Provider, Doctor Name,
 * Specialties, Clinic, Appointment Type, Patient Name, Guarantor, Medical Record No.
 * Pendekatan worker: isi filter Medical Record No. & Doctor Name semampunya,
 * lalu saring baris grid di sisi worker berdasarkan tanggal.
 */
async function checkAppointmentExists(page, branch, booking, mrNo) {
  await page.goto(branch.afyaBase + '/HealthProvider/AppointmentListl.aspx',
    { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitGridReady(page);
  // Isi semua input teks yang terlihat dengan pola: kosongkan, lalu coba isi
  // kotak yang placeholder/label-nya mengarah ke No RM / nama dokter bila ada.
  // (Grid AFYA memuat kolom Medical Records No. & Date; penyaringan akhir di worker.)
  await clickShowDataIfAny(page);
  const rows = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('table tr').forEach(tr => {
      const cells = Array.from(tr.querySelectorAll('td')).map(td => (td.textContent || '').trim());
      if (cells.length >= 8) out.push(cells);
    });
    return out;
  });
  // Kolom grid Appointment List (terverifikasi): Medical Records No. idx0,
  // Patient Name idx1, ... Doctor Name, Clinic, Date, Time, ..., Booking Code.
  const tgl = booking.tanggalRencana; // yyyy-mm-dd
  const tglAlt = tgl ? tgl.split('-').reverse().join('/') : ''; // dd/mm/yyyy
  for (const cells of rows) {
    const joined = cells.join('|');
    if (joined.includes(mrNo) && (joined.includes(tgl) || joined.includes(tglAlt)) &&
        normName(joined).includes(normName(booking.dokter).split(' ')[0] || '')) {
      // Booking Code = sel yang polanya kode booking (huruf+angka, tanpa spasi, panjang 6-20)
      const code = cells.find(c => /^[A-Z0-9-]{6,20}$/i.test(c) && /[0-9]/.test(c)) || '';
      return { exists: true, bookingCode: code };
    }
  }
  return { exists: false, bookingCode: '' };
}

/**
 * Buat appointment: pilih dokter -> pilih tanggal/slot -> pilih pasien -> simpan.
 * SESUAIKAN BILA AFYA BERUBAH: halaman BookAppointmentl.aspx bersifat
 * dokter/slot dulu (filter Provider, Doctor Name, Specialties, Clinic,
 * Appointment Type; grid slot From/To), pasien dipilih SETELAH slot dipilih.
 * Fungsi ini sengaja dipecah & diberi komentar langkah agar mudah disesuaikan.
 */
async function createAppointment(page, branch, booking, mrNo) {
  await page.goto(branch.afyaBase + '/HealthProvider/BookAppointmentl.aspx',
    { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitGridReady(page);

  // LANGKAH 1 — pilih dokter: isi/pilih kontrol Doctor Name dengan nama dokter booking.
  const doctorBox = page.locator('input[type="text"]:visible').first();
  await doctorBox.click();
  await doctorBox.fill(String(booking.dokter));
  await page.waitForTimeout(1500);
  const suggestion = page.locator(`text="${booking.dokter}"`).first();
  if (await suggestion.count().catch(() => 0)) await suggestion.click().catch(() => {});
  await waitGridReady(page);

  // LANGKAH 2 — atur tanggal rencana (kontrol tanggal pada halaman, bila ada).
  const dateInputs = page.locator('input[type="text"]:visible');
  const nDate = await dateInputs.count();
  for (let i = 0; i < nDate; i++) {
    const v = await dateInputs.nth(i).inputValue().catch(() => '');
    if (/\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2}/.test(v)) {
      const [y, m, d] = String(booking.tanggalRencana).split('-');
      await dateInputs.nth(i).fill(`${d}/${m}/${y}`);
      break;
    }
  }
  await clickShowDataIfAny(page);

  // LANGKAH 3 — klik slot yang jam mulainya sama dengan jamSlot booking.
  const jam = timeStart(booking.jamSlot);
  if (!jam) throw new Error('jamSlot booking kosong/tidak dikenal, slot tidak bisa dipilih.');
  const slotCell = page.locator(`td:text-matches("${jam.replace(':', '[:.]')}")`).first();
  if (!(await slotCell.count().catch(() => 0))) {
    throw new Error(`Slot jam ${jam} tidak ditemukan pada grid BookAppointment (kuota penuh / dokter tidak praktek?).`);
  }
  await slotCell.click();
  await waitGridReady(page);

  // LANGKAH 4 — pilih pasien berdasarkan No RM pada dialog pemilihan pasien.
  const mrBox = page.locator('input[type="text"]:visible').last();
  await mrBox.fill(String(mrNo)).catch(() => {});
  await page.waitForTimeout(1500);
  const patientRow = page.locator(`text="${mrNo}"`).first();
  if (await patientRow.count().catch(() => 0)) await patientRow.click().catch(() => {});

  // LANGKAH 5 — SIMPAN. Ini satu-satunya klik yang MENULIS data ke AFYA.
  const saveBtn = page.locator('text="Save"').first();
  await saveBtn.click({ timeout: 20000 });
  await waitGridReady(page);
  return true;
}

/** Snapshot jadwal reguler terakhir (dari mode jadwal) untuk gerbang kanal. */
function loadLatestRegular(branch) {
  try {
    const snap = JSON.parse(fs.readFileSync(path.join(branchDir(branch.code), 'latest.json'), 'utf8'));
    return Array.isArray(snap.regular) ? snap.regular : [];
  } catch (_) { return []; }
}

/**
 * GERBANG KANAL BOOKING (aturan final user 6 Des 2026).
 * Urutan periksa:
 *   0. Spesialisasi TERSEMBUNYI (Dokter Umum / Fisioterapis) -> booking
 *      ditolak sebagai TIDAK_TERSEDIA (jadwalnya memang tidak tampil di
 *      website), tanpa pencarian pasien & tanpa appointment.
 *   1. Booking hanya eligible bila kliniknya berlabel Padma DAN dokternya
 *      spesialis (Dokter Gigi Umum termasuk eligible).
 * Bila booking tidak membawa nama klinik, klinik dicari dari snapshot
 * jadwal terakhir berdasarkan nama dokter (baris Padma didahulukan
 * karena hanya jadwal Padma yang bisa dipilih pasien untuk booking web).
 * Mengembalikan {eligible, tersembunyi, clinic, spesialisasi, alasan}.
 */
function cekKelayakanBooking(booking, regularRows) {
  let clinic = String(booking.clinic || '').trim();
  let spec = String(booking.spesialisasi || booking.specialization || '').trim();
  if (!clinic && Array.isArray(regularRows) && regularRows.length) {
    const rows = regularRows.filter(r => normName(r['Doctor Name']) === normName(booking.dokter));
    const padma = rows.find(r => isKlinikPadma(r['Clinic']));
    const pick = padma || rows[0];
    if (pick) {
      clinic = String(pick['Clinic'] || '');
      if (!spec) spec = String(pick['Specialties'] || '');
    }
  }
  if (isTersembunyi(spec)) {
    return {
      eligible: false, tersembunyi: true, clinic, spesialisasi: spec,
      alasan: `spesialisasi "${spec}" tidak ditampilkan di website (Dokter Umum / Fisioterapis)`,
    };
  }
  if (bookingEligibleFor(clinic, spec)) {
    return { eligible: true, tersembunyi: false, clinic, spesialisasi: spec, alasan: '' };
  }
  const alasan = !isKlinikPadma(clinic)
    ? `klinik "${clinic || '(tidak diketahui)'}" bukan jadwal Padma`
    : `spesialisasi "${spec || '(tidak diketahui)'}" bukan dokter spesialis`;
  return { eligible: false, tersembunyi: false, clinic, spesialisasi: spec, alasan };
}

async function processBooking(page, branch, booking) {
  const id = booking.id;
  // GERBANG KANAL — diperiksa SEBELUM verifikasi pasien & SEBELUM DRY_RUN:
  // spesialisasi tersembunyi (Dokter Umum / Fisioterapis) langsung
  // TIDAK_TERSEDIA; booking non-Padma / non-spesialis lain langsung
  // ARAHKAN_MOBILE_JKN. Keduanya: pasien TIDAK dicari, appointment
  // TIDAK dibuat.
  const layak = cekKelayakanBooking(booking, loadLatestRegular(branch));
  if (layak.tersembunyi) {
    log(branch.code, `Booking ${id} -> TIDAK_TERSEDIA (${layak.alasan}). Pasien tidak dicari, appointment tidak dibuat.`);
    return {
      status: 'TIDAK_TERSEDIA',
      note: `Jadwal dokter ini tidak tersedia di website (${layak.alasan}). Booking tidak diproses ke AFYA.`,
    };
  }
  if (!layak.eligible) {
    log(branch.code, `Booking ${id} -> ARAHKAN_MOBILE_JKN (${layak.alasan}). Pasien tidak dicari, appointment tidak dibuat.`);
    return {
      status: 'ARAHKAN_MOBILE_JKN',
      note: `Bukan jadwal Padma dokter spesialis (${layak.alasan}). Pasien diarahkan booking melalui aplikasi Mobile JKN.`,
    };
  }
  // GERBANG VERIFIKASI PASIEN (perintah user 6 Des 2026) — diperiksa
  // SETELAH gerbang kanal, SEBELUM eksekusi apa pun ke AFYA (termasuk
  // simulasi DRY_RUN): booking hanya boleh dieksekusi bila pasien sudah
  // mengecek datanya di website DAN mengonfirmasi "Ya, ini data saya"
  // (verifikasi terkait berstatus KONFIRMASI dengan NIK / No. RM sama).
  // Belum terkonfirmasi BUKAN error: status DITAHAN_VERIFIKASI, booking
  // menunggu pasien — TIDAK dicari, TIDAK dibuatkan appointment.
  const gerbang = gerbangVerifikasiBooking(booking);
  if (!gerbang.lolos) {
    log(branch.code, `Booking ${id} -> DITAHAN_VERIFIKASI (${gerbang.alasan}). Menunggu konfirmasi pasien.`);
    return {
      status: 'DITAHAN_VERIFIKASI',
      note: `Menunggu pasien memverifikasi & mengonfirmasi datanya di website (${gerbang.alasan}).`,
    };
  }
  if (DRY_RUN) {
    log(branch.code, `[DRY_RUN] Simulasi booking ${id}: cari NIK pasien -> verifikasi -> cek dobel -> buat appointment (dokter: ${booking.dokter}, tanggal: ${booking.tanggalRencana}). TIDAK ada klik simpan.`);
    return { status: 'DITAHAN', note: 'DRY_RUN: simulasi saja, belum diproses ke AFYA.' };
  }

  // 1) Verifikasi pasien by NIK
  const found = await searchPatientByNik(page, branch, booking.nik);
  if (found.length === 0) {
    return { status: 'TIDAK_DITEMUKAN', note: 'NIK tidak ditemukan di AFYA. Pasien diarahkan registrasi dulu via petugas (worker tidak membuat pasien baru).' };
  }
  if (found.length > 1) {
    return { status: 'DITAHAN', note: `Ditemukan ${found.length} data dengan NIK sama — ambigu, naik ke petugas.` };
  }
  const pasien = found[0];
  if (!nameSimilar(pasien.patientName, booking.namaPasien)) {
    return { status: 'DITAHAN', note: 'NIK cocok tetapi nama sangat berbeda dari isian booking — naik ke petugas.' };
  }
  // Silang dengan verifikasi pasien: bila verifikasi terkonfirmasi membawa
  // No. RM, No. RM hasil pencarian NIK sekarang WAJIB sama. Beda = data
  // berubah / tidak konsisten -> tahan ke petugas, jangan buat appointment.
  if (booking.verifikasiNoRm && String(booking.verifikasiNoRm).trim().toUpperCase() !==
      String(pasien.medicalRecordNo || '').trim().toUpperCase()) {
    return { status: 'DITAHAN', note: 'No. RM hasil verifikasi pasien berbeda dengan hasil pencarian NIK saat eksekusi — naik ke petugas.' };
  }
  const mrNo = pasien.medicalRecordNo;
  log(branch.code, `Booking ${id}: TERVERIFIKASI (No RM ditemukan, nama cocok).`);

  // 2) Anti-dobel di Appointment List
  const existing = await checkAppointmentExists(page, branch, booking, mrNo);
  if (existing.exists) {
    return { status: 'TERBOOKING', medicalRecordNo: mrNo, bookingCode: existing.bookingCode, note: 'Appointment sudah ada sebelumnya (anti-dobel) — tidak dibuat ulang.' };
  }

  // 3) Buat appointment
  await createAppointment(page, branch, booking, mrNo);

  // 4) Ambil Booking Code
  const after = await checkAppointmentExists(page, branch, booking, mrNo);
  return {
    status: 'TERBOOKING', medicalRecordNo: mrNo,
    bookingCode: after.bookingCode || '',
    note: after.exists ? 'Appointment dibuat & Booking Code terbaca.' : 'Appointment dibuat; Booking Code belum terbaca dari Appointment List (cek manual).',
  };
}

async function runModeBooking(page, branch, versionChanged) {
  if (versionChanged) {
    logWarn(branch.code, 'Mode booking DITAHAN: versi AFYA berubah dari state terakhir. Periksa perubahan AFYA, uji selector, lalu perbarui state.json (afyaVersion) secara manual untuk membuka kembali mode booking.');
    await trackEvent(branch, 'booking_ditahan_versi', { alasan: 'afya_version_changed' });
    return { processed: 0, ditahanVersi: true };
  }
  const res = await postBackend(branch, { action: 'adminBookingQueue', branch: branch.code });
  const queue = (res.data && res.data.queue) || res.queue || [];
  log(branch.code, `Antrean booking BARU dari backend: ${queue.length}. Diproses maks ${MAX_PER_RUN}, DRY_RUN=${DRY_RUN ? '1 (simulasi)' : '0 (LIVE)'}.`);
  const summary = { processed: 0, TERVERIFIKASI: 0, TERBOOKING: 0, TIDAK_DITEMUKAN: 0, DITAHAN: 0, ARAHKAN_MOBILE_JKN: 0, TIDAK_TERSEDIA: 0, DITAHAN_VERIFIKASI: 0, ERROR: 0 };
  for (const booking of queue.slice(0, MAX_PER_RUN)) {
    try {
      const hasil = await processBooking(page, branch, booking);
      await postBackend(branch, {
        action: 'bookingResult', branch: branch.code, id: booking.id,
        status: hasil.status, medicalRecordNo: hasil.medicalRecordNo || '',
        bookingCode: hasil.bookingCode || '', note: hasil.note || '',
      });
      summary.processed++;
      if (summary[hasil.status] !== undefined) summary[hasil.status]++;
      log(branch.code, `Booking ${booking.id} -> ${hasil.status}. ${hasil.note || ''}`);
    } catch (e) {
      summary.processed++; summary.ERROR++;
      log(branch.code, `Booking ${booking.id} ERROR: ${e.message}`);
      try {
        await postBackend(branch, {
          action: 'bookingResult', branch: branch.code, id: booking.id,
          status: 'DITAHAN', medicalRecordNo: '', bookingCode: '',
          note: 'Worker error: ' + e.message.slice(0, 300),
        });
      } catch (_) {}
    }
    if (DELAY_MS > 0) await sleep(DELAY_MS);
  }
  await trackEvent(branch, 'booking_run', summary, { label: 'mode=booking', value: summary.processed });
  return summary;
}

/* ------------------------------------------------------------------ */
/*  MAIN                                                               */
/* ------------------------------------------------------------------ */

async function main() {
  const args = process.argv.slice(2);
  const modeArg = (args.find(a => a.startsWith('--mode=')) || '').split('=')[1];
  const branchArg = (args.find(a => a.startsWith('--branch=')) || '').split('=')[1];
  if (!['jadwal', 'booking', 'verifikasi', 'semua'].includes(modeArg)) {
    console.error('Pemakaian: node afya-sync-worker.js --mode=jadwal|verifikasi|booking|semua [--branch=KODE]');
    process.exit(2);
  }
  const branches = loadBranches().filter(b => !branchArg || b.code === branchArg);
  if (!branches.length) { console.error('Tidak ada cabang yang cocok.'); process.exit(2); }

  let browser;
  try {
    browser = await chromium.launch({ headless: HEADLESS });
    for (const branch of branches) {
      const page = await browser.newPage({ acceptDownloads: true });
      try {
        // --- Login (maks 1x; gagal = berhenti total untuk cabang ini) ---
        let version;
        try {
          version = await loginAfya(page, branch);
        } catch (e) {
          log(branch.code, `BERHENTI: ${e.message}`);
          await trackEvent(branch, 'afya_login_failed', { pesan: e.message.slice(0, 200) });
          continue;
        }
        // --- Penjaga versi AFYA ---
        const state = loadState(branch.code);
        const versionChanged = Boolean(state.afyaVersion && version && state.afyaVersion !== version);
        if (versionChanged) {
          logWarn(branch.code, `============================================================`);
          logWarn(branch.code, `VERSI AFYA BERUBAH: ${state.afyaVersion} -> ${version}.`);
          logWarn(branch.code, `Mode BOOKING (tulis) DITAHAN. Mode JADWAL (baca) tetap jalan.`);
          logWarn(branch.code, `Periksa selector di afya-sync-worker.js, uji DRY_RUN, lalu`);
          logWarn(branch.code, `perbarui "afyaVersion" di data/${branch.code}/state.json.`);
          logWarn(branch.code, `============================================================`);
          await trackEvent(branch, 'afya_version_changed', { dari: state.afyaVersion, ke: version });
        }
        if (!state.afyaVersion && version) { state.afyaVersion = version; }
        state.lastRunAt = new Date().toISOString();
        state.lastMode = modeArg;
        saveState(branch.code, state);

        // --- Jalankan mode ---
        // Mode "semua": jadwal -> verifikasi -> booking. Verifikasi
        // (BACA) tetap jalan walau versi AFYA berubah; hanya booking
        // (TULIS) yang ditahan penjaga versi di runModeBooking.
        if (modeArg === 'jadwal' || modeArg === 'semua') {
          const r = await runModeJadwal(page, branch, version);
          log(branch.code, `RINGKASAN jadwal: ${r.doctors} baris dokter, ${r.statuses} status, ${r.changes} perubahan permanen.`);
        }
        if (modeArg === 'verifikasi' || modeArg === 'semua') {
          const v = await runModeVerifikasi(page, branch);
          log(branch.code, `RINGKASAN verifikasi: diproses ${v.processed || 0} — DITEMUKAN ${v.DITEMUKAN || 0}, TIDAK_DITEMUKAN ${v.TIDAK_DITEMUKAN || 0}, TIDAK_COCOK ${v.TIDAK_COCOK || 0}, ERROR ${v.ERROR || 0}.`);
        }
        if (modeArg === 'booking' || modeArg === 'semua') {
          const s = await runModeBooking(page, branch, versionChanged);
          log(branch.code, `RINGKASAN booking: diproses ${s.processed || 0} — TERBOOKING ${s.TERBOOKING || 0}, TIDAK_DITEMUKAN ${s.TIDAK_DITEMUKAN || 0}, DITAHAN ${s.DITAHAN || 0}, ARAHKAN_MOBILE_JKN ${s.ARAHKAN_MOBILE_JKN || 0}, TIDAK_TERSEDIA ${s.TIDAK_TERSEDIA || 0}, DITAHAN_VERIFIKASI ${s.DITAHAN_VERIFIKASI || 0}, ERROR ${s.ERROR || 0}.`);
        }
      } catch (e) {
        log(branch.code, `ERROR run cabang: ${e.message}`);
      } finally {
        await logoutAfya(page, branch);
        await page.close().catch(() => {});
      }
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

if (require.main === module) {
  main().catch(e => { console.error('FATAL:', e.message); process.exit(1); });
}

module.exports = { transformDoctors, buildStatuses, diffRegular, normalizeDateCell, timeToWeb, nameSimilar, pickRowDate, pickRowEndDate, parseXlsx, isKlinikPadma, isSpesialis, kanalBaris, bookingEligibleFor, cekKelayakanBooking, processBooking, BUKAN_SPESIALIS, KLINIK_BUKAN_SPESIALIS, SEMBUNYIKAN_SPESIALISASI, isTersembunyi, hitungDisembunyikan, validasiKunciVerifikasi, pilihKategoriPencarian, nilaiVerifikasi, cocokSatuKunci, normHp, hpSama, maskNama, maskNoRm, maskTglLahir, buatHasilMasked, gerbangVerifikasiBooking, ekstrakKandidatDariSel, processVerifikasi };
