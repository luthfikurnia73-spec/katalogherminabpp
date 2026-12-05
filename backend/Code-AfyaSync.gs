/* ============================================================================
 *  Code-AfyaSync.gs — Modul TAMBAHAN Sinkronisasi AFYA untuk Katalog Hermina
 * ============================================================================
 *  File ini BUKAN pengganti Code.gs. Tempel SELURUH isi file ini di bagian
 *  bawah Code.gs Anda (satu proyek Apps Script yang sama), lalu lakukan
 *  3 langkah penggabungan di bawah. Helper Code.gs yang dipakai ulang:
 *  ss_(), json_(), fail_(), clean_(), now_(), today_(), dstr_().
 *
 *  ------------------------------------------------------------------------
 *  LANGKAH 1 — Tambahkan 5 entri ini ke konstanta SCHEMA di Code.gs
 *  (agar getSheet_() membuat sheet + header otomatis):
 *
 *    JadwalAFYA:    ['branch','doctorName','specialization','clinic','spesialisasiKey','day','schedule','payer','maxSlotAll','maxSlotBpjs','durationPerSlot','updatedAt'],
 *    StatusJadwal:  ['branch','doctorName','clinic','date','status','keterangan','berlakuMulai','berlakuSampai','updatedAt'],
 *    AntreanBooking:['id','timestamp','branch','namaPasien','nik','tglLahir','noHp','alamat','dokter','spesialisasi','clinic','tanggalRencana','jamSlot','penjaminan','petugasWa','status','medicalRecordNo','bookingCode','note','processedAt','verifikasiId'],
 *    Verifikasi:    ['id','timestamp','branch','nik','noRm','nama','tglLahir','noHp','status','hasilMasked','bookingId','updatedAt'],
 *    Statistik:     ['timestamp','branch','event','category','label','value','meta'],
 *
 *  (Modul ini juga punya helper afyaSheet_() sendiri sebagai pengaman:
 *   sheet tetap dibuat dengan header yang benar walau SCHEMA belum ditambah.)
 *
 *  LANGKAH 2 — Tambahkan case berikut ke switch di doPost(e) Code.gs,
 *  SEBELUM "default:" :
 *
 *      case 'syncJadwalAfya':       return handleSyncJadwalAfya_(data);
 *      case 'submitBookingAfya':    return handleSubmitBookingAfya_(data);
 *      case 'adminBookingQueue':    return handleAdminBookingQueue_(data);
 *      case 'bookingResult':        return handleBookingResult_(data);
 *      case 'trackEvent':           return handleTrackEvent_(data);
 *      case 'submitVerifikasi':     return handleSubmitVerifikasi_(data);
 *      case 'adminVerifikasiQueue':return handleAdminVerifikasiQueue_(data);
 *      case 'verifikasiResult':     return handleVerifikasiResult_(data);
 *      case 'konfirmasiVerifikasi':return handleKonfirmasiVerifikasi_(data);
 *
 *  LANGKAH 3 — Tambahkan case berikut ke switch di doGet(e) Code.gs:
 *
 *      case 'getJadwalAfya':        return handleGetJadwalAfya_(e);
 *      case 'getVerifikasiStatus':  return handleGetVerifikasiStatus_(e);
 *
 *  LANGKAH 4 — Set Script Property: Project Settings > Script Properties >
 *  tambah  WORKER_KEY = <kunci rahasia bebas, samakan dengan env BACKEND_KEY
 *  di server worker>. Lalu Deploy > Manage deployments > Edit > New version.
 * ============================================================================
 */

/* ---------- Skema sheet modul AFYA (cermin SCHEMA di atas) ---------- */
const AFYA_SCHEMA_ = {
  JadwalAFYA:    ['branch', 'doctorName', 'specialization', 'clinic', 'spesialisasiKey', 'day', 'schedule', 'payer', 'maxSlotAll', 'maxSlotBpjs', 'durationPerSlot', 'updatedAt'],
  StatusJadwal:  ['branch', 'doctorName', 'clinic', 'date', 'status', 'keterangan', 'berlakuMulai', 'berlakuSampai', 'updatedAt'],
  AntreanBooking:['id', 'timestamp', 'branch', 'namaPasien', 'nik', 'tglLahir', 'noHp', 'alamat', 'dokter', 'spesialisasi', 'clinic', 'tanggalRencana', 'jamSlot', 'penjaminan', 'petugasWa', 'status', 'medicalRecordNo', 'bookingCode', 'note', 'processedAt', 'verifikasiId'],
  Verifikasi:    ['id', 'timestamp', 'branch', 'nik', 'noRm', 'nama', 'tglLahir', 'noHp', 'status', 'hasilMasked', 'bookingId', 'updatedAt'],
  Statistik:     ['timestamp', 'branch', 'event', 'category', 'label', 'value', 'meta']
};

