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

  /* ---------------- Muat jadwal AFYA ---------------- */
  function muatJadwalAfya() {
    if (!AFYA_CFG.apiUrl) return Promise.resolve(null);
    var url = AFYA_CFG.apiUrl + (AFYA_CFG.apiUrl.indexOf('?') >= 0 ? '&' : '?') +
      'action=getJadwalAfya&branch=' + encodeURIComponent(AFYA_CFG.branch) +
      // Koreksi verifikasi 5 Des 2026 (sw.js meng-cache request ber-action):
      // jadwal harus selalu segar — jangan sampai status "Tidak Praktek"
      // yang basi tersaji dari cache HP pasien.
      '&_ts=' + Date.now();
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.success) {
        window.AFYA_JADWAL = j.data;
        document.dispatchEvent(new CustomEvent('afya-jadwal-ready', { detail: j.data }));
      }
      return window.AFYA_JADWAL;
    }).catch(function () { return null; });
  }
  window.muatJadwalAfya = muatJadwalAfya;

  /** Status dokter pada satu tanggal (default hari ini). Null = tidak ada status khusus. */
  function statusPada_(doctorName, clinic, ymd) {
    if (!window.AFYA_JADWAL || !window.AFYA_JADWAL.statuses) return null;
    var target = ymd || ymd_(new Date());
    var ketemu = null;
    window.AFYA_JADWAL.statuses.forEach(function (s) {
      if (s.doctorName === doctorName && (!clinic || s.clinic === clinic) && s.date === target) ketemu = s;
    });
    return ketemu;
  }
  function statusHariIni_(doctorName, clinic) { return statusPada_(doctorName, clinic, ymd_(new Date())); }

  /**
   * Hasilkan badge status (string HTML) untuk kartu dokter.
   * doctor = objek kartu {name, clinic?}.
   *  - Merah  : Tidak Praktek s/d {berlakuSampai}
   *  - Kuning : Berubah Sementara s/d {berlakuSampai}
   *  - Hijau  : Praktek (jadwal normal)
   */
  function renderStatusBadge_(doctor) {
    var s = doctor ? statusHariIni_(doctor.name, doctor.clinic || '') : null;
    var dasar = 'display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;';
    if (s && s.status === 'TIDAK_PRAKTEK') {
      return '<span class="afya-badge afya-badge-libur" style="' + dasar + 'background:#fde8e8;color:#9b1c1c;">' +
        'Tidak Praktek s/d ' + tglSingkat_(s.berlakuSampai) + '</span>';
    }
    if (s && s.status === 'BERUBAH_SEMENTARA') {
      return '<span class="afya-badge afya-badge-berubah" style="' + dasar + 'background:#fef3c7;color:#92400e;">' +
        'Berubah Sementara s/d ' + tglSingkat_(s.berlakuSampai) + '</span>';
    }
    return '<span class="afya-badge afya-badge-praktek" style="' + dasar + 'background:#def7ec;color:#03543f;">Praktek</span>';
  }
  window.renderStatusBadge_ = renderStatusBadge_;
  window.statusDokterPada_ = statusPada_;

  /**
   * Isi elemen #afya-status-detail (di dialog profil dokter) dengan daftar
   * status khusus dokter tsb 14 hari ke depan + keterangannya. Panggil dari
   * handler buka profil dokter: tampilkanStatusDokter(namaDokter).
   */
  function tampilkanStatusDokter(namaDokter) {
    var box = document.getElementById('afya-status-detail');
    if (!box) return;
    if (!window.AFYA_JADWAL) { box.innerHTML = ''; return; }
    var daftar = (window.AFYA_JADWAL.statuses || []).filter(function (s) { return s.doctorName === namaDokter; });
    if (!daftar.length) {
      box.innerHTML = '<div style="padding:8px 0;color:#03543f;">Jadwal normal — tidak ada perubahan / libur pada 14 hari ke depan.</div>';
      return;
    }
    box.innerHTML = daftar.map(function (s) {
      var warna = s.status === 'TIDAK_PRAKTEK' ? '#9b1c1c' : '#92400e';
      var judul = s.status === 'TIDAK_PRAKTEK' ? 'Tidak Praktek' : 'Berubah Sementara';
      return '<div style="padding:8px 0;border-bottom:1px solid #eee;">' +
        '<strong style="color:' + warna + ';">' + judul + ' — ' + tglSingkat_(s.date) + '</strong><br>' +
        '<span>' + String(s.keterangan || '').replace(/</g, '&lt;') + '</span></div>';
    }).join('');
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
   * kirimBookingAfya(formData) -> Promise<{tercatat:boolean, id?:string, error?:string}>
   * Alur: (1) catat statistik, (2) POST submitBookingAfya ke backend
   * (masuk AntreanBooking -> diproses worker ke AFYA), (3) APA PUN hasilnya,
   * tetap buka WhatsApp petugas (formData.waUrl) seperti alur lama — supaya
   * pasien tidak pernah kehilangan jalur booking.
   */
  function kirimBookingAfya(formData) {
    var f = formData || {};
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
          penjaminan: f.penjaminan || '', petugasWa: f.petugasWa || ''
        })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.success) {
          trackEvent('booking_tercatat_afya', f.dokter || '', { id: j.data && j.data.id });
          return { tercatat: true, id: j.data && j.data.id };
        }
        return { tercatat: false, error: (j && j.error) || 'Backend menolak booking.' };
      }).catch(function (e) {
        return { tercatat: false, error: String(e && e.message || e) };
      });
    }
    return janji.then(function (hasil) {
      // Alur lama TIDAK diubah: pasien tetap lanjut ke WhatsApp petugas.
      if (f.waUrl) {
        trackEvent('booking_click_wa', f.dokter || '', { tercatat: hasil.tercatat });
        window.open(f.waUrl, '_blank');
      }
      return hasil;
    });
  }
  window.kirimBookingAfya = kirimBookingAfya;

  /* ---------------- Inisialisasi ---------------- */
  document.addEventListener('DOMContentLoaded', function () {
    trackEvent('page_view', document.title || '', { ref: document.referrer || '' });
    muatJadwalAfya();
  });
})();
