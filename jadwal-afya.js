/* ============================================================================
 *  jadwal-afya.js — Patch Web Katalog RS Hermina: Jadwal AFYA + Booking + Statistik
 * ============================================================================
 *  Cara pasang: muat file ini di index.html SEBELUM </body>, SETELAH skrip
 *  utama katalog (agar window.API_URL dari katalog sudah terdefinisi):
 *
 *      <script src="jadwal-afya.js"></script>
 *
 *  Yang dikerjakan file ini:
 *   1) trackEvent()      — catat SEMUA aktivitas web ke sheet Statistik
 *                          backend (pengukuran kinerja katalog per cabang).
 *   2) Muat jadwal hasil sinkron AFYA (action=getJadwalAfya) dan tampilkan
 *      badge status dokter: Praktek / Berubah Sementara / Tidak Praktek,
 *      lengkap dengan keterangan "sampai kapan".
 *   3) kirimBookingAfya()— booking pasien dicatat dulu ke antrean backend
 *      (untuk diproses worker ke AFYA), LALU pasien tetap diarahkan ke
 *      WhatsApp petugas seperti alur lama. Jadi tidak ada booking hilang.
 *   4) AFYA_VERIF        — verifikasi data oleh pasien sendiri SEBELUM
 *      booking (perintah user 6 Des 2026): form "Cek Data Saya" (MRN /
 *      NIK / Nama / Tanggal Lahir / No. HP atau kombinasinya, minimal
 *      dua kunci) -> hasil TERMASK -> pasien menekan "Ya, ini data saya"
 *      -> barulah kirimBookingAfya() aktif dan menyertakan verifikasiId.
 *      Tanpa verifikasi berstatus KONFIRMASI, worker menahan booking
 *      sebagai DITAHAN_VERIFIKASI. Lihat blok AFYA_VERIF di bawah.
 *
 *  ------------------------------------------------------------------------
 *  ATURAN KANAL BOOKING (perintah user 6 Des 2026 — ATURAN KERAS):
 *  Booking di website HANYA untuk jadwal PADMA (klinik berlabel "Padma")
 *  dan dokter SPESIALIS. Jadwal lain (Kamala / tanpa label Padma / dokter
 *  umum) kanalnya MOBILE_JKN: tetap tampil sebagai info jadwal, tetapi
 *  bookingnya diarahkan ke aplikasi Mobile JKN.
 *
 *  CARA MEMASANG PENGECEKAN KANAL PADA TOMBOL BOOKING KARTU DOKTER:
 *  Saat merender kartu dokter, tentukan kanal dari objek dokter hasil
 *  getJadwalAfya (membawa clinic, specialization, payer):
 *
 *      var kanal = kanalDokter_(doctor);        // 'PADMA' | 'MOBILE_JKN'
 *      if (kanal === 'PADMA') {
 *        tombol.disabled = false;
 *        tombol.textContent = 'Booking';
 *        // klik -> kirimBookingAfya({..., clinic: doctor.clinic,
 *        //        spesialisasi: doctor.specialization, ...})
 *      } else {
 *        tombol.disabled = true;                  // atau JANGAN di-disable
 *        tombol.textContent = 'Booking jadwal ini melalui aplikasi Mobile JKN';
 *        tombol.onclick = function () { arahkanMobileJkn_(doctor.name); };
 *      }
 *
 *  kirimBookingAfya() sendiri juga menegakkan aturan ini: bila kanal
 *  MOBILE_JKN, booking TIDAK diteruskan ke backend & WhatsApp — pasien
 *  hanya ditampilkan arahan Mobile JKN (dan tercatat di statistik).
 *
 *  ------------------------------------------------------------------------
 *  FIELD TAMBAHAN UNTUK FORM BOOKING (tambahkan ke dialog "Booking jadwal
 *  (Non BPJS)" di index.html, sebelum tombol "Lanjut ke WhatsApp"):
 *
 *    <label>NIK (sesuai KTP) *
 *      <input id="bk-nik" inputmode="numeric" maxlength="16" required
 *             placeholder="16 digit NIK">
 *    </label>
 *    <label>Tanggal lahir *
 *      <input id="bk-tgl-lahir" type="date" required>
 *    </label>
 *    <label>No. HP / WhatsApp pasien *
 *      <input id="bk-no-hp" inputmode="tel" required placeholder="08xxxxxxxxxx">
 *    </label>
 *
 *  Lalu pada handler tombol "Lanjut ke WhatsApp", panggil:
 *
 *    kirimBookingAfya({
 *      namaPasien: nilaiNama, nik: nilaiNik, tglLahir: nilaiTglLahir,
 *      noHp: nilaiHp, alamat: nilaiAlamat, dokter: namaDokter,
 *      spesialisasi: namaSpesialisasi, clinic: '', tanggalRencana: nilaiTanggal,
 *      jamSlot: jamDipilih, penjaminan: nilaiPenjaminan, petugasWa: namaPetugas,
 *      waUrl: tautanWaMeYangSudahDibangun   // alur lama, tetap dibuka
 *    });
 *
 *  ------------------------------------------------------------------------
 *  STATISTIK OTOMATIS VIA ATRIBUT data-track — beri atribut pada elemen
 *  yang ingin diukur, contoh:
 *
 *    <button data-track="doctor_click" data-track-label="dr. Contoh, Sp.A">…</button>
 *    <a data-track="booking_click_wa" data-track-label="Paket MCU Silver">…</a>
 *    <a data-track="telemedicine_click">…</a>
 *    <a data-track="ambulance_click">…</a>
 *
 *  Semua klik elemen ber-atribut data-track tercatat otomatis (event +
 *  label), ditambah event page_view saat halaman dibuka.
 * ============================================================================
 */