/* ---------- Aturan kanal & tampilan (perintah FINAL user 6 Des 2026) ----------
 * Tiga kelompok jadwal:
 *  1) PADMA — booking website: klinik berlabel "Padma" + dokter spesialis
 *     (Dokter Gigi Umum TERMASUK boleh booking) + Non BPJS.
 *  2) MOBILE_JKN — tampil sebagai info, booking diarahkan ke Mobile JKN
 *     (Kamala / tanpa label Padma / BPJS / dll).
 *  3) TIDAK DITAMPILKAN — Dokter Umum & Fisioterapis: jadwalnya tidak
 *     tampil di website sama sekali; bookingnya dicatat TIDAK_TERSEDIA.
 * Konstanta di bawah adalah CERMIN dari BUKAN_SPESIALIS,
 * KLINIK_BUKAN_SPESIALIS & SEMBUNYIKAN_SPESIALISASI di worker
 * (afya-sync-worker.js) — bila daftarnya disesuaikan, ubah di semua
 * tempat agar gerbang backend, worker & web tidak berbeda.
 * CATATAN: "dokter gigi umum" SENGAJA tidak ada di AFYA_BUKAN_SPESIALIS_
 * karena Dokter Gigi Umum BOLEH booking di website (aturan Padma tetap). */
const AFYA_BUKAN_SPESIALIS_ = ['dokter umum', 'umum', 'kedokteran umum', 'general practitioner'];
const AFYA_KLINIK_BUKAN_SPESIALIS_ = ['igd', 'mcu', 'klinik umum'];
const AFYA_SEMBUNYIKAN_SPESIALISASI_ = ['dokter umum', 'umum', 'kedokteran umum', 'general practitioner',
  'fisioterapis', 'fisioterapi', 'physiotherapist', 'physiotherapy'];

/** true bila spesialisasi disembunyikan dari website (Dokter Umum / Fisioterapis). */
function afyaTersembunyi_(spesialisasi) {
  return AFYA_SEMBUNYIKAN_SPESIALISASI_.indexOf(String(spesialisasi || '').trim().toLowerCase()) >= 0;
}

/** true bila booking boleh diproses web: klinik Padma + spesialisasi spesialis. */
function afyaBookingEligible_(clinic, spesialisasi) {
  const klinik = String(clinic || '').toLowerCase();
  const spec = String(spesialisasi || '').trim().toLowerCase();
  if (!/padma/.test(klinik)) return false;               // wajib berlabel Padma
  if (!spec) return false;
  if (AFYA_BUKAN_SPESIALIS_.indexOf(spec) >= 0) return false;
  for (let i = 0; i < AFYA_KLINIK_BUKAN_SPESIALIS_.length; i++) {
    if (klinik.indexOf(AFYA_KLINIK_BUKAN_SPESIALIS_[i]) >= 0) return false;
  }
  return true;
}

/**
 * Ambil sheet modul AFYA; buat + isi header bila belum ada.
 * Sengaja TIDAK bergantung penuh pada getSheet_()/SCHEMA Code.gs supaya
 * modul ini langsung jalan walau Langkah 1 belum dilakukan.
 */
function afyaSheet_(name) {
  const ss = ss_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(AFYA_SCHEMA_[name]);
    return sh;
  }
  if (sh.getLastRow() === 0) sh.appendRow(AFYA_SCHEMA_[name]);
  return sh;
}

/** Baca semua baris sheet menjadi array objek {header: nilai}. */
function afyaObjects_(name) {
  const sh = afyaSheet_(name);
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return { sh: sh, hdr: AFYA_SCHEMA_[name], rows: [] };
  const hdr = values[0].map(String);
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const o = { _row: i + 1 }; // nomor baris fisik (untuk update)
    hdr.forEach(function (h, c) { o[h] = values[i][c]; });
    rows.push(o);
  }
  return { sh: sh, hdr: hdr, rows: rows };
}

/** Cek kunci worker. Kembalikan true bila cocok. */
function afyaCheckKey_(data) {
  const expected = PropertiesService.getScriptProperties().getProperty('WORKER_KEY');
  return !!expected && !!data && String(data.key || '') === String(expected);
}

/* ============================================================================
 *  VERIFIKASI DATA OLEH PASIEN SENDIRI (perintah user 6 Des 2026)
 *  Pasien mencari datanya SEBELUM appointment dengan No. RM (MRN), NIK,
 *  Nama, Tanggal Lahir, No. HP — atau KOMBINASI-nya. Aturan kombinasi:
 *   - Minimal DUA kunci yang valid.
 *   - Bila ada NIK / No. RM: wajib ada >= 1 kunci pendamping
 *     (Nama / Tanggal Lahir / No. HP).
 *   - Tanpa NIK / No. RM: wajib Nama + Tanggal Lahir + No. HP (bertiga).
 *   - Satu kunci saja selalu DITOLAK (terlalu lemah, rawan menebak data
 *     orang lain).
 *  Hasil pencarian worker hanya dikembalikan ke pasien dalam bentuk
 *  TERMASK; pasien wajib menekan "Ya, ini data saya" (konfirmasiVerifikasi)
 *  sebelum booking-nya boleh dieksekusi worker ke AFYA.
 *  Fungsi validasi ini CERMIN dari validasiKunciVerifikasi() di worker
 *  dan AFYA_VERIF.validasiKunci() di web — ubah di ketiga tempat bersamaan.
 * ============================================================================ */
function afyaValidasiKunciVerifikasi_(data) {
  const d = data || {};
  const nik = String(d.nik || '').replace(/\D/g, '');
  const noRm = String(d.noRm || d.noRM || d.medicalRecordNo || '').trim();
  const nama = String(d.nama || d.namaPasien || '').trim();
  const tglLahir = dstr_(d.tglLahir || '');
  const noHp = String(d.noHp || '').replace(/[\s-]/g, '');
  const kunci = {
    nik: /^\d{16}$/.test(nik) ? nik : '',
    noRm: noRm.length >= 3 ? noRm : '',
    nama: nama.replace(/[^a-zA-Z\s.'-]/g, '').trim().length >= 3 ? nama : '',
    tglLahir: /^\d{4}-\d{2}-\d{2}$/.test(tglLahir) && tglLahir <= today_() ? tglLahir : '',
    noHp: /^(\+?62|0)8\d{7,13}$/.test(noHp) ? noHp : ''
  };
  const jumlah = ['nik', 'noRm', 'nama', 'tglLahir', 'noHp']
    .filter(function (k) { return !!kunci[k]; }).length;
  const punyaUtama = !!(kunci.nik || kunci.noRm);
  const pendamping = ['nama', 'tglLahir', 'noHp'].filter(function (k) { return !!kunci[k]; }).length;
  if (jumlah < 2) return { ok: false, kunci: kunci, error: 'Isi minimal DUA data untuk pencarian (mis. NIK + tanggal lahir). Satu data saja tidak cukup demi keamanan data Anda.' };
  if (punyaUtama && pendamping < 1) return { ok: false, kunci: kunci, error: 'Tambahkan satu data pendamping: tanggal lahir, nomor HP, atau nama.' };
  if (!punyaUtama && !(kunci.nama && kunci.tglLahir && kunci.noHp)) {
    return { ok: false, kunci: kunci, error: 'Tanpa NIK / No. Rekam Medis, pencarian wajib memakai Nama + Tanggal Lahir + No. HP sekaligus.' };
  }
  return { ok: true, kunci: kunci, error: '' };
}

/** Cari satu baris Verifikasi berdasarkan id. Kembalikan objek afyaObjects_ + row (atau null). */
function afyaFindVerifikasi_(id) {
  const pack = afyaObjects_('Verifikasi');
  const row = pack.rows.filter(function (r) { return String(r.id) === String(id); })[0];
  return row ? { pack: pack, row: row } : null;
}

/** Catat satu baris ke sheet Statistik. Tidak pernah melempar error. */
function afyaStat_(branch, event, category, label, value, meta) {
  try {
    afyaSheet_('Statistik').appendRow([
      now_(), clean_(branch || 'BPP', 10), clean_(event, 60), clean_(category || '', 40),
      clean_(label || '', 200), (value === undefined || value === null) ? '' : value,
      clean_(typeof meta === 'string' ? meta : JSON.stringify(meta || {}), 900)
    ]);
  } catch (e) { /* statistik tidak boleh menggagalkan proses utama */ }
}

/* ============================================================================
 *  1) syncJadwalAfya — worker mengirim hasil sinkron jadwal dari AFYA.
 *     Isi JadwalAFYA & StatusJadwal untuk branch tsb DIGANTI TOTAL
 *     (replace) setiap sync, agar web selalu membaca keadaan terakhir AFYA.
 * ============================================================================ */
function handleSyncJadwalAfya_(data) {
  if (!afyaCheckKey_(data)) return fail_('Kunci worker salah (WORKER_KEY).');
  const payload = data.payload || {};
  const branch = clean_(data.branch || payload.branch || 'BPP', 10);
  const doctors = Array.isArray(payload.doctors) ? payload.doctors : [];
  const statuses = Array.isArray(payload.statuses) ? payload.statuses : [];
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // --- JadwalAFYA: hapus baris branch ini, tulis ulang ---
    let pack = afyaObjects_('JadwalAFYA');
    for (let i = pack.rows.length - 1; i >= 0; i--) {
      if (String(pack.rows[i].branch) === branch) pack.sh.deleteRow(pack.rows[i]._row);
    }
    if (doctors.length) {
      const rows = doctors.map(function (d) {
        return [branch, clean_(d.name, 120), clean_(d.specialization, 120), clean_(d.clinic, 120),
          clean_(d.spesialisasiKey, 20), clean_(d.day, 15), clean_(d.schedule, 30), clean_(d.payer, 15),
          Number(d.maxSlotAll) || 0, Number(d.maxSlotBpjs) || 0, clean_(d.durationPerSlot, 10), now_()];
      });
      pack.sh.getRange(pack.sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
    // --- StatusJadwal: sama, replace per branch ---
    pack = afyaObjects_('StatusJadwal');
    for (let i = pack.rows.length - 1; i >= 0; i--) {
      if (String(pack.rows[i].branch) === branch) pack.sh.deleteRow(pack.rows[i]._row);
    }
    if (statuses.length) {
      const rows = statuses.map(function (s) {
        return [branch, clean_(s.doctorName, 120), clean_(s.clinic, 120), dstr_(s.date),
          clean_(s.status, 30), clean_(s.keterangan, 600), dstr_(s.berlakuMulai), dstr_(s.berlakuSampai), now_()];
      });
      pack.sh.getRange(pack.sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    }
  } finally { lock.releaseLock(); }

  afyaStat_(branch, 'jadwal_sync', 'worker', 'syncJadwalAfya', doctors.length, {
    jumlahDokter: doctors.length, jumlahStatus: statuses.length,
    jumlahPerubahan: Array.isArray(payload.changes) ? payload.changes.length : 0,
    afyaVersion: payload.afyaVersion || '', generatedAt: payload.generatedAt || ''
  });
  return json_({ success: true, data: { branch: branch, doctors: doctors.length, statuses: statuses.length } });
}

/* ============================================================================
 *  2) getJadwalAfya (doGet) — dibaca web katalog untuk menampilkan jadwal
 *     + badge status (praktek / berubah sementara / tidak praktek).
 *     URL: <API_URL>?action=getJadwalAfya&branch=BPP
 * ============================================================================ */
function handleGetJadwalAfya_(e) {
  const branch = clean_((e && e.parameter && e.parameter.branch) || 'BPP', 10);
  const jd = afyaObjects_('JadwalAFYA').rows
    .filter(function (r) { return String(r.branch) === branch; })
    .map(function (r) {
      return {
        name: r.doctorName, specialization: r.specialization, clinic: r.clinic,
        spesialisasiKey: r.spesialisasiKey, day: r.day, schedule: r.schedule, payer: r.payer,
        maxSlotAll: r.maxSlotAll, maxSlotBpjs: r.maxSlotBpjs, durationPerSlot: r.durationPerSlot
      };
    });
  const st = afyaObjects_('StatusJadwal').rows
    .filter(function (r) { return String(r.branch) === branch; })
    .map(function (r) {
      return {
        doctorName: r.doctorName, clinic: r.clinic, date: dstr_(r.date), status: r.status,
        keterangan: r.keterangan, berlakuMulai: dstr_(r.berlakuMulai), berlakuSampai: dstr_(r.berlakuSampai)
      };
    });
  const genRows = afyaObjects_('JadwalAFYA').rows.filter(function (r) { return String(r.branch) === branch; });
  const generatedAt = genRows.length ? String(genRows[0].updatedAt || '') : '';
  return json_({ success: true, data: { branch: branch, generatedAt: generatedAt, doctors: jd, statuses: st } });
}

/* ============================================================================
 *  3) submitBookingAfya — web mengirim booking pasien (dari form katalog).
 *     Booking Padma + spesialis masuk AntreanBooking berstatus BARU untuk
 *     diproses worker. Booking di luar itu DITOLAK sebagai booking web:
 *     spesialisasi tersembunyi (Dokter Umum / Fisioterapis) dicatat
 *     berstatus TIDAK_TERSEDIA; sisanya (aturan kanal FINAL 6 Des 2026)
 *     dicatat berstatus ARAHKAN_MOBILE_JKN agar terukur di statistik,
 *     pasien diarahkan ke aplikasi Mobile JKN, dan worker TIDAK akan
 *     memproses keduanya.
 *     CATATAN: endpoint ini publik (dari browser pasien) — validasi ketat,
 *     dan TIDAK ada data pasien yang dikembalikan selain id antrean sendiri.
 * ============================================================================ */
function handleSubmitBookingAfya_(data) {
  const branch = clean_(data.branch || 'BPP', 10);
  const nama = clean_(data.namaPasien, 120);
  const nik = String(data.nik || '').replace(/\D/g, '');
  const tglLahir = dstr_(data.tglLahir || '');
  const noHp = String(data.noHp || '').replace(/[\s-]/g, '');
  const dokter = clean_(data.dokter, 120);
  const tanggal = dstr_(data.tanggalRencana || '');

  if (!nama) return fail_('Nama pasien wajib diisi.');
  if (!/^\d{16}$/.test(nik)) return fail_('NIK harus 16 digit angka.');
  if (!tglLahir) return fail_('Tanggal lahir wajib diisi.');
  if (!/^(\+?62|0)8\d{7,13}$/.test(noHp)) return fail_('Nomor HP tidak valid (awali 08 atau 62).');
  if (!dokter) return fail_('Dokter tujuan wajib dipilih.');
  if (!tanggal) return fail_('Tanggal rencana berobat wajib diisi.');
  if (tanggal < today_()) return fail_('Tanggal rencana sudah lewat.');

  // --- GERBANG TAMPILAN & KANAL (aturan FINAL user 6 Des 2026) ---
  // (0) Spesialisasi tersembunyi (Dokter Umum / Fisioterapis): jadwalnya
  //     tidak tampil di website — booking dicatat TIDAK_TERSEDIA.
  // (1) Hanya jadwal PADMA + dokter spesialis (termasuk Dokter Gigi
  //     Umum) yang boleh booking via website. Di luar itu: tetap dicatat
  //     (status ARAHKAN_MOBILE_JKN, TIDAK masuk antrean proses worker)
  //     + tercatat di Statistik, pasien diarahkan ke aplikasi Mobile JKN.
  const clinicIn = clean_(data.clinic, 120);
  const specIn = clean_(data.spesialisasi, 120);
  const id = 'BK-' + branch + '-' + Date.now() + '-' + Math.floor(Math.random() * 1000000);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (afyaTersembunyi_(specIn)) {
      afyaSheet_('AntreanBooking').appendRow([
        id, now_(), branch, nama, nik, tglLahir, noHp, clean_(data.alamat, 300), dokter,
        specIn, clinicIn, tanggal, clean_(data.jamSlot, 20),
        clean_(data.penjaminan, 40), clean_(data.petugasWa, 60), 'TIDAK_TERSEDIA', '',
        '', 'Jadwal dokter ini tidak tersedia di website (Dokter Umum / Fisioterapis tidak ditampilkan).', '', ''
      ]);
      afyaStat_(branch, 'booking_ditolak_tidak_tersedia', 'booking', dokter, 1,
        { id: id, clinic: clinicIn, spesialisasi: specIn, tanggalRencana: tanggal });
      return json_({
        success: false, tidakTersedia: true,
        message: 'Jadwal dokter ini tidak tersedia di website.',
        data: { id: id, status: 'TIDAK_TERSEDIA' }
      });
    }
    if (!afyaBookingEligible_(clinicIn, specIn)) {
      afyaSheet_('AntreanBooking').appendRow([
        id, now_(), branch, nama, nik, tglLahir, noHp, clean_(data.alamat, 300), dokter,
        specIn, clinicIn, tanggal, clean_(data.jamSlot, 20),
        clean_(data.penjaminan, 40), clean_(data.petugasWa, 60), 'ARAHKAN_MOBILE_JKN', '',
        '', 'Bukan jadwal Padma dokter spesialis — diarahkan ke Mobile JKN.', '', ''
      ]);
      afyaStat_(branch, 'booking_diarahkan_mobile_jkn', 'booking', dokter, 1,
        { id: id, clinic: clinicIn, spesialisasi: specIn, tanggalRencana: tanggal });
      return json_({
        success: false, diarahkan: 'MOBILE_JKN',
        message: 'Jadwal ini dilayani melalui Mobile JKN',
        data: { id: id, status: 'ARAHKAN_MOBILE_JKN' }
      });
    }
    // Verifikasi pasien (opsional): bila pasien sudah verifikasi & konfirmasi
    // datanya di website, web mengirim verifikasiId. Tautannya disimpan apa
    // adanya; keputusan akhir ada di worker (adminBookingQueue menyertakan
    // status verifikasinya, dan worker hanya mengeksekusi booking yang
    // verifikasinya KONFIRMASI dengan NIK yang sama).
    const verifikasiId = clean_(data.verifikasiId || '', 40);
    afyaSheet_('AntreanBooking').appendRow([
      id, now_(), branch, nama, nik, tglLahir, noHp, clean_(data.alamat, 300), dokter,
      specIn, clinicIn, tanggal, clean_(data.jamSlot, 20),
      clean_(data.penjaminan, 40), clean_(data.petugasWa, 60), 'BARU', '', '', '', '', verifikasiId
    ]);
    if (verifikasiId) {
      const vf = afyaFindVerifikasi_(verifikasiId);
      if (vf) {
        const setB = function (col, val) {
          const c = vf.pack.hdr.indexOf(col);
          if (c >= 0) vf.pack.sh.getRange(vf.row._row, c + 1).setValue(val);
        };
        setB('bookingId', id);
        setB('updatedAt', now_());
      }
    }
  } finally { lock.releaseLock(); }

  afyaStat_(branch, 'booking_submit', 'booking', dokter, 1, { id: id, tanggalRencana: tanggal, penjaminan: data.penjaminan || '', verifikasiId: data.verifikasiId || '' });
  return json_({ success: true, data: { id: id, status: 'BARU' } });
}

/* ============================================================================
 *  4) adminBookingQueue — worker mengambil antrean status BARU (per branch).
 *     Wajib kunci worker. Maksimal 50 per panggilan.
 * ============================================================================ */
function handleAdminBookingQueue_(data) {
  if (!afyaCheckKey_(data)) return fail_('Kunci worker salah (WORKER_KEY).');
  const branch = clean_(data.branch || 'BPP', 10);
  // Peta verifikasi untuk gerbang worker: booking hanya boleh dieksekusi
  // bila verifikasi terkait berstatus KONFIRMASI dan NIK / No. RM-nya sama.
  const verifById = {};
  afyaObjects_('Verifikasi').rows.forEach(function (v) {
    verifById[String(v.id)] = {
      status: String(v.status || ''),
      nik: String(v.nik || ''), noRm: String(v.noRm || ''), nama: String(v.nama || '')
    };
  });
  const queue = afyaObjects_('AntreanBooking').rows
    .filter(function (r) { return String(r.branch) === branch && String(r.status) === 'BARU'; })
    .slice(0, 50)
    .map(function (r) {
      const vf = verifById[String(r.verifikasiId || '')] || null;
      return {
        id: r.id, timestamp: String(r.timestamp || ''), branch: r.branch,
        namaPasien: r.namaPasien, nik: String(r.nik || ''), tglLahir: dstr_(r.tglLahir),
        noHp: String(r.noHp || ''), alamat: r.alamat, dokter: r.dokter, spesialisasi: r.spesialisasi,
        clinic: r.clinic, tanggalRencana: dstr_(r.tanggalRencana), jamSlot: r.jamSlot,
        penjaminan: r.penjaminan, petugasWa: r.petugasWa, status: r.status,
        verifikasiId: String(r.verifikasiId || ''),
        statusVerifikasi: vf ? vf.status : '',
        verifikasiNik: vf ? vf.nik : '',
        verifikasiNoRm: vf ? vf.noRm : '',
        verifikasiNama: vf ? vf.nama : ''
      };
    });
  return json_({ success: true, data: { branch: branch, queue: queue } });
}

/* ============================================================================
 *  5) bookingResult — worker melaporkan hasil proses satu booking:
 *     status TERVERIFIKASI / TERBOOKING / TIDAK_DITEMUKAN / DITAHAN /
 *     ARAHKAN_MOBILE_JKN (gerbang kanal worker: bukan Padma / bukan
 *     spesialis — pasien tidak dicari, appointment tidak dibuat) /
 *     TIDAK_TERSEDIA (gerbang tampilan worker: spesialisasi tersembunyi
 *     Dokter Umum / Fisioterapis — pasien tidak dicari, appointment
 *     tidak dibuat) /
 *     DITAHAN_VERIFIKASI (gerbang verifikasi: booking belum punya
 *     verifikasi pasien berstatus KONFIRMASI — BUKAN error, booking
 *     menunggu pasien mengecek & mengonfirmasi datanya di website;
 *     tercatat di Statistik sebagai event booking_ditahan_verifikasi).
 * ============================================================================ */
function handleBookingResult_(data) {
  if (!afyaCheckKey_(data)) return fail_('Kunci worker salah (WORKER_KEY).');
  const id = clean_(data.id, 40);
  const status = clean_(data.status, 30).toUpperCase();
  const allowed = ['TERVERIFIKASI', 'TERBOOKING', 'TIDAK_DITEMUKAN', 'DITAHAN', 'ARAHKAN_MOBILE_JKN', 'TIDAK_TERSEDIA', 'DITAHAN_VERIFIKASI'];
  if (!id) return fail_('id booking wajib diisi.');
  if (allowed.indexOf(status) < 0) return fail_('Status tidak dikenal: ' + status);

  const pack = afyaObjects_('AntreanBooking');
  const hdr = pack.hdr;
  const row = pack.rows.filter(function (r) { return String(r.id) === id; })[0];
  if (!row) return fail_('Booking tidak ditemukan: ' + id);

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const set = function (col, val) {
      const c = hdr.indexOf(col);
      if (c >= 0) pack.sh.getRange(row._row, c + 1).setValue(val);
    };
    set('status', status);
    set('medicalRecordNo', clean_(data.medicalRecordNo, 40));
    set('bookingCode', clean_(data.bookingCode, 40));
    set('note', clean_(data.note, 600));
    set('processedAt', now_());
  } finally { lock.releaseLock(); }

  afyaStat_(clean_(data.branch || row.branch || 'BPP', 10), 'booking_' + status.toLowerCase(), 'booking',
    clean_(row.dokter, 120), 1, { id: id, bookingCode: data.bookingCode || '' });
  return json_({ success: true, data: { id: id, status: status } });
}

/* ============================================================================
 *  6) trackEvent — pencatat statistik aktivitas web katalog (semua cabang).
 *     Dipakai web (page_view, doctor_click, search, booking_click_wa,
 *     telemedicine_click, ambulance_click, paket_click, dll) dan worker
 *     (jadwal_sync, booking_run, afya_version_changed, afya_login_failed).
 *     Endpoint publik untuk event web: nilai dibersihkan & dibatasi panjang.
 * ============================================================================ */
function handleTrackEvent_(data) {
  const branch = clean_(data.branch || 'BPP', 10);
  const event = clean_(data.event || 'event', 60);
  afyaStat_(branch, event, clean_(data.category || 'web', 40), clean_(data.label || '', 200),
    (data.value === undefined || data.value === null || data.value === '') ? '' : Number(data.value) || data.value,
    data.meta || {});
  return json_({ success: true });
}

/* ============================================================================
 *  7) submitVerifikasi — pasien di website meminta pencarian datanya
 *     (form "Cek Data Saya"). Endpoint publik: divalidasi ketat dengan
 *     aturan kombinasi kunci (lihat afyaValidasiKunciVerifikasi_).
 *     Permintaan dicatat ke sheet Verifikasi berstatus PENDING; worker
 *     (mode verifikasi) yang benar-benar mencari ke AFYA. Balasan HANYA
 *     berisi verifikasiId + status — tidak ada data pasien sama sekali.
 * ============================================================================ */
function handleSubmitVerifikasi_(data) {
  const branch = clean_(data.branch || 'BPP', 10);
  const v = afyaValidasiKunciVerifikasi_(data);
  if (!v.ok) return fail_(v.error);
  // Sufiks acak wajib ada: dua submit dalam milidetik yang sama tidak
  // boleh menghasilkan id yang sama (id adalah kunci tautan booking).
  const id = 'VF-' + branch + '-' + Date.now() + '-' + Math.floor(Math.random() * 1000000);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    afyaSheet_('Verifikasi').appendRow([
      id, now_(), branch, v.kunci.nik, v.kunci.noRm, clean_(v.kunci.nama, 120),
      v.kunci.tglLahir, v.kunci.noHp, 'PENDING', '', clean_(data.bookingId || '', 40), now_()
    ]);
  } finally { lock.releaseLock(); }
  afyaStat_(branch, 'verifikasi_submit', 'verifikasi', '', 1, {
    id: id, kunciDipakai: ['nik', 'noRm', 'nama', 'tglLahir', 'noHp'].filter(function (k) { return !!v.kunci[k]; }).join('+')
  });
  return json_({ success: true, data: { verifikasiId: id, status: 'PENDING' } });
}

/* ============================================================================
 *  8) adminVerifikasiQueue — worker mengambil permintaan verifikasi
 *     berstatus PENDING (per branch). Wajib kunci worker, maks 50.
 *     Kunci pencarian dikirim UTUH hanya ke worker (saluran berkunci) —
 *     tidak pernah dikembalikan ke browser pasien.
 * ============================================================================ */
function handleAdminVerifikasiQueue_(data) {
  if (!afyaCheckKey_(data)) return fail_('Kunci worker salah (WORKER_KEY).');
  const branch = clean_(data.branch || 'BPP', 10);
  const queue = afyaObjects_('Verifikasi').rows
    .filter(function (r) { return String(r.branch) === branch && String(r.status) === 'PENDING'; })
    .slice(0, 50)
    .map(function (r) {
      return {
        id: r.id, timestamp: String(r.timestamp || ''), branch: r.branch,
        nik: String(r.nik || ''), noRm: String(r.noRm || ''), nama: String(r.nama || ''),
        tglLahir: dstr_(r.tglLahir), noHp: String(r.noHp || ''),
        bookingId: String(r.bookingId || '')
      };
    });
  return json_({ success: true, data: { branch: branch, queue: queue } });
}

/* ============================================================================
 *  9) verifikasiResult — worker melaporkan hasil pencarian di AFYA:
 *     DITEMUKAN / TIDAK_DITEMUKAN / TIDAK_COCOK. hasilMasked WAJIB sudah
 *     ter-mask dari worker (nama ter-mask, No. RM ter-mask, tahun lahir);
 *     handler ini MENOLAK hasilMasked yang memuat NIK 16 digit atau nomor
 *     HP utuh, sebagai pengaman ganda agar data penuh tidak pernah
 *     tersimpan untuk ditampilkan ke web.
 * ============================================================================ */
function handleVerifikasiResult_(data) {
  if (!afyaCheckKey_(data)) return fail_('Kunci worker salah (WORKER_KEY).');
  const id = clean_(data.id, 40);
  const status = clean_(data.status, 30).toUpperCase();
  if (!id) return fail_('id verifikasi wajib diisi.');
  if (['DITEMUKAN', 'TIDAK_DITEMUKAN', 'TIDAK_COCOK'].indexOf(status) < 0) {
    return fail_('Status verifikasi tidak dikenal: ' + status);
  }
  let masked = data.hasilMasked || {};
  if (typeof masked === 'string') { try { masked = JSON.parse(masked); } catch (e) { masked = {}; } }
  const maskedStr = JSON.stringify(masked);
  if (/\d{16}/.test(maskedStr) || /(\+?62|0)8\d{9,13}/.test(maskedStr.replace(/[\s-]/g, ''))) {
    return fail_('hasilMasked ditolak: terdeteksi NIK / nomor HP utuh. Kirim hanya data ter-mask.');
  }
  const found = afyaFindVerifikasi_(id);
  if (!found) return fail_('Verifikasi tidak ditemukan: ' + id);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const set = function (col, val) {
      const c = found.pack.hdr.indexOf(col);
      if (c >= 0) found.pack.sh.getRange(found.row._row, c + 1).setValue(val);
    };
    set('status', status);
    set('hasilMasked', status === 'DITEMUKAN' ? clean_(maskedStr, 600) : '');
    set('updatedAt', now_());
  } finally { lock.releaseLock(); }
  if (status === 'DITEMUKAN') {
    afyaStat_(clean_(data.branch || found.row.branch || 'BPP', 10), 'verifikasi_ditemukan', 'verifikasi', '', 1, { id: id });
  }
  return json_({ success: true, data: { id: id, status: status } });
}