(function () {
  'use strict';

  /* ---------------- Konfigurasi ---------------- */
  var AFYA_CFG = {
    apiUrl: window.API_URL || '',   // API_URL sama dengan backend katalog (Apps Script)
    branch: 'BPP'                   // kode cabang RS ini (RS Hermina Balikpapan)
  };
  window.AFYA_CFG = AFYA_CFG;
  window.AFYA_JADWAL = null;        // diisi hasil getJadwalAfya: {doctors, statuses, generatedAt}

  /* ---------------- Statistik aktivitas ---------------- */
  function trackEvent(event, label, meta) {
    try {
      if (!AFYA_CFG.apiUrl) return;
      var payload = JSON.stringify({
        action: 'trackEvent', branch: AFYA_CFG.branch, event: String(event || 'event'),
        category: 'web', label: String(label || ''), meta: meta || {}
      });
      // sendBeacon: tidak menahan unload halaman & tidak memblokir UI.
      if (navigator.sendBeacon) {
        var blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon(AFYA_CFG.apiUrl, blob)) return;
      }
      fetch(AFYA_CFG.apiUrl, {
        method: 'POST', body: payload, keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=utf-8' } // hindari preflight CORS Apps Script
      }).catch(function () { /* gagal catat tidak boleh mengganggu pasien */ });
    } catch (e) { /* abaikan */ }
  }
  window.trackEvent = trackEvent;

  // Klik umum ber-atribut data-track (delegasi, menangkap elemen dinamis juga)
  document.addEventListener('click', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-track]') : null;
    if (!el) return;
    trackEvent(el.getAttribute('data-track'), el.getAttribute('data-track-label') || '', {
      page: location.pathname + location.hash
    });
  }, true);

  /* ---------------- Aturan kanal & tampilan (FINAL, 6 Des 2026) ----------------
   * CERMIN dari aturan di worker (afya-sync-worker.js) & backend
   * (Code-AfyaSync.gs). Bila daftar disesuaikan, ubah di ketiga tempat
   * agar web, backend, dan worker tidak berbeda.
   * Tiga kelompok: PADMA (booking; termasuk Dokter Gigi Umum — karena itu
   * "dokter gigi umum" SENGAJA tidak ada di BUKAN_SPESIALIS_WEB),
   * MOBILE_JKN (tampil, booking diarahkan), TIDAK DITAMPILKAN (Dokter
   * Umum & Fisioterapis — disaring di muatJadwalAfya sebagai pengaman
   * ganda, walau worker sebenarnya sudah tidak mengirimkannya). */
  var BUKAN_SPESIALIS_WEB = ['dokter umum', 'umum', 'kedokteran umum', 'general practitioner'];
  var KLINIK_BUKAN_SPESIALIS_WEB = ['igd', 'mcu', 'klinik umum'];
  var SEMBUNYIKAN_SPESIALISASI_WEB = ['dokter umum', 'umum', 'kedokteran umum', 'general practitioner',
    'fisioterapis', 'fisioterapi', 'physiotherapist', 'physiotherapy'];

  /** true bila spesialisasi ini TIDAK ditampilkan di website (Dokter Umum / Fisioterapis). */
  function tersembunyiSpec_(specialization) {
    return SEMBUNYIKAN_SPESIALISASI_WEB.indexOf(String(specialization || '').trim().toLowerCase()) >= 0;
  }
  function tersembunyiDokter_(doctor) {
    return !!doctor && tersembunyiSpec_(doctor.specialization);
  }
  window.tersembunyiDokter_ = tersembunyiDokter_;

  /**
   * Kanal satu jadwal dokter: 'PADMA' (boleh booking di website) hanya
   * bila klinik berlabel Padma + spesialisasi spesialis + payer Non BPJS.
   * Bila backend/worker sudah mengirim field doctor.kanal, itu yang dipakai.
   */
  function kanalDokter_(doctor) {
    if (!doctor) return 'MOBILE_JKN';
    if (doctor.kanal) return String(doctor.kanal).toUpperCase() === 'PADMA' ? 'PADMA' : 'MOBILE_JKN';
    var klinik = String(doctor.clinic || '').toLowerCase();
    var spec = String(doctor.specialization || '').trim().toLowerCase();
    var payer = String(doctor.payer || '').trim().toLowerCase();
    var spesialis = !!spec && BUKAN_SPESIALIS_WEB.indexOf(spec) < 0 &&
      !KLINIK_BUKAN_SPESIALIS_WEB.some(function (k) { return klinik.indexOf(k) >= 0; });
    return (/padma/.test(klinik) && spesialis && payer === 'non bpjs') ? 'PADMA' : 'MOBILE_JKN';
  }
  window.kanalDokter_ = kanalDokter_;

  /**
   * Tampilkan arahan Mobile JKN untuk jadwal non-Padma / non-spesialis.
   * Tercatat ke statistik sebagai event 'diarahkan_mobile_jkn'. Keterangan
   * ditampilkan di #afya-status-detail bila elemen itu ada, selain itu
   * lewat alert sederhana.
   */
  function arahkanMobileJkn_(namaDokter) {
    trackEvent('diarahkan_mobile_jkn', namaDokter || '', {});
    var pesan = namaDokter
      ? 'Booking ' + namaDokter + ' lewat aplikasi Mobile JKN.'
      : 'Booking jadwal ini lewat aplikasi Mobile JKN.';
    var box = document.getElementById('afya-status-detail');
    if (box) {
      box.innerHTML = '<div class="afya-note">' + pesan.replace(/</g, '&lt;') + '</div>';
    } else if (window.alert) {
      window.alert(pesan);
    }
    return pesan;
  }
  window.arahkanMobileJkn_ = arahkanMobileJkn_;

  /* ---------------- Util tanggal ---------------- */
  function ymd_(d) {
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  var NAMA_BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli',
    'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  function tglSingkat_(ymd) {
    if (!ymd) return '-';
    var p = String(ymd).slice(0, 10).split('-');
    return Number(p[2]) + ' ' + NAMA_BULAN[Number(p[1]) - 1] + ' ' + p[0];
  }
  var NAMA_HARI = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
  function parseYmd_(ymd) {
    var p = String(ymd || '').slice(0, 10).split('-');
    if (p.length !== 3) return null;
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return isNaN(d) ? null : d;
  }
  function tambahHari_(ymd, n) {
    var d = parseYmd_(ymd); if (!d) return '';
    d.setDate(d.getDate() + n); return ymd_(d);
  }
  function tglHari_(ymd) {
    var d = parseYmd_(ymd); if (!d) return tglSingkat_(ymd);
    return NAMA_HARI[(d.getDay() + 6) % 7] + ', ' + tglSingkat_(ymd);
  }
  /* "25–27 Desember 2026" (sebulan) / "30 Desember–2 Januari 2027". */
  function rentangTgl_(mulai, sampai) {
    if (!mulai || mulai === sampai) return tglSingkat_(sampai || mulai);
    var a = String(mulai).split('-'), b = String(sampai).split('-');
    if (a[0] === b[0] && a[1] === b[1])
      return Number(a[2]) + '–' + Number(b[2]) + ' ' + NAMA_BULAN[Number(b[1]) - 1] + ' ' + b[0];
    if (a[0] === b[0])
      return Number(a[2]) + ' ' + NAMA_BULAN[Number(a[1]) - 1] + '–' + tglSingkat_(sampai);
    return tglSingkat_(mulai) + '–' + tglSingkat_(sampai);
  }
  function escHtml_(s) {
    /* Istilah tampil ke pengguna: SIM-RS (internal tetap nama lama). */
    return String(s == null ? '' : s).replace(/\bAFYA\b/g, 'SIM-RS')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------------- Muat jadwal AFYA ----------------
   * INTERIM 12 JAM (keputusan pengguna 14 Des 2026): sumber utama adalah
   * file statis jadwal-afya-data.json hasil transformasi offline ekspor
   * AFYA (lihat katalog-afya-sync/transform-offline.js + RUNBOOK), karena
   * backend Apps Script belum terpasang. Bila file statis gagal dimuat,
   * fallback ke backend (action=getJadwalAfya) seperti sebelumnya.
   * Booking tidak berubah: tetap via WhatsApp. */
  function terapkanDataJadwal_(data) {
    // PENGAMAN GANDA (aturan FINAL 6 Des 2026): saring baris Dokter
    // Umum & Fisioterapis di sisi web juga — jadwal mereka tidak
    // boleh dirender sama sekali, termasuk status jadwalnya.
    var hiddenKey = {};
    (data.doctors || []).forEach(function (d) {
      if (tersembunyiDokter_(d)) hiddenKey[d.name + '|' + (d.clinic || '')] = true;
    });
    if (data.doctors) data.doctors = data.doctors.filter(function (d) { return !tersembunyiDokter_(d); });
    if (data.statuses) {
      data.statuses = data.statuses.filter(function (s) {
        return !hiddenKey[s.doctorName + '|' + (s.clinic || '')];
      });
    }
    if (data.notifications) {
      data.notifications = data.notifications.filter(function (n) {
        return !hiddenKey[n.doctorName + '|' + (n.clinic || '')];
      });
    }
    window.AFYA_JADWAL = data;
    window.AFYA_NOTIFICATIONS = data.notifications || [];
    document.dispatchEvent(new CustomEvent('afya-jadwal-ready', { detail: data }));
    return data;
  }

  function muatJadwalStatis_() {
    return fetch('jadwal-afya-data.json?_ts=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        var data = j && j.success ? j.data : j;
        if (!data || !Array.isArray(data.doctors) || !data.doctors.length) throw new Error('data statis kosong');
        return terapkanDataJadwal_(data);
      });
  }

  function muatJadwalAfya() {
    return muatJadwalStatis_().catch(function () { return muatJadwalBackend_(); })
      .then(function (data) {
        // Gagal total (statis + backend): beri tahu web agar keterangan
        // "Jadwal diperbarui" jujur, bukan tanggal lama/palsu.
        if (!data) document.dispatchEvent(new CustomEvent('afya-jadwal-gagal'));
        return data;
      });
  }

  function muatJadwalBackend_() {
    if (!AFYA_CFG.apiUrl) return Promise.resolve(null);
    var url = AFYA_CFG.apiUrl + (AFYA_CFG.apiUrl.indexOf('?') >= 0 ? '&' : '?') +
      'action=getJadwalAfya&branch=' + encodeURIComponent(AFYA_CFG.branch) +
      // Koreksi verifikasi 5 Des 2026 (sw.js meng-cache request ber-action):
      // jadwal harus selalu segar — jangan sampai status "Tidak Praktek"
      // yang basi tersaji dari cache HP pasien.
      '&_ts=' + Date.now();
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.success) terapkanDataJadwal_(j.data || {});
      return window.AFYA_JADWAL;
    }).catch(function () { return null; });
  }
  window.muatJadwalAfya = muatJadwalAfya;

  /** Status dokter pada satu tanggal (default hari ini). Null = tidak ada
   *  status khusus. Klinik PERSIS nama+klinik (grup kartu AFYA verbatim);
   *  tanpa klinik, status klinik mana pun dokter itu dipakai. */
  function statusPada_(doctorName, clinic, ymd) {
    if (!window.AFYA_JADWAL || !window.AFYA_JADWAL.statuses) return null;
    var target = ymd || ymd_(new Date());
    var ketemu = null;
    window.AFYA_JADWAL.statuses.forEach(function (s) {
      /* Rentang berlakuMulai..berlakuSampai di-expand: tanggal di tengah
         rentang tetap kena status, bukan hanya field date. */
      var mulai = s.berlakuMulai || s.date, sampai = s.berlakuSampai || s.date;
      if (s.doctorName !== doctorName || target < mulai || target > sampai) return;
      if (clinic && s.clinic !== clinic) return;
      /* TIDAK_PRAKTEK menang atas BERUBAH_SEMENTARA pada tanggal sama. */
      if (!ketemu || s.status === 'TIDAK_PRAKTEK') ketemu = s;
    });
    return ketemu;
  }

  /**
   * Rentang status satu dokter yang belum lewat (berlakuSampai >= hari
   * ini), terurut tanggal. Status per tanggal dengan berlakuMulai/
   * berlakuSampai sama = SATU rentang; rentang sejenis yang bersebelahan
   * (sampai+1 hari = mulai berikutnya) digabung. Keterangan yang dipakai
   * adalah milik segmen terakhir (memuat tanggal kembali praktek).
   * Klinik persis bila diberikan; tanpa klinik, duplikat antar-klinik
   * (rentang+status sama) digabung satu.
   */
  function rentangStatusDokter_(doctorName, clinic) {
    if (!window.AFYA_JADWAL || !window.AFYA_JADWAL.statuses) return [];
    var hariIni = ymd_(new Date()), terlihat = {}, segmen = [];
    window.AFYA_JADWAL.statuses
      .filter(function (s) {
        return s.doctorName === doctorName && (!clinic || s.clinic === clinic) &&
          (s.berlakuSampai || s.date) >= hariIni;
      })
      .forEach(function (s) {
        var mulai = s.berlakuMulai || s.date, sampai = s.berlakuSampai || s.date;
        var kunci = s.status + '|' + mulai + '|' + sampai + (clinic ? '' : '|' + (s.keterangan || ''));
        if (terlihat[kunci]) return;
        terlihat[kunci] = true;
        segmen.push({ status: s.status, mulai: mulai, sampai: sampai, keterangan: s.keterangan || '' });
      });
    segmen.sort(function (a, b) {
      return a.mulai < b.mulai ? -1 : a.mulai > b.mulai ? 1
        : a.sampai < b.sampai ? -1 : a.sampai > b.sampai ? 1 : 0;
    });
    var hasil = [];
    segmen.forEach(function (s) {
      var akhir = hasil[hasil.length - 1];
      if (akhir && akhir.status === s.status && s.mulai <= tambahHari_(akhir.sampai, 1)) {
        if (s.sampai > akhir.sampai) { akhir.sampai = s.sampai; akhir.keterangan = s.keterangan; }
      } else {
        hasil.push({ status: s.status, mulai: s.mulai, sampai: s.sampai, keterangan: s.keterangan });
      }
    });
    return hasil;
  }
  window.rentangStatusDokter_ = rentangStatusDokter_;

  /** Semua status khusus satu dokter yang masih berlaku, tergrup per rentang. */
  function daftarStatusDokter_(doctorName, clinic) {
    return rentangStatusDokter_(doctorName, clinic || '');
  }
  window.daftarStatusDokter_ = daftarStatusDokter_;

  /* Catatan kartu tidak-praktek dari keterangan, pola pengguna:
     "Mulai praktek lagi Senin, 21 Desember 2026." atau jujur
     "Jadwal praktek berikutnya belum tersedia." Tanggal kembali
     TIDAK PERNAH dikarang dari akhir rentang. */
  function noteKembali_(r) {
    var ket = String(r.keterangan || '');
    var m = /mulai praktek lagi\s+([^.]+)\.?/i.exec(ket);
    if (m) return 'Mulai praktek lagi ' + m[1].trim() + '.';
    if (/jadwal praktek berikutnya belum tersedia/i.test(ket))
      return 'Jadwal praktek berikutnya belum tersedia.';
    var lama = /kembali praktek\s+([^.]+)\.?/i.exec(ket);
    if (lama) return 'Mulai praktek lagi ' + lama[1].trim() + '.';
    return '';
  }
  /* "Jam praktek 08.00–12.00, normal 08.00–15.30." dari keterangan;
     fallback keterangan dipersingkat satu baris. */
  function noteJam_(r) {
    var ket = String(r.keterangan || '');
    var m = /jam praktek\s*(\d{1,2}[.:]\d{2})\s*[-–]\s*(\d{1,2}[.:]\d{2})/i.exec(ket);
    if (m) {
      var jam = function (x) { return x.replace(':', '.'); };
      var normal = /jadwal normal\s*(\d{1,2}[.:]\d{2})\s*[-–]\s*(\d{1,2}[.:]\d{2})/i.exec(ket);
      return 'Jam praktek ' + jam(m[1]) + '–' + jam(m[2]) +
        (normal ? ', normal ' + jam(normal[1]) + '–' + jam(normal[2]) : '') + '.';
    }
    var singkat = ket.split(/\.\s/)[0].trim();
    if (singkat.length > 90) singkat = singkat.slice(0, 87).trim() + '…';
    return singkat ? singkat + (/\.$/.test(singkat) ? '' : '.') : '';
  }
  /** Jam berubah sementara dari keterangan ("08.00–12.00") atau ''. */
  function jamBerubah_(keterangan) {
    var m = /jam praktek\s*(\d{1,2}[.:]\d{2})\s*[-–]\s*(\d{1,2}[.:]\d{2})/i.exec(String(keterangan || ''));
    return m ? m[1].replace(':', '.') + '–' + m[2].replace(':', '.') : '';
  }
  window.jamBerubah_ = jamBerubah_;

  function badgeStatus_(kelas, teks) {
    return '<span class="afya-badge ' + kelas + '">' + escHtml_(teks) + '</span>';
  }
  function noteStatus_(teks) {
    return teks ? '<div class="afya-note">' + escHtml_(teks) + '</div>' : '';
  }
  /* Judul ringkas satu rentang. Berlangsung multi-hari: "s/d {sampai}";
     mendatang: tanggal / rentang tanggal. */
  function judulRentang_(r, hariIni) {
    var nama = r.status === 'TIDAK_PRAKTEK' ? 'Tidak Praktek' : 'Berubah Sementara';
    if (r.mulai === r.sampai) return nama + ' ' + tglSingkat_(r.mulai);
    if (r.mulai <= hariIni) return nama + ' s/d ' + tglSingkat_(r.sampai);
    return nama + ' ' + rentangTgl_(r.mulai, r.sampai);
  }
  function kelasRentang_(r) {
    return r.status === 'TIDAK_PRAKTEK' ? 'afya-badge-libur' : 'afya-badge-berubah';
  }
  /* Note satu rentang: berubah = jam; tidak praktek = mulai praktek
     lagi / belum tersedia (satu baris, termasuk rentang satu hari). */
  function noteRentang_(r, untukDetail) {
    if (r.status === 'BERUBAH_SEMENTARA') return noteJam_(r);
    return noteKembali_(r);
  }

  /** Perubahan PERMANEN satu dokter dari data sinkron terakhir. */
  function perubahanPermanen_(doctorName, clinic) {
    if (!window.AFYA_JADWAL || !window.AFYA_JADWAL.changes) return [];
    return window.AFYA_JADWAL.changes.filter(function (c) {
      return c.doctorName === doctorName && (!clinic || c.clinic === clinic);
    });
  }
  window.perubahanPermanen_ = perubahanPermanen_;

  /* Keterangan permanen dipersingkat satu baris:
     "Mulai 14 Desember 2026: kuota semua pasien 20 → 40." */
  function notePermanen_(daftar) {
    if (!daftar.length) return '';
    var ket = String(daftar[0].keterangan || '');
    var m = /mulai\s+([^:]+):\s*([^,]+?)(?:,|\.|$)/i.exec(ket);
    var inti = m ? 'Mulai ' + m[1].trim() + ': ' + m[2].trim().replace(/\s*->\s*/g, ' → ')
      : ket.split(/\.\s/)[0].trim();
    if (inti.length > 90) inti = inti.slice(0, 87).trim() + '…';
    return inti + (/\.$/.test(inti) ? '' : '.');
  }

  /**
   * Status RINGKAS kartu dokter: HANYA status terdekat/berlangsung,
   * satu badge + maksimal satu baris .afya-note. Status tanggal menang
   * atas permanen (tidak ditumpuk). Tanpa status: badge "Praktek".
   * renderStatusKartu_(doctor, tanggalYmd?) — bila tanggal diberikan
   * (mode filter tanggal), badge sesuai tanggal itu persis kliniknya.
   */
  function renderStatusKartu_(doctor, tanggalYmd) {
    if (!doctor || !window.AFYA_JADWAL) return '';
    var clinic = doctor.clinic || '';
    if (tanggalYmd) {
      var s = statusPada_(doctor.name, clinic, tanggalYmd);
      if (!s) return badgeStatus_('afya-badge-praktek', 'Praktek');
      var rTgl = {
        status: s.status, mulai: tanggalYmd, sampai: tanggalYmd,
        keterangan: s.keterangan || ''
      };
      return badgeStatus_(kelasRentang_(rTgl), judulRentang_(rTgl, tanggalYmd)) +
        noteStatus_(s.status === 'BERUBAH_SEMENTARA' ? noteJam_(rTgl) : '');
    }
    var hariIni = ymd_(new Date());
    var rentang = rentangStatusDokter_(doctor.name, clinic);
    if (rentang.length) {
      var r = rentang[0];
      return badgeStatus_(kelasRentang_(r), judulRentang_(r, hariIni)) +
        noteStatus_(noteRentang_(r, false));
    }
    var permanen = perubahanPermanen_(doctor.name, clinic);
    if (permanen.length) {
      return badgeStatus_('afya-badge-permanen', 'Jadwal Berubah Permanen') +
        noteStatus_(notePermanen_(permanen));
    }
    return badgeStatus_('afya-badge-praktek', 'Praktek');
  }
  window.renderStatusKartu_ = renderStatusKartu_;
  function statusHariIni_(doctorName, clinic) { return statusPada_(doctorName, clinic, ymd_(new Date())); }

  /** Badge status kartu (alias ringkas; tanpa badge kanal kedua). */
  function renderStatusBadge_(doctor) {
    return renderStatusKartu_(doctor);
  }
  window.renderStatusBadge_ = renderStatusBadge_;
  window.statusDokterPada_ = statusPada_;

  /** "14 Desember 2026, 09.59 WITA" dari generatedAt ISO data sinkron. */
  function formatWaktuSinkron_(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return String(iso);
    try {
      return new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Makassar', day: 'numeric', month: 'long', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).replace(' pukul ', ', ') + ' WITA';
    } catch (e) { return tglSingkat_(ymd_(d)); }
  }
  window.formatWaktuSinkron_ = formatWaktuSinkron_;

  /**
   * Isi #afya-status-detail (dialog profil dokter): daftar lengkap
   * tergrup per rentang, urut tanggal, judul ringkas + note kembali/jam.
   * tampilkanStatusDokter(namaDokter, klinik?) — klinik persis bila ada.
   */
  function tampilkanStatusDokter(namaDokter, klinik) {
    var box = document.getElementById('afya-status-detail');
    if (!box) return;
    if (!window.AFYA_JADWAL) { box.innerHTML = ''; return; }
    var hariIni = ymd_(new Date());
    var rentang = rentangStatusDokter_(namaDokter, klinik || '');
    var permanen = perubahanPermanen_(namaDokter, klinik || '');
    if (!rentang.length && !permanen.length) {
      box.innerHTML = '<div class="afya-note">Jadwal normal — tidak ada libur/perubahan 14 hari ke depan.</div>';
      return;
    }
    /* Detail memuat kalimat keterangan LENGKAP pola pengguna:
       "Tidak praktek dari [tgl] s/d [tgl]. Mulai praktek lagi [Hari, tgl]."
       (atau "... Jadwal praktek berikutnya belum tersedia."). */
    var html = rentang.map(function (r) {
      return '<div>' + badgeStatus_(kelasRentang_(r), judulRentang_(r, hariIni)) +
        noteStatus_(r.keterangan || noteRentang_(r, true)) + '</div>';
    }).join('');
    if (permanen.length) {
      var terlihat = {}, unik = [];
      permanen.forEach(function (c) {
        var kunci = String(c.keterangan || '');
        if (kunci && !terlihat[kunci]) { terlihat[kunci] = true; unik.push(c); }
      });
      html += '<div>' + badgeStatus_('afya-badge-permanen', 'Jadwal Berubah Permanen') +
        unik.map(function (c) { return noteStatus_(notePermanen_([c])); }).join('') + '</div>';
    }
    box.innerHTML = html;
  }
  window.tampilkanStatusDokter = tampilkanStatusDokter;

  /* ---------------- Booking: catat ke AFYA, tetap buang ke WhatsApp ---------------- */
  function validasiBooking_(f) {
    var nik = String(f.nik || '').replace(/\D/g, '');
    if (!/^\d{16}$/.test(nik)) return 'NIK harus 16 digit angka.';
    var hp = String(f.noHp || '').replace(/[\s-]/g, '');
    if (!/^(\+?62|0)8\d{7,13}$/.test(hp)) return 'Nomor HP tidak valid — awali 08 atau 62.';
    if (!f.namaPasien) return 'Nama pasien wajib diisi.';
    if (!f.dokter) return 'Dokter tujuan belum dipilih.';
    if (!f.tanggalRencana) return 'Tanggal rencana berobat wajib diisi.';
    return '';
  }

  /**
   * kirimBookingAfya(formData) -> Promise<{tercatat:boolean, id?:string, error?:string, diarahkan?:string}>
   * Alur: (0) GERBANG TAMPILAN — spesialisasi tersembunyi (Dokter Umum /
   * Fisioterapis) ditolak tidakTersedia tanpa POST & tanpa WA;
   * (0b) GERBANG KANAL — hanya jadwal PADMA yang lanjut; kanal
   * MOBILE_JKN langsung diarahkan (arahkanMobileJkn_) tanpa POST & tanpa WA.
   * Untuk PADMA: (1) catat statistik, (2) POST submitBookingAfya ke backend
   * (masuk AntreanBooking -> diproses worker ke AFYA), (3) APA PUN hasilnya,
   * tetap buka WhatsApp petugas (formData.waUrl) seperti alur lama — supaya
   * pasien tidak pernah kehilangan jalur booking.
   * formData sebaiknya membawa clinic + spesialisasi (+ kanal bila sudah
   * diketahui dari kartu dokter) agar gerbang kanal akurat.
   */
  function kirimBookingAfya(formData) {
    var f = formData || {};
    // GERBANG TAMPILAN (aturan FINAL 6 Des 2026): spesialisasi tersembunyi
    // (Dokter Umum / Fisioterapis) tidak tersedia di website — TIDAK ada
    // POST booking & TIDAK ada WA.
    if (tersembunyiSpec_(f.spesialisasi || '')) {
      trackEvent('booking_tidak_tersedia', f.dokter || '', {});
      return Promise.resolve({ tercatat: false, tidakTersedia: true, error: 'Jadwal dokter ini tidak tersedia di website.' });
    }
    // GERBANG KANAL (aturan keras 6 Des 2026): hanya jadwal PADMA yang
    // diteruskan ke backend + WhatsApp. Kanal MOBILE_JKN -> pasien hanya
    // ditampilkan arahan Mobile JKN; TIDAK ada POST booking & TIDAK ada WA.
    var kanal = f.kanal ? String(f.kanal).toUpperCase()
      : kanalDokter_({ clinic: f.clinic || '', specialization: f.spesialisasi || '', payer: f.payer || 'Non BPJS' });
    if (kanal !== 'PADMA') {
      arahkanMobileJkn_(f.dokter);
      return Promise.resolve({ tercatat: false, diarahkan: 'MOBILE_JKN', error: 'Jadwal ini dilayani melalui Mobile JKN' });
    }
    // GERBANG VERIFIKASI PASIEN (perintah user 6 Des 2026): urutan alur
    // booking adalah cek data -> pasien konfirmasi -> BARU booking aktif.
    // Bila pasien belum verifikasi / belum konfirmasi (atau NIK booking
    // berbeda dengan NIK yang terkonfirmasi), booking TIDAK diteruskan —
    // kembalikan perluVerifikasi agar handler menampilkan form
    // "Cek Data Saya" (AFYA_VERIF). Ini mencegah appointment dibuat untuk
    // data yang belum diakui pasien sendiri sebagai datanya.
    if (!f.verifikasiId) {
      var siap = window.AFYA_VERIF && AFYA_VERIF.verifikasiSiap ? AFYA_VERIF.verifikasiSiap() : null;
      if (siap && siap.verifikasiId && (!siap.nik || siap.nik === String(f.nik || '').replace(/\D/g, ''))) {
        f.verifikasiId = siap.verifikasiId;
      }
    }
    if (!f.verifikasiId) {
      trackEvent('booking_perlu_verifikasi', f.dokter || '', {});
      return Promise.resolve({
        tercatat: false, perluVerifikasi: true,
        error: 'Booking diteruskan ke WhatsApp petugas; petugas memeriksa data Anda sebelum memproses.'
      });
    }
    trackEvent('booking_submit', f.dokter || '', { tanggalRencana: f.tanggalRencana || '', penjaminan: f.penjaminan || '' });
    var salah = validasiBooking_(f);
    var janji;
    if (salah) {
      janji = Promise.resolve({ tercatat: false, error: salah });
    } else if (!AFYA_CFG.apiUrl) {
      janji = Promise.resolve({ tercatat: false, error: 'API_URL belum terkonfigurasi.' });
    } else {
      janji = fetch(AFYA_CFG.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'submitBookingAfya', branch: AFYA_CFG.branch,
          namaPasien: f.namaPasien, nik: f.nik, tglLahir: f.tglLahir, noHp: f.noHp,
          alamat: f.alamat || '', dokter: f.dokter, spesialisasi: f.spesialisasi || '',
          clinic: f.clinic || '', tanggalRencana: f.tanggalRencana, jamSlot: f.jamSlot || '',
          penjaminan: f.penjaminan || '', petugasWa: f.petugasWa || '',
          verifikasiId: f.verifikasiId || ''
        })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.success) {
          trackEvent('booking_tercatat_afya', f.dokter || '', { id: j.data && j.data.id });
          return { tercatat: true, id: j.data && j.data.id };
        }
        // Backend menegakkan gerbang yang sama: jadwal non-Padma dibalas
        // diarahkan=MOBILE_JKN -> tampilkan arahan, JANGAN buka WA.
        if (j && j.diarahkan === 'MOBILE_JKN') {
          arahkanMobileJkn_(f.dokter);
          return { tercatat: false, diarahkan: 'MOBILE_JKN', error: j.message || 'Jadwal ini dilayani melalui Mobile JKN' };
        }
        // Spesialisasi tersembunyi dibalas tidakTersedia -> JANGAN buka WA.
        if (j && j.tidakTersedia) {
          trackEvent('booking_tidak_tersedia', f.dokter || '', {});
          return { tercatat: false, tidakTersedia: true, error: j.message || 'Jadwal dokter ini tidak tersedia di website.' };
        }
        return { tercatat: false, error: (j && j.error) || 'Backend menolak booking.' };
      }).catch(function (e) {
        return { tercatat: false, error: String(e && e.message || e) };
      });
    }
    return janji.then(function (hasil) {
      // Alur lama TIDAK diubah untuk jadwal PADMA: pasien tetap lanjut ke
      // WhatsApp petugas. Untuk yang diarahkan ke Mobile JKN atau yang
      // tidak tersedia, WA TIDAK dibuka.
      if (f.waUrl && !hasil.diarahkan && !hasil.tidakTersedia) {
        trackEvent('booking_click_wa', f.dokter || '', { tercatat: hasil.tercatat });
        window.open(f.waUrl, '_blank');
      }
      return hasil;
    });
  }
  window.kirimBookingAfya = kirimBookingAfya;

  /* ====================================================================
   *  VERIFIKASI DATA OLEH PASIEN SENDIRI — window.AFYA_VERIF
   *  (perintah user 6 Des 2026)
   *  Alur lengkap di website:
   *    1. Pasien mengisi form "Cek Data Saya" (minimal DUA kunci:
   *       NIK / No. RM + pendamping tanggal lahir / no. HP / nama,
   *       atau Nama + Tanggal Lahir + No. HP bertiga).
   *    2. Web mengirim submitVerifikasi -> backend mencatat PENDING.
   *    3. Worker (berjalan periodik) mencari ke AFYA; web me-polling
   *       getVerifikasiStatus tiap 5 detik, maks 2 menit. Selama menunggu
   *       tampilkan jujur: "sedang dicari di data RS…" — hasil TIDAK
   *       instan; bila waktu habis, pasien ditawari lanjut lewat
   *       WhatsApp petugas (tombol/link WA yang sudah ada di katalog).
   *    4. Bila DITEMUKAN, tampilkan data TERMASK (nama ter-mask, No. RM
   *       ter-mask, tahun lahir) + tombol "Ya, ini data saya" /
   *       "Bukan data saya". NIK & No. HP utuh TIDAK PERNAH ditampilkan.
   *    5. Konfirmasi tercatat (konfirmasiVerifikasi). Setelah KONFIRMASI,
   *       kirimBookingAfya() otomatis menyertakan verifikasiId — worker
   *       hanya mengeksekusi booking yang verifikasinya KONFIRMASI.
   *
   *  CARA PASANG: taruh wadah ini di dekat form booking:
   *      <div id="afya-verif"></div>
   *  lalu panggil AFYA_VERIF.renderForm('afya-verif'). Atau buat elemen
   *  sendiri dengan id: afya-verif-nik, afya-verif-norm, afya-verif-nama,
   *  afya-verif-tgllahir, afya-verif-nohp, tombol onclick=
   *  "AFYA_VERIF.cekDataSaya()", dan wadah hasil id="afya-verif-detail".
   * ==================================================================== */
  function validasiKunciWeb_(k) {
    // CERMIN aturan backend & worker: minimal dua kunci; NIK/No. RM wajib
    // berpendamping; tanpa keduanya wajib Nama + Tgl Lahir + No. HP.
    var nik = String(k.nik || '').replace(/\D/g, '');
    var noRm = String(k.noRm || '').trim();
    var nama = String(k.nama || '').trim();
    var tgl = String(k.tglLahir || '').slice(0, 10);
    var hp = String(k.noHp || '').replace(/[\s-]/g, '');
    var kunci = {
      nik: /^\d{16}$/.test(nik) ? nik : '',
      noRm: noRm.length >= 3 ? noRm : '',
      nama: nama.replace(/[^a-zA-Z\s.'-]/g, '').trim().length >= 3 ? nama : '',
      tglLahir: /^\d{4}-\d{2}-\d{2}$/.test(tgl) ? tgl : '',
      noHp: /^(\+?62|0)8\d{7,13}$/.test(hp) ? hp : ''
    };
    var jumlah = ['nik', 'noRm', 'nama', 'tglLahir', 'noHp'].filter(function (x) { return !!kunci[x]; }).length;
    var pendamping = ['nama', 'tglLahir', 'noHp'].filter(function (x) { return !!kunci[x]; }).length;
    if (jumlah < 2) return { ok: false, kunci: kunci, error: 'Isi minimal DUA data (mis. NIK + tanggal lahir). Satu data saja tidak cukup demi keamanan data Anda.' };
    if ((kunci.nik || kunci.noRm) && pendamping < 1) return { ok: false, kunci: kunci, error: 'Tambahkan satu data pendamping: tanggal lahir, nomor HP, atau nama.' };
    if (!kunci.nik && !kunci.noRm && !(kunci.nama && kunci.tglLahir && kunci.noHp)) {
      return { ok: false, kunci: kunci, error: 'Tanpa NIK / No. Rekam Medis, pencarian wajib memakai Nama + Tanggal Lahir + No. HP sekaligus.' };
    }
    return { ok: true, kunci: kunci, error: '' };
  }

  var AFYA_VERIF = {
    verifikasiId: '',
    status: '',            // '' | PENDING | DITEMUKAN | TIDAK_DITEMUKAN | TIDAK_COCOK | KONFIRMASI | DITOLAK_PASIEN | TIMEOUT
    hasilMasked: null,
    nikTerkonfirmasi: '',  // NIK dari kunci pasien sendiri (bukan dari RS)
    _pollTimer: null,
    _pollHabis: 0,
    validasiKunci: validasiKunciWeb_,

    /** Baca nilai kunci dari elemen form (id baku afya-verif-*). */
    _bacaForm: function () {
      var ambil = function (id) { var el = document.getElementById(id); return el ? el.value : ''; };
      return {
        nik: ambil('afya-verif-nik'), noRm: ambil('afya-verif-norm'),
        nama: ambil('afya-verif-nama'), tglLahir: ambil('afya-verif-tgllahir'),
        noHp: ambil('afya-verif-nohp')
      };
    },

    _tampil: function (html) {
      var box = document.getElementById('afya-verif-detail');
      if (box) box.innerHTML = html;
    },
    _esc: function (s) { return String(s == null ? '' : s).replace(/\bAFYA\b/g, 'SIM-RS').replace(/</g, '&lt;'); },

    /** Langkah 1-2: kirim permintaan verifikasi, lalu mulai polling. */
    cekDataSaya: function (kunciMentah) {
      var self = this;
      var v = validasiKunciWeb_(kunciMentah || this._bacaForm());
      if (!v.ok) {
        this.status = '';
        this._tampil('<div style="padding:8px 0;color:var(--red-ink,#9b1c1c);">' + this._esc(v.error) + '</div>');
        return Promise.resolve({ ok: false, error: v.error });
      }
      if (!AFYA_CFG.apiUrl) return Promise.resolve({ ok: false, error: 'API_URL belum terkonfigurasi.' });
      this._hentiPolling();
      this.status = 'PENDING';
      this.hasilMasked = null;
      this._tampil('<div style="padding:8px 0;color:var(--ink-2,#374151);">Data Anda sedang dicari di data RS… ' +
        'Proses ini berjalan berkala, hasil biasanya muncul dalam 1–2 menit. Mohon jangan tutup halaman ini.</div>');
      return fetch(AFYA_CFG.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'submitVerifikasi', branch: AFYA_CFG.branch,
          nik: v.kunci.nik, noRm: v.kunci.noRm, nama: v.kunci.nama,
          tglLahir: v.kunci.tglLahir, noHp: v.kunci.noHp
        })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.success && j.data && j.data.verifikasiId) {
          self.verifikasiId = j.data.verifikasiId;
          self._nikKunci = v.kunci.nik;
          self._pollHabis = 0;
          self._poll();
          return { ok: true, verifikasiId: self.verifikasiId, status: 'PENDING' };
        }
        self.status = '';
        var err = (j && j.error) || 'Permintaan verifikasi ditolak backend.';
        self._tampil('<div style="padding:8px 0;color:var(--red-ink,#9b1c1c);">' + self._esc(err) + '</div>');
        return { ok: false, error: err };
      }).catch(function (e) {
        self.status = '';
        return { ok: false, error: String(e && e.message || e) };
      });
    },

    /** Langkah 3: polling getVerifikasiStatus tiap 5 detik, maks 24x (2 menit). */
    _poll: function () {
      var self = this;
      if (!this.verifikasiId) return;
      this._pollTimer = setTimeout(function () {
        self._pollHabis++;
        var url = AFYA_CFG.apiUrl + (AFYA_CFG.apiUrl.indexOf('?') >= 0 ? '&' : '?') +
          'action=getVerifikasiStatus&id=' + encodeURIComponent(self.verifikasiId) + '&_ts=' + Date.now();
        fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
          if (j && j.success && j.data) {
            var st = String(j.data.status || '');
            if (st === 'DITEMUKAN') {
              self.status = 'DITEMUKAN';
              self.hasilMasked = j.data.hasilMasked || {};
              self._tampilHasil();
              return;
            }
            if (st === 'TIDAK_DITEMUKAN' || st === 'TIDAK_COCOK') {
              self.status = st;
              self._tampil('<div style="padding:8px 0;color:var(--red-ink,#9b1c1c);">' +
                (st === 'TIDAK_DITEMUKAN'
                  ? 'Data tidak ditemukan. Periksa kembali isian Anda, atau hubungi petugas — bila belum pernah terdaftar, pendaftaran pertama dilakukan lewat petugas.'
                  : 'Data yang ditemukan tidak cocok dengan kombinasi data yang Anda isi. Periksa kembali isian Anda atau hubungi petugas.') +
                '</div>');
              return;
            }
          }
          self._lanjutAtauTimeout();
        }).catch(function () { self._lanjutAtauTimeout(); });
      }, 5000);
    },
    _lanjutAtauTimeout: function () {
      if (this._pollHabis >= 24) {
        this.status = 'TIMEOUT';
        this._tampil('<div style="padding:8px 0;color:var(--amber-ink,#92400e);">Pencarian belum selesai dalam 2 menit. ' +
          'Sistem RS memeriksa secara berkala — silakan coba lagi sebentar, atau lanjutkan booking lewat WhatsApp petugas ' +
          '(booking Anda akan diverifikasi petugas sebelum diproses).</div>');
        return;
      }
      this._poll();
    },
    _hentiPolling: function () {
      if (this._pollTimer) { clearTimeout(this._pollTimer); this._pollTimer = null; }
    },

    /** Langkah 4: tampilkan data TERMASK + tombol konfirmasi pasien. */
    _tampilHasil: function () {
      var m = this.hasilMasked || {};
      this._tampil(
        '<div style="padding:10px;border:1px solid var(--stroke-strong,#d1d5db);border-radius:8px;">' +
        '<div style="font-weight:600;margin-bottom:6px;">Kami menemukan data berikut:</div>' +
        '<div>Nama: <strong>' + this._esc(m.namaMasked || '-') + '</strong></div>' +
        '<div>No. Rekam Medis: <strong>' + this._esc(m.noRmMasked || '-') + '</strong></div>' +
        (m.tglLahirMasked ? '<div>Tahun lahir: <strong>' + this._esc(m.tglLahirMasked) + '</strong></div>' : '') +
        '<div style="margin-top:10px;">' +
        '<button type="button" onclick="AFYA_VERIF.konfirmasi(true)" style="margin-right:8px;padding:8px 14px;border-radius:6px;background:#047857;color:#fff;border:0;cursor:pointer;">Ya, ini data saya</button>' +
        '<button type="button" onclick="AFYA_VERIF.konfirmasi(false)" style="padding:8px 14px;border-radius:6px;background:var(--surface-2,#f3f4f6);color:var(--ink-2,#374151);border:1px solid var(--stroke-strong,#d1d5db);cursor:pointer;">Bukan data saya</button>' +
        '</div></div>');
    },

    /** Langkah 5: catat konfirmasi pasien ke backend. */
    konfirmasi: function (setuju) {
      var self = this;
      if (!this.verifikasiId) return Promise.resolve({ ok: false, error: 'Belum ada verifikasi.' });
      return fetch(AFYA_CFG.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'konfirmasiVerifikasi', branch: AFYA_CFG.branch,
          verifikasiId: this.verifikasiId, setuju: !!setuju
        })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.success) {
          self.status = String(j.data.status || (setuju ? 'KONFIRMASI' : 'DITOLAK_PASIEN'));
          if (setuju) {
            self.nikTerkonfirmasi = self._nikKunci || '';
            self._tampil('<div style="padding:8px 0;color:var(--green-deep,#03543f);">Terima kasih, data Anda terkonfirmasi. ' +
              'Silakan lanjutkan booking — appointment hanya akan dibuat untuk data yang sudah Anda konfirmasi ini.</div>');
          } else {
            self._tampil('<div style="padding:8px 0;color:var(--red-ink,#9b1c1c);">Baik, data tersebut tidak kami pakai. ' +
              'Periksa kembali isian Anda atau hubungi petugas untuk dibantu.</div>');
          }
          return { ok: true, status: self.status };
        }
        return { ok: false, error: (j && j.error) || 'Konfirmasi gagal dicatat.' };
      }).catch(function (e) { return { ok: false, error: String(e && e.message || e) }; });
    },

    /** verifikasiId yang siap dilampirkan ke booking (hanya bila KONFIRMASI). */
    verifikasiSiap: function () {
      return this.status === 'KONFIRMASI' && this.verifikasiId
        ? { verifikasiId: this.verifikasiId, nik: this.nikTerkonfirmasi }
        : null;
    },

    /** Bangun form "Cek Data Saya" di dalam elemen wadah (id elemen). */
    renderForm: function (containerId) {
      var box = document.getElementById(containerId);
      if (!box) return;
      var gaya = 'display:block;margin:6px 0;';
      var inp = 'width:100%;padding:8px;border:1px solid var(--stroke-strong,#d1d5db);border-radius:6px;';
      box.innerHTML =
        '<div style="border:1px solid var(--stroke,#e5e7eb);border-radius:8px;padding:12px;">' +
        '<div style="font-weight:700;margin-bottom:4px;">Verifikasi Data</div>' +
        '<div style="font-size:13px;color:var(--ink-3,#4b5563);margin-bottom:8px;">Sebelum booking, pastikan data Anda sudah terdaftar. ' +
        'Isi minimal <strong>dua</strong> data: NIK / No. Rekam Medis + tanggal lahir / no. HP / nama.</div>' +
        '<label style="' + gaya + '">NIK (sesuai KTP)<input id="afya-verif-nik" inputmode="numeric" maxlength="16" style="' + inp + '" placeholder="16 digit NIK"></label>' +
        '<label style="' + gaya + '">No. Rekam Medis<input id="afya-verif-norm" style="' + inp + '" placeholder="Bila ingat nomor rekam medis Anda"></label>' +
        '<label style="' + gaya + '">Nama lengkap<input id="afya-verif-nama" style="' + inp + '" placeholder="Sesuai KTP"></label>' +
        '<label style="' + gaya + '">Tanggal lahir<input id="afya-verif-tgllahir" type="date" style="' + inp + '"></label>' +
        '<label style="' + gaya + '">No. HP / WhatsApp<input id="afya-verif-nohp" inputmode="tel" style="' + inp + '" placeholder="08xxxxxxxxxx"></label>' +
        '<button type="button" onclick="AFYA_VERIF.cekDataSaya()" style="margin-top:8px;padding:9px 16px;border-radius:6px;background:#1d4ed8;color:#fff;border:0;cursor:pointer;">Periksa Data</button>' +
        '<div id="afya-verif-detail" style="margin-top:10px;"></div>' +
        '</div>';
    }
  };
  window.AFYA_VERIF = AFYA_VERIF;

  /* ---------------- Inisialisasi ---------------- */
  document.addEventListener('DOMContentLoaded', function () {
    trackEvent('page_view', document.title || '', { ref: document.referrer || '' });
    muatJadwalAfya();
  });
})();