/* ============================================================================
 *  10) getVerifikasiStatus (doGet) — web me-polling status verifikasi
 *      pasien: <API_URL>?action=getVerifikasiStatus&id=VF-...
 *      Balasan HANYA: status + hasilMasked (bila DITEMUKAN). Data mentah
 *      (NIK, No. HP, tanggal lahir penuh) TIDAK PERNAH keluar dari sini.
 * ============================================================================ */
function handleGetVerifikasiStatus_(e) {
  const id = clean_((e && e.parameter && e.parameter.id) || '', 40);
  if (!id) return fail_('id verifikasi wajib diisi.');
  const found = afyaFindVerifikasi_(id);
  if (!found) return fail_('Verifikasi tidak ditemukan.');
  let masked = {};
  try { masked = JSON.parse(String(found.row.hasilMasked || '{}')); } catch (err) { masked = {}; }
  return json_({
    success: true,
    data: {
      verifikasiId: id, status: String(found.row.status || ''),
      hasilMasked: String(found.row.status) === 'DITEMUKAN' ? masked : {}
    }
  });
}

/* ============================================================================
 *  11) konfirmasiVerifikasi — pasien menekan "Ya, ini data saya" /
 *      "Bukan data saya" di website. Hanya verifikasi berstatus DITEMUKAN
 *      yang bisa dikonfirmasi. setuju=true  -> KONFIRMASI (booking terkait
 *      boleh dieksekusi worker); setuju=false -> DITOLAK_PASIEN.
 *      Keduanya tercatat ke Statistik (verifikasi_konfirmasi /
 *      verifikasi_ditolak). Endpoint publik: hanya mengubah status milik
 *      verifikasiId itu sendiri, tidak mengembalikan data pasien.
 * ============================================================================ */
function handleKonfirmasiVerifikasi_(data) {
  const id = clean_(data.verifikasiId || data.id || '', 40);
  if (!id) return fail_('verifikasiId wajib diisi.');
  const setuju = data.setuju === true || String(data.setuju).toLowerCase() === 'true' ||
    String(data.setuju) === '1' || String(data.setuju || '').toLowerCase() === 'ya';
  const found = afyaFindVerifikasi_(id);
  if (!found) return fail_('Verifikasi tidak ditemukan.');
  if (String(found.row.status) !== 'DITEMUKAN') {
    return fail_('Verifikasi belum berstatus DITEMUKAN (status sekarang: ' + String(found.row.status || '-') + ').');
  }
  const statusBaru = setuju ? 'KONFIRMASI' : 'DITOLAK_PASIEN';
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const set = function (col, val) {
      const c = found.pack.hdr.indexOf(col);
      if (c >= 0) found.pack.sh.getRange(found.row._row, c + 1).setValue(val);
    };
    set('status', statusBaru);
    set('updatedAt', now_());
    // Reaktivasi booking yang tertahan menunggu verifikasi ini: booking
    // berstatus DITAHAN_VERIFIKASI yang terkait (lewat verifikasiId di
    // AntreanBooking, atau bookingId di baris Verifikasi ini) dikembalikan
    // ke BARU agar diambil worker pada run berikutnya. Tanpa ini booking
    // yang sudah dikonfirmasi pasien tidak akan pernah dieksekusi.
    if (setuju) {
      const bpack = afyaObjects_('AntreanBooking');
      const cStatus = bpack.hdr.indexOf('status');
      const cVerif = bpack.hdr.indexOf('verifikasiId');
      bpack.rows.forEach(function (b) {
        const terkait = (cVerif >= 0 && String(b.verifikasiId || '') === id) ||
          String(found.row.bookingId || '') === String(b.id);
        if (terkait && String(b.status) === 'DITAHAN_VERIFIKASI' && cStatus >= 0) {
          bpack.sh.getRange(b._row, cStatus + 1).setValue('BARU');
        }
      });
    }
  } finally { lock.releaseLock(); }
  afyaStat_(clean_(found.row.branch || 'BPP', 10),
    setuju ? 'verifikasi_konfirmasi' : 'verifikasi_ditolak', 'verifikasi', '', 1, { id: id });
  return json_({ success: true, data: { verifikasiId: id, status: statusBaru } });
}
