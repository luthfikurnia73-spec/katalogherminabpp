'use strict';
/* ============================================================
   KATALOG RS HERMINA BALIKPAPAN — situs live permanen
   Logika meniru persis situs live: endpoint & aksi Apps Script yang sama,
   format pesan WhatsApp yang sama, alur admin yang sama.
   ============================================================ */
const API_URL = 'https://script.google.com/macros/s/AKfycbzgzEkdr4DHS39WtneK1wkxgkHhVoE-Qnwk8-dd70M3w2WeaYoys7FA3bIaS3U4DYrz0A/exec';
window.API_URL = API_URL; // dipakai jadwal-afya.js
const WA_NUMBER = '628115555123';
const SPGDT_NUMBER = '6281257793819';
const DEFAULT_SET = {
  hero_title: 'Layanan kesehatan keluarga, dekat dari rumah Anda.',
  hero_text: 'Lihat promo, katalog Paket MCU, paket layanan, jadwal dokter, dan daftar telemedicine dari satu halaman.',
  greeting_paket: 'Halo Bapak/ Ibu', greeting_tele: 'Halo Ibu', greeting_booking: 'Halo Bapak/ Ibu',
  mcu_note: 'Tarif 2026. Rincian pemeriksaan dan total harga per paket. Syarat dan ketentuan berlaku.',
  jadwal_update: '', /* tidak dipakai lagi: #jadwalUpdate selalu dari generatedAt data sinkron AFYA */
  jadwal_note: 'Jadwal dokter sewaktu-waktu dapat berubah. Bisa chat petugas dan Instagram kami untuk info lebih lanjut :)',
  instagram_url: 'https://www.instagram.com/rsuherminabalikpapan', instagram_label: '@rsuherminabalikpapan',
  info_nonbpjs: 'Poliklinik Padma (Non BPJS). Pendaftaran: 08115422525 (chat only) atau aplikasi Halo Hermina.',
  info_bpjs: 'Poliklinik Kamala (BPJS). Pendaftaran melalui Mobile JKN.',
  jkn_android: 'https://play.google.com/store/apps/details?id=app.bpjs.mobile&hl=id',
  jkn_ios: 'https://apps.apple.com/id/app/mobile-jkn/id1237601115',
  spgdt_text: 'IGD & Layanan SPGDT 24 Jam',
  spgdt_sub: 'Ambulans dan gawat darurat, ketuk untuk chat WhatsApp',
  spgdt_message: 'Halo SPGDT RS Hermina Balikpapan, saya membutuhkan bantuan IGD/ambulans.',
  footer_text: 'Tarif dan jadwal dapat berubah; konfirmasi ke petugas sebelum datang. Call Center Hermina 1500-488 · herminahospitals.com',
  doctor_sync: 'on'
};
const DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];
const S = {
  promos: [], mcu: [], packages: [], contacts: [],
  set: Object.assign({}, DEFAULT_SET), groups: [],
  mcuCat: '', pkgCat: '', payer: '', tanggal: '', docLimit: 24,
  token: sessionStorage.getItem('hm_token') || '',
  admin: (() => { try { return JSON.parse(sessionStorage.getItem('hm_admin') || 'null'); } catch (e) { return null; } })()
};
let BOOK = null, ORDER = { kind: 'mcu', item: null, opts: [] }, RS = 0, NT = [];
const NK = 'hm_notif_seen', NF = 'hm_notif_first';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean);
const rp = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
const safeUrl = u => { u = String(u || '').trim(); return /^https?:\/\//i.test(u) ? u : ''; };
const waLink = (num, msg) => 'https://wa.me/' + num + '?text=' + encodeURIComponent(msg);
const initials = name => String(name || '?').replace(/^(drg?|dr)\.\s*/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const AV = ['av1', 'av2', 'av3', 'av4', 'av5', 'av6'];
const avClass = name => AV[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % AV.length];

/* Istilah yang terlihat pengguna: sistem rumah sakit disebut SIM-RS.
   Nama file/fungsi internal lama tidak diubah agar sinkron tetap jalan. */
const istilahTampil_ = s => String(s == null ? '' : s).replace(/\bAFYA\b/g, 'SIM-RS');

/* ---------- Poster paket (9 poster promo RS, hm-v26) ----------
   Paket yang sudah ada di backend hanya ditempeli posternya. Empat
   paket yang belum ada di backend ditambahkan statis di bawah dan
   digabung ke daftar yang sama; data backend tidak ditimpa. */
const POSTER_PAKET_ = [
  { cocok: ['ct scan coronary calcium score', 'coronary calcium score'], poster: 'poster-ct-scan-coronary-calcium-score.jpg', alt: 'Poster CT Scan Coronary Calcium Score 128 Slice, harga khusus Rp1.539.000' },
  { cocok: ['promo vaksin hpv gardasil 9', 'vaksin hpv gardasil 9'], poster: 'poster-vaksin-hpv-gardasil-9.jpg', alt: 'Poster Promo Vaksin HPV Gardasil 9' },
  { cocok: ['paket vaksin umroh haji meningitis polio', 'vaksin umroh haji'], poster: 'poster-vaksin-umroh-haji.jpg', alt: 'Poster Paket Vaksin Umroh dan Haji Meningitis plus Polio' },
  { cocok: ['promo vaksinasi influenza pneumonia dewasa'], poster: 'poster-vaksin-influenza-pneumonia-dewasa.jpg', alt: 'Poster Promo Vaksinasi Influenza dan Pneumonia untuk dewasa' },
  { cocok: ['promo vaksinasi influenza pneumonia anak'], poster: 'poster-vaksin-influenza-pneumonia-anak.jpg', alt: 'Poster Promo Vaksinasi Influenza dan Pneumonia untuk anak' },
  { cocok: ['layanan home care', 'home care'], poster: 'poster-layanan-home-care.jpg', alt: 'Poster Layanan Home Care: Perawat Homecare, Nebu Homecare, dan Infus Vitamin' },
  { cocok: ['paket sirkumsisi'], poster: 'poster-paket-sirkumsisi.jpg', alt: 'Poster Paket Sirkumsisi' },
  { cocok: ['paket pemeriksaan gigi'], poster: 'poster-paket-pemeriksaan-gigi.jpg', alt: 'Poster Paket Pemeriksaan Gigi' },
  { cocok: ['paket skrining mata', 'skrining miopia anak'], poster: 'poster-paket-skrining-mata.jpg', alt: 'Poster Paket Skrining Mata, Skrining Miopia pada Anak Rp283.000' }
];
const PAKET_POSTER_STATIS_ = [
  {
    id: 'POSTER-CT-CALCIUM', name: 'CT Scan Coronary Calcium Score (128 Slice)', category: 'Jantung',
    description: 'Kenali yang tak terlihat, jaga jantung tetap sehat.',
    details: 'Manfaat pemeriksaan:\nMelihat adanya penumpukan kalsium pada pembuluh darah koroner\nMembantu menilai risiko penyakit jantung koroner\nMendukung dokter dalam menentukan langkah pencegahan dan tindak lanjut',
    options: 'CT Scan Coronary Calcium Score (128 Slice)|1539000', terms: '', note: 'Harga khusus sesuai poster.'
  },
  {
    id: 'POSTER-SIRKUMSISI', name: 'Paket Sirkumsisi', category: 'Bedah',
    description: 'Perawatan aman, nyaman, dan profesional untuk si kecil yang lebih sehat.',
    details: 'Prosedur aman dan modern\nDitangani oleh dokter spesialis\nPemulihan cepat dan nyaman\nPelayanan ramah dan profesional',
    options: 'Paket Sirkumsisi Anestesi Lokal dengan Spesialis Bedah|3675000\nPaket Sirkumsisi Anestesi Umum dengan Spesialis Bedah Umum|5475000\nPaket Sirkumsisi Anestesi Umum dengan Spesialis Bedah Anak|6875000',
    terms: '', note: ''
  },
  {
    id: 'POSTER-GIGI', name: 'Paket Pemeriksaan Gigi', category: 'Gigi',
    description: 'Senyum sehat, percaya diri setiap hari.',
    details: 'Prosedur aman dan modern\nDitangani oleh dokter spesialis\nPemulihan cepat dan nyaman\nPelayanan ramah dan profesional',
    options: 'Paket Scalling 1 Rahang|380000\nPaket Scalling 2 Rahang|642000\nPaket Skrining kesehatan gigi dengan dokter gigi umum|125000\nPaket Skrining kesehatan gigi dengan dokter gigi spesialis|230000',
    terms: '', note: ''
  },
  {
    id: 'POSTER-MATA', name: 'Paket Skrining Mata', category: 'Mata',
    description: 'Deteksi dini, lindungi penglihatan si kecil untuk masa depan yang lebih cerah.',
    details: 'Manfaat skrining miopia:\nDeteksi dini gangguan penglihatan\nMembantu mencegah miopia memburuk\nSolusi tepat untuk gaya hidup anak\nMenjaga kualitas penglihatan jangka panjang',
    options: 'Paket Skrining Miopia pada Anak|283000', terms: '', note: ''
  }
];
const kunciPaket_ = s => String(s || '').toLowerCase().replace(/&/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
function posterUntukPaket_(paket) {
  const kunci = kunciPaket_(paket && paket.name);
  return POSTER_PAKET_.find(d => d.cocok.some(c => kunci === c || kunci.includes(c))) || null;
}
function gabungPaketPoster_(daftar) {
  const hasil = (Array.isArray(daftar) ? daftar : []).map(p => Object.assign({}, p));
  hasil.forEach(p => {
    const d = posterUntukPaket_(p);
    if (d && !p.poster) { p.poster = d.poster; p.posterAlt = d.alt; }
  });
  PAKET_POSTER_STATIS_.forEach(statis => {
    const ada = hasil.find(p => kunciPaket_(p.name) === kunciPaket_(statis.name));
    if (ada) {
      const d = posterUntukPaket_(ada);
      if (d && !ada.poster) { ada.poster = d.poster; ada.posterAlt = d.alt; }
    } else {
      const baru = Object.assign({}, statis, { statisPoster: true });
      const d = posterUntukPaket_(baru);
      if (d) { baru.poster = d.poster; baru.posterAlt = d.alt; }
      hasil.push(baru);
    }
  });
  return hasil;
}
const POSTER_TRANSPARAN_ = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
function posterPaketHtml_(paket) {
  if (!paket || !paket.poster) return '';
  /* src awal piksel transparan: file poster di repo berisi teks base64
     (bukan biner JPEG), jadi gambar asli dipasang loader di bawah
     sebagai Blob URL. Kotak 4:5 tetap ter-reserve, tanpa ikon rusak. */
  return `<button type="button" class="poster-paket" data-poster="${esc(paket.poster)}" data-poster-alt="${esc(paket.posterAlt || ('Poster ' + paket.name))}" aria-label="Lihat poster ${esc(paket.name)} ukuran besar"><img src="${POSTER_TRANSPARAN_}" alt="${esc(paket.posterAlt || ('Poster ' + paket.name))}" width="640" height="800" decoding="async" /></button>`;
}
/* ---------- Loader poster: fetch teks base64 -> Blob URL ----------
   File poster-*.jpg di repo tersimpan sebagai string base64, bukan
   biner JPEG, sehingga tidak bisa langsung jadi src img. Loader ini
   mengambil filenya, mendekode base64 menjadi Blob image/jpeg, lalu
   memasang objectURL-nya. Lazy lewat IntersectionObserver (hanya
   saat kartu/detail terlihat), satu fetch per poster (cache promise),
   lightbox memakai objectURL yang sama. Gagal -> poster disembunyikan
   rapi, kartu tetap utuh. Bila suatu saat file terunggah sebagai
   biner JPEG sungguhan, byte-nya langsung dipakai apa adanya. */
const POSTER_CACHE_ = new Map(); /* nama file -> Promise<objectURL> */
let POSTER_OBSERVER_ = null;
function byteDariBase64Poster_(teks) {
  let b64 = String(teks || '').trim();
  const koma = b64.indexOf(',');
  if (/^data:/i.test(b64) && koma >= 0) b64 = b64.slice(koma + 1);
  b64 = b64.replace(/\s+/g, '');
  if (!b64 || b64.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    throw new Error('Poster bukan base64 yang valid');
  }
  const bin = atob(b64);
  const byte = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 32768) {
    const akhir = Math.min(i + 32768, bin.length);
    for (let j = i; j < akhir; j++) byte[j] = bin.charCodeAt(j);
  }
  return byte;
}
async function ambilPosterBlobUrl_(src) {
  const r = await fetch(src);
  if (!r.ok) throw new Error('Poster gagal diambil: HTTP ' + r.status);
  let byte = new Uint8Array(await r.arrayBuffer());
  const jpeg = b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8;
  if (!jpeg(byte)) byte = byteDariBase64Poster_(new TextDecoder().decode(byte));
  if (!jpeg(byte)) throw new Error('Poster bukan JPEG yang valid');
  return URL.createObjectURL(new Blob([byte], { type: 'image/jpeg' }));
}
function muatPoster_(src) {
  if (!POSTER_CACHE_.has(src)) {
    const janji = ambilPosterBlobUrl_(src).catch(err => {
      POSTER_CACHE_.delete(src); /* gagal tidak di-cache: render berikut boleh mencoba lagi */
      throw err;
    });
    POSTER_CACHE_.set(src, janji);
  }
  return POSTER_CACHE_.get(src);
}
function sembunyikanPoster_(tombol) {
  if (!tombol) return;
  tombol.hidden = true;
  const bungkus = tombol.parentElement;
  if (bungkus && bungkus.id === 'paketPosterWrap') bungkus.hidden = true;
}
function tampilkanPoster_(tombol) {
  const img = tombol && tombol.querySelector('img');
  if (!img || img.dataset.muatPoster) return;
  img.dataset.muatPoster = 'proses';
  muatPoster_(tombol.dataset.poster).then(url => {
    img.src = url;
    img.dataset.muatPoster = 'selesai';
  }).catch(() => sembunyikanPoster_(tombol));
}
function amatiPoster_(tombol) {
  if (typeof IntersectionObserver !== 'function') { tampilkanPoster_(tombol); return; }
  if (!POSTER_OBSERVER_) {
    POSTER_OBSERVER_ = new IntersectionObserver(entri => {
      entri.forEach(e => {
        if (e.isIntersecting) {
          POSTER_OBSERVER_.unobserve(e.target);
          tampilkanPoster_(e.target);
        }
      });
    }, { rootMargin: '240px 0px' });
  }
  POSTER_OBSERVER_.observe(tombol);
}
let POSTER_RETURN_ = null;
let POSTER_LIGHTBOX_SEQ_ = 0;
async function bukaPoster_(src, alt, pemicu) {
  const box = $('posterLightbox'), img = $('posterLightboxImg');
  if (!box || !img || !src) return;
  const seq = ++POSTER_LIGHTBOX_SEQ_;
  POSTER_RETURN_ = pemicu || document.activeElement;
  let url;
  try {
    url = await muatPoster_(src); /* objectURL sama dengan kartu/detail */
  } catch (e) {
    if (seq === POSTER_LIGHTBOX_SEQ_) sembunyikanPoster_(pemicu);
    return;
  }
  if (seq !== POSTER_LIGHTBOX_SEQ_) return; /* sudah ditutup/diganti saat memuat */
  img.src = url; img.alt = alt || 'Poster paket';
  box.hidden = false; box.classList.add('show');
  const tutup = $('posterLightboxClose'); if (tutup) tutup.focus({ preventScroll: true });
}
function tutupPoster_() {
  const box = $('posterLightbox'), img = $('posterLightboxImg');
  POSTER_LIGHTBOX_SEQ_++; /* batalkan pembukaan yang masih memuat */
  if (!box || !box.classList.contains('show')) return;
  box.classList.remove('show'); box.hidden = true;
  if (img) img.removeAttribute('src');
  if (POSTER_RETURN_ && POSTER_RETURN_.isConnected !== false) POSTER_RETURN_.focus({ preventScroll: true });
  POSTER_RETURN_ = null;
}
function ikatPoster_(root) {
  if (!root) return;
  root.querySelectorAll('[data-poster]').forEach(b => {
    if (b.dataset.posterTerikat) return;
    b.dataset.posterTerikat = '1';
    b.addEventListener('click', () => bukaPoster_(b.dataset.poster, b.dataset.posterAlt, b));
    amatiPoster_(b);
  });
}
S.packages = gabungPaketPoster_([]);

const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

function toast(msg, ms) {
  const t = $('toast'); if (!t) return;
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms || 2600);
}

/* Tunda render pencarian sampai ketikan berhenti sejenak (120 ms):
   hasil akhir sama, render per ketikan yang terbuang dihindari. */
const debounce = (fn, ms) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms || 120); }; };

/* ---------- API (pola sama seperti live) ---------- */
async function apiGet(action) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(API_URL + '?action=' + action, { signal: ctl.signal });
    const j = await r.json();
    if (!j.success) throw new Error(j.error || 'Gagal memuat data');
    return j.data;
  } finally { clearTimeout(to); }
}
async function apiPost(body) {
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: ctl.signal });
    return await r.json();
  } finally { clearTimeout(to); }
}
function logLead(name, service, notes) {
  apiPost({ action: 'submitLead', name: name, service: service, notes: notes }).catch(() => {});
}
/* Kunjungan tercatat (statistik katalog) */
try {
  let v = localStorage.getItem('vid');
  if (!v) { v = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('vid', v); }
  apiPost({ action: 'trackVisit', vid: v, page: 'home' }).catch(() => {});
} catch (e) {}

/* ---------- Kontak petugas ---------- */
function forPurpose(p) {
  const list = S.contacts.filter(c => String(c.purposes || 'paket').split(',').map(x => x.trim()).includes(p));
  if (list.length) return list;
  return p === 'igd' ? [{ label: 'SPGDT 24 Jam', number: SPGDT_NUMBER }] : [{ label: 'Pendaftaran', number: WA_NUMBER }];
}
const PURPOSE_LABEL = { paket: 'Petugas Pemesanan Paket', booking: 'Petugas Booking', telemedicine: 'Petugas Telemedicine', igd: 'Petugas SPGDT (IGD)' };
function purposeLabel(purpose) {
  const key = String(purpose || '').trim().toLowerCase();
  return PURPOSE_LABEL[key] || 'Petugas';
}
function staffRadios(el, purpose, name) {
  if (!el) return;
  el.innerHTML = forPurpose(purpose).map((c, i) =>
    `<label class="staff-opt"><input type="radio" name="${name}" value="${i}" ${i === 0 ? 'checked' : ''}><span class="av ${avClass(c.label)}">${esc(initials(c.label))}</span><span class="staff-meta"><b>${esc(c.label)}</b><small>${esc(purposeLabel(purpose))}</small></span></label>`).join('');
}
function pickedStaff(purpose, name) {
  const r = document.querySelector(`input[name="${name}"]:checked`);
  return forPurpose(purpose)[r ? +r.value : 0];
}
function staffBtns(msg) {
  return forPurpose('paket').map(c => `<a class="btn ghost" target="_blank" rel="noopener" href="${waLink(c.number, 'Halo ' + c.label + ', ' + msg)}">${esc(c.label)}</a>`).join('');
}

/* ---------- Muat data (cache lokal + backend non-dokter) ---------- */
/* ALL IN SIM-RS (perintah pengguna 15 Des 2026): nama dokter, klinik,
   spesialisasi, hari, jam, dan penjamin yang TAMPIL hanya dari data
   sinkron SIM-RS (jadwal-afya-data.json) — verbatim, titik/koma/kapital
   persis. Daftar dokter di database (sheet Doctors) TIDAK DIBACA LAGI:
   tidak ada pengambilan daftar dokter backend, tidak ada foto/nama
   database yang ditempel, tidak ada fallback kartu dari database.
   Bila data sinkron belum tiba
   atau gagal, daftar dokter kosong jujur (lihat keadaanJadwalKosong_). */
const namaNorm_ = s => String(s || '').replace(/\u00a0/g, ' ').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean).join(' ');
const SPEC_SEMBUNYI_ = ['dokter umum', 'umum', 'kedokteran umum', 'general practitioner',
  'fisioterapis', 'fisioterapi', 'physiotherapist', 'physiotherapy'];
function buildGroups() {
  const afya = (window.AFYA_JADWAL && Array.isArray(AFYA_JADWAL.doctors) && AFYA_JADWAL.doctors.length)
    ? AFYA_JADWAL.doctors : null;
  if (!afya) { S.groups = []; return; } /* kosong jujur, bukan database */
  /* SIM-RS satu-satunya sumber: satu kartu per nama+klinik SIM-RS
     (verbatim), jadwal dari SIM-RS, kanal dari SIM-RS. Semua dokter
     SIM-RS tampil kecuali Dokter Umum & Fisioterapis (aturan berlaku).
     Avatar kartu = inisial nama SIM-RS, bukan foto database. */
  const map = {};
  afya.forEach(r => {
    if (SPEC_SEMBUNYI_.includes(String(r.specialization || '').trim().toLowerCase())) return;
    const k = r.name + '|' + (r.clinic || '');
    const kanalRow = r.kanal ? (String(r.kanal).toUpperCase() === 'PADMA' ? 'PADMA' : 'MOBILE_JKN') : null;
    const g = map[k] || (map[k] = {
      name: r.name, spec: r.specialization, clinic: r.clinic || '',
      kanal: kanalRow, payer: '', days: {}, afya: true,
      /* Dokter hanya-Holiday (tidak praktek, tanpa jadwal Regular):
         tetap dimunculkan dgn keterangan rentang, tidak bisa dibooking. */
      holidayOnly: !!r.holidayOnly,
      _payerSimrs: r.payer || '',
      _lc: (r.name + ' ' + (r.specialization || '') + ' ' + (r.clinic || '')).toLowerCase()
    });
    if (!g.kanal && kanalRow) g.kanal = kanalRow;
    if (r.day && r.schedule) {
      const ada = g.days[r.day] ? g.days[r.day].split(' / ') : [];
      if (!ada.includes(r.schedule)) ada.push(r.schedule);
      g.days[r.day] = ada.join(' / ');
    }
  });
  S.groups = Object.values(map)
    /* Yang tidak dimunculkan hanya yang tidak aktif; dokter tidak
       praktek (Holiday) tetap tampil agar pasien tahu kapan praktek lagi. */
    .filter(g => Object.keys(g.days).length || g.holidayOnly)
    .map(g => {
    /* Penjamin mengikuti KANAL SIM-RS: Padma = Non BPJS, Mobile JKN = BPJS. */
    g.payer = g.kanal ? (g.kanal === 'PADMA' ? 'Non BPJS' : 'BPJS') : g._payerSimrs;
    delete g._payerSimrs;
    return g;
  }).sort((a, b) => a.spec.localeCompare(b.spec) || a.name.localeCompare(b.name) || a.clinic.localeCompare(b.clinic));
}
/* Keadaan kosong daftar dokter: jujur soal sumber SIM-RS.
   '' bila data sinkron sudah ada (kosong berarti filter tidak cocok). */
function keadaanJadwalKosong_() {
  if (window.AFYA_JADWAL) return '';
  if (AFYA_GAGAL) return '<p class="hint">Jadwal dokter gagal dimuat dari SIM-RS. Periksa koneksi Anda.</p>' +
    '<p><button type="button" class="btn primary" data-retry-jadwal="1">Coba Lagi</button></p>';
  return '<p class="hint">Jadwal dokter sedang dimuat dari SIM-RS…</p>';
}
function bindRetryJadwal_(root) {
  if (!root) return;
  root.querySelectorAll('[data-retry-jadwal]').forEach(b => b.addEventListener('click', () => {
    b.disabled = true; b.textContent = 'Memuat…';
    if (window.muatJadwalAfya) muatJadwalAfya();
  }));
}
let AFYA_GAGAL = false; /* true bila data sinkron AFYA gagal dimuat (statis + backend) */
function renderJadwalUpdate() {
  /* #jadwalUpdate HANYA dari waktu sinkron nyata (generatedAt data AFYA).
     Dulu diisi applySettings dari setting jadwal_update ('Oktober 2026')
     dan menimpa isian generatedAt setiap renderAll — tanggal palsu. */
  const ju = $('jadwalUpdate'); if (!ju) return;
  if (window.AFYA_JADWAL && AFYA_JADWAL.generatedAt && window.formatWaktuSinkron_)
    ju.textContent = formatWaktuSinkron_(AFYA_JADWAL.generatedAt);
  else if (window.AFYA_JADWAL)
    ju.textContent = 'sesuai data sinkron terakhir';
  else if (AFYA_GAGAL)
    ju.textContent = 'belum tersinkron — konfirmasi jadwal ke petugas';
  else
    ju.textContent = '…';
}
function applySettings() {
  const map = { heroTitle: 'hero_title', heroText: 'hero_text', mcuNote: 'mcu_note', jadwalNote: 'jadwal_note', spgdtText: 'spgdt_text', spgdtSub: 'spgdt_sub', footerText: 'footer_text' };
  Object.keys(map).forEach(id => { const el = $(id); if (el) el.textContent = istilahTampil_(S.set[map[id]] || ''); });
  renderJadwalUpdate();
  const ig = forPurpose('igd')[0];
  $('spgdtBar').onclick = () => window.open(waLink(ig.number, S.set.spgdt_message || ''), '_blank', 'noopener');
  $('emgLink').onclick = () => { location.href = 'tel:+' + ig.number; };
  const emgBig = $('emgBigBtn'); if (emgBig) emgBig.onclick = () => { location.href = 'tel:+' + ig.number; };
  const spgdtCall = $('spgdtCallBtn'); if (spgdtCall) spgdtCall.onclick = () => { location.href = 'tel:+' + ig.number; };
  const spgdtWa = $('spgdtWaBtn'); if (spgdtWa) spgdtWa.onclick = () => window.open(waLink(ig.number, S.set.spgdt_message || ''), '_blank', 'noopener');
  $('igBtn').onclick = () => window.open(safeUrl(S.set.instagram_url) || '#', '_blank', 'noopener');
  $('igBtn').textContent = 'Instagram RS ' + (S.set.instagram_label || '');
}
let LOAD_FAILED = false; /* true bila muat data terakhir gagal & tidak ada cache */
async function loadAll(silent) {
  try {
    const c = JSON.parse(localStorage.getItem('hm_cache') || 'null');
    if (c && !S.promos.length) {
      Object.assign(S, { promos: c.p, mcu: c.m, packages: gabungPaketPoster_(c.k), contacts: c.c });
      S.set = Object.assign({}, DEFAULT_SET, c.s); buildGroups(); renderAll();
    }
  } catch (e) {}
  try {
    /* Daftar dokter TIDAK diambil dari backend (ALL IN SIM-RS). */
    const [p, m, k, c, st] = await Promise.all([apiGet('getPromos'), apiGet('getMcu'), apiGet('getPackages'), apiGet('getContacts'), apiGet('getSettings')]);
    Object.assign(S, { promos: p || [], mcu: m || [], packages: gabungPaketPoster_(k || []), contacts: c || [] });
    S.set = Object.assign({}, DEFAULT_SET, st || {});
    try { localStorage.setItem('hm_cache', JSON.stringify({ p, m, k, c, s: st })); } catch (e) {}
    LOAD_FAILED = false;
    DATA_BACKEND_SIAP_ = true;
    buildGroups(); renderAll();
  } catch (e) {
    LOAD_FAILED = !S.promos.length && !S.packages.length;
    if (LOAD_FAILED && !silent) toast('Gagal memuat data dari server. Periksa koneksi Anda.', 4000);
    DATA_BACKEND_SIAP_ = true;
    renderAll();
  }
}
function renderAll() {
  applySettings(); renderMcuChips(); renderMcu();
  renderPkgChips(); renderPkgs(); renderPayer(); fillSpecs(); renderDoctors(); renderPopDocs(); fillTele(); fillAmb(); renderKonsul();
  openFromHash();
}

/* ---------- Promo aktif (rekomendasi) ---------- */
function activePromos() {
  const today = new Date().toISOString().slice(0, 10);
  return S.promos.filter(p => String(p.isActive) !== 'false' && p.isActive !== false &&
    (!p.startDate || String(p.startDate).slice(0, 10) <= today) && (!p.endDate || String(p.endDate).slice(0, 10) >= today));
}
/* ---------- Deep link + mesin share bersama (hm-v33) ----------
   Kunci item: id bila ada, selain itu slug nama ternormalisasi.
   Dokter: #dr=<nama>~<klinik> (tautan lama #dr=<nama> dan
   #dr=<nama>~bpjs tetap bekerja, lihat gi()). Paket #paket=,
   promo #promo=, MCU #mcu=. */
const slugKunci_ = s => namaNorm_(s).replace(/ /g, '-');
function kunciItem_(it, fieldNama) {
  const id = it && it.id != null ? String(it.id).trim() : '';
  if (id) return encodeURIComponent(id);
  return slugKunci_(it && it[fieldNama || 'name']);
}
function cariItem_(list, kunci, fieldNama) {
  let k = String(kunci || '');
  try { k = decodeURIComponent(k); } catch (e) {}
  if (!k || !Array.isArray(list)) return -1;
  let i = list.findIndex(it => it && it.id != null && String(it.id) === k);
  if (i >= 0) return i;
  const slug = slugKunci_(k), norm = namaNorm_(k);
  i = list.findIndex(it => it && slugKunci_(it[fieldNama || 'name']) === slug);
  if (i >= 0) return i;
  return list.findIndex(it => it && namaNorm_(it[fieldNama || 'name']) === norm);
}
const urlDasar_ = () => location.origin + location.pathname;
function urlItem_(kind, idx) {
  const it = kind === 'mcu' ? S.mcu[idx] : kind === 'promo' ? S.promos[idx] : S.packages[idx];
  if (!it) return urlDasar_();
  const param = kind === 'mcu' ? 'mcu' : kind === 'promo' ? 'promo' : 'paket';
  return urlDasar_() + '#' + param + '=' + kunciItem_(it, kind === 'promo' ? 'title' : 'name');
}
const SHARE_SVG_ = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>';
function labelShareItem_(kind, it) {
  const nama = istilahTampil_(kind === 'promo' ? (it && it.title) : (it && it.name)) || '';
  if (kind === 'dokter') return 'jadwal ' + nama;
  if (kind === 'promo') return /^promo\b/i.test(nama) ? nama : 'Promo ' + nama;
  if (kind === 'mcu') return /^paket mcu\b/i.test(nama) ? nama : 'Paket MCU ' + nama;
  return /^paket\b/i.test(nama) ? nama : 'Paket ' + nama;
}
function shareBtnHtml_(kind, idx, label, ikonSaja) {
  return `<button type="button" class="btn ghost share-btn${ikonSaja ? ' share-ikon' : ''}" data-share-kind="${kind}" data-share-idx="${idx}" aria-label="Bagikan ${esc(label)}">${SHARE_SVG_}${ikonSaja ? '' : '<span>Bagikan</span>'}</button>`;
}
function ikatShare_(root) {
  if (!root) return;
  root.querySelectorAll('[data-share-kind]').forEach(b => {
    if (b.dataset.shareTerikat) return;
    b.dataset.shareTerikat = '1';
    b.addEventListener('click', e => { e.stopPropagation(); shareItem_(b.dataset.shareKind, +b.dataset.shareIdx); });
  });
}
function catatShare_(payload, method) {
  try { if (window.trackEvent) trackEvent('share', payload.label, { kind: payload.kind, method }); } catch (e) {}
}
function payloadDokter_(g) {
  const baris = ['Jadwal ' + g.name + ' — RS Hermina Balikpapan'];
  const sub = [g.spec, g.clinic].filter(Boolean).join(' · ');
  if (sub) baris.push(sub);
  if (labelPoli_(g)) baris.push('Penjamin: ' + labelPoli_(g));
  let keterangan = '';
  try {
    const r = window.rentangStatusDokter_ ? rentangStatusDokter_(g.name, g.clinic || '') : [];
    if (r && r[0] && r[0].keterangan) keterangan = String(r[0].keterangan).trim();
    var statusJenis = r && r[0] ? r[0].status : '';
  } catch (e) { keterangan = ''; }
  if (g.holidayOnly) {
    baris.push('Status: Tidak praktek.' + (keterangan ? ' ' + keterangan : ' Belum ada jadwal praktek reguler.'));
  } else {
    const jadwal = DAYS.filter(d => g.days[d]).map(d => d + ' ' + g.days[d]).join('; ');
    if (jadwal) baris.push('Jadwal: ' + jadwal + (/\bWITA\b/i.test(jadwal) ? '' : ' WITA'));
    if (keterangan) {
      const awalan = statusJenis === 'TIDAK_PRAKTEK' ? 'Tidak praktek: '
        : statusJenis === 'BERUBAH_SEMENTARA' ? 'Jadwal berubah sementara: ' : '';
      baris.push('Status: ' + awalan + keterangan);
    }
  }
  baris.push(isJkn_(g)
    ? 'Pendaftaran melalui aplikasi Mobile JKN.'
    : 'Booking melalui katalog ini atau WhatsApp petugas.');
  return { kind: 'dokter', label: g.name, title: 'Jadwal ' + g.name,
    text: istilahTampil_(baris.join('\n')), url: urlDasar_() + '#dr=' + drKey(g) };
}
function payloadItem_(kind, idx) {
  const it = kind === 'mcu' ? S.mcu[idx] : kind === 'promo' ? S.promos[idx] : S.packages[idx];
  if (!it) return null;
  const nama = kind === 'promo' ? it.title : it.name;
  const baris = [nama + ' — RS Hermina Balikpapan'];
  if (it.category) baris.push('Kategori: ' + it.category);
  if (kind === 'pkg') {
    const harga = pkgPrice(it);
    if (harga) {
      baris.push('Harga mulai ' + rp(harga));
      const termurah = opts(it).filter(o => o.price > 0).sort((a, b) => a.price - b.price)[0];
      if (termurah && termurah.label) baris.push('Pilihan termurah: ' + termurah.label + ' (' + rp(termurah.price) + ')');
    } else baris.push('Harga: lihat rincian di katalog.');
    if (it.poster) baris.push('Brosur tersedia di katalog.');
  } else if (kind === 'promo') {
    if (it.price) baris.push('Harga: ' + rp(it.price));
    if (it.discountDetails) baris.push('Diskon: ' + it.discountDetails);
    const tgl = v => { const s = String(v || '').slice(0, 10); return validYmd_(s) ? tglIndonesia_(s) : s; };
    if (it.startDate || it.endDate)
      baris.push('Periode: ' + [tgl(it.startDate), tgl(it.endDate)].filter(Boolean).join(' – '));
  } else {
    baris.push(lines(it.items).length + ' pemeriksaan');
    if (it.total) baris.push('Total: ' + rp(it.total));
  }
  return { kind, label: nama, title: nama, text: istilahTampil_(baris.join('\n')), url: urlItem_(kind, idx) };
}
function shareItem_(kind, idx) {
  const payload = kind === 'dokter'
    ? (S.groups[idx] ? payloadDokter_(S.groups[idx]) : null)
    : payloadItem_(kind, idx);
  if (payload) doShare_(payload);
}
let SHARE_AKTIF_ = null;
async function doShare_(payload) {
  if (navigator.share) {
    try {
      await navigator.share({ title: payload.title, text: payload.text, url: payload.url });
      catatShare_(payload, 'web-share');
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; /* pengguna membatalkan: diam */
      /* gagal lain: lanjut ke sheet cadangan */
    }
  }
  bukaShareFallback_(payload);
}
async function salinTeks_(teks) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(teks);
      return true;
    }
  } catch (e) { /* lanjut fallback textarea */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = teks;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
    document.body.appendChild(ta);
    ta.select(); ta.setSelectionRange(0, teks.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch (e) { return false; }
}
let SHARE_RETURN_ = null;
function bukaShareFallback_(payload) {
  const box = $('shareFallback');
  if (!box) { /* tanpa sheet cadangan: salin langsung */
    salinTeks_(payload.text + '\n' + payload.url).then(ok => {
      if (ok) catatShare_(payload, 'salin');
      toast(ok ? 'Tautan disalin.' : payload.url, ok ? 2600 : 5000);
    });
    return;
  }
  SHARE_AKTIF_ = payload;
  SHARE_RETURN_ = document.activeElement;
  $('sharePreview').textContent = payload.text + '\n' + payload.url;
  const wa = $('shareWaBtn');
  wa.href = 'https://wa.me/?text=' + encodeURIComponent(payload.text + '\n' + payload.url);
  if (!box.dataset.terikat) {
    box.dataset.terikat = '1';
    wa.addEventListener('click', () => { if (SHARE_AKTIF_) catatShare_(SHARE_AKTIF_, 'whatsapp'); });
    $('shareCopyBtn').addEventListener('click', async () => {
      if (!SHARE_AKTIF_) return;
      const ok = await salinTeks_(SHARE_AKTIF_.text + '\n' + SHARE_AKTIF_.url);
      if (ok) catatShare_(SHARE_AKTIF_, 'salin');
      toast(ok ? 'Tautan disalin.' : 'Gagal menyalin tautan. Salin manual dari pratinjau di atas.', ok ? 2600 : 4000);
      if (ok) tutupShareFallback_();
    });
    $('shareCloseBtn').addEventListener('click', tutupShareFallback_);
    box.addEventListener('click', e => { if (e.target === box) tutupShareFallback_(); });
  }
  box.hidden = false; box.classList.add('show');
  const salin = $('shareCopyBtn'); if (salin) salin.focus({ preventScroll: true });
}
function tutupShareFallback_() {
  const box = $('shareFallback');
  if (!box || !box.classList.contains('show')) return;
  box.classList.remove('show'); box.hidden = true;
  SHARE_AKTIF_ = null;
  if (SHARE_RETURN_ && SHARE_RETURN_.isConnected !== false) {
    try { SHARE_RETURN_.focus({ preventScroll: true }); } catch (e) {}
  }
  SHARE_RETURN_ = null;
}

const REDUCED_MOTION = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } };

/* ---------- Chips kategori generik ---------- */
function chipRow(el, values, current, cb) {
  if (!el) return;
  el.innerHTML = [''].concat(values).map(v =>
    `<button type="button" class="chip ${current === v ? 'on' : ''}" data-v="${esc(v)}" aria-pressed="${current === v}">${v === '' ? 'Semua' : esc(v)}</button>`).join('');
  el.querySelectorAll('.chip').forEach(ch => ch.addEventListener('click', () => cb(ch.dataset.v)));
}

/* ---------- MCU ---------- */
function renderMcuChips() { chipRow($('mcuChips'), [...new Set(S.mcu.map(m => m.category).filter(Boolean))], S.mcuCat, v => { S.mcuCat = v; renderMcuChips(); renderMcu(); }); }
function renderMcu() {
  const q = ($('mcuSearch').value || '').toLowerCase();
  const list = S.mcu.map((m, i) => ({ m, i })).filter(({ m }) =>
    (!S.mcuCat || m.category === S.mcuCat) && (m.name + ' ' + lines(m.items).join(' ')).toLowerCase().includes(q));
  $('mcuGrid').innerHTML = list.map(({ m, i }) => `
    <div class="card">
      <div class="paket-head"><h3>${esc(m.name)}</h3><span class="tag">${esc(m.category || '')}</span></div>
      <p class="paket-desc">${lines(m.items).length} pemeriksaan</p>
      <div class="paket-foot"><div class="paket-price"><b>${rp(m.total)}</b></div>
      <div class="paket-btns">
        <button type="button" class="btn ghost" data-mcu-detail="${i}" aria-label="Lihat rincian ${esc(labelShareItem_('mcu', m))}">Rincian</button>
        <button type="button" class="btn primary" data-mcu-order="${i}" aria-label="Pesan ${esc(labelShareItem_('mcu', m))}">Pesan</button>
        ${shareBtnHtml_('mcu', i, labelShareItem_('mcu', m))}
      </div></div>
    </div>`).join('');
  $('mcuEmpty').textContent = LOAD_FAILED ? 'Gagal memuat paket MCU. Periksa koneksi Anda, lalu muat ulang halaman.' : 'Tidak ada paket MCU yang cocok. Coba kata kunci atau kategori lain.';
  $('mcuEmpty').style.display = list.length ? 'none' : 'block';
  $('mcuGrid').querySelectorAll('[data-mcu-detail]').forEach(b => b.addEventListener('click', () => showItem('mcu', +b.dataset.mcuDetail)));
  $('mcuGrid').querySelectorAll('[data-mcu-order]').forEach(b => b.addEventListener('click', () => openOrder('mcu', +b.dataset.mcuOrder)));
  ikatShare_($('mcuGrid'));
}

/* ---------- Paket Layanan ---------- */
function opts(p) {
  return lines(p.options).map(l => { const a = l.split('|'); return { label: (a[0] || '').trim(), price: Number(String(a[1] || '').replace(/\D/g, '')) || 0 }; });
}
function renderPkgChips() { chipRow($('pkgChips'), [...new Set(S.packages.map(p => p.category).filter(Boolean))], S.pkgCat, v => { S.pkgCat = v; renderPkgChips(); renderPkgs(); }); }
function pkgPrice(p) { const o = opts(p).map(x => x.price).filter(Boolean); return o.length ? Math.min(...o) : 0; }
function renderPkgs() {
  const q = ($('pkgSearch').value || '').toLowerCase();
  const list = S.packages.map((p, i) => ({ p, i })).filter(({ p }) =>
    (!S.pkgCat || p.category === S.pkgCat) && (p.name + ' ' + (p.description || '') + ' ' + (p.details || '') + ' ' + (p.options || '')).toLowerCase().includes(q));
  $('pkgGrid').innerHTML = list.map(({ p, i }) => `
    <div class="card">
      ${posterPaketHtml_(p)}
      <div class="paket-head"><h3>${esc(istilahTampil_(p.name))}</h3><span class="tag">${esc(istilahTampil_(p.category || ''))}</span></div>
      <p class="paket-desc">${esc(istilahTampil_(p.description || ''))}</p>
      <div class="paket-foot"><div class="paket-price">${pkgPrice(p) ? '<b>' + rp(pkgPrice(p)) + '</b>' : '<b>Lihat rincian</b>'}</div>
      <div class="paket-btns">
        <button type="button" class="btn ghost" data-pkg-detail="${i}" aria-label="Lihat detail ${esc(labelShareItem_('pkg', p))}">Detail</button>
        <button type="button" class="btn primary" data-pkg-order="${i}" aria-label="Pesan ${esc(labelShareItem_('pkg', p))}">Pesan</button>
        ${shareBtnHtml_('pkg', i, labelShareItem_('pkg', p))}
      </div></div>
    </div>`).join('');
  $('pkgEmpty').textContent = LOAD_FAILED ? 'Gagal memuat paket layanan. Periksa koneksi Anda, lalu muat ulang halaman.' : 'Tidak ada paket layanan yang cocok. Coba kata kunci atau kategori lain.';
  $('pkgEmpty').style.display = list.length ? 'none' : 'block';
  $('pkgGrid').querySelectorAll('[data-pkg-detail]').forEach(b => b.addEventListener('click', () => showItem('pkg', +b.dataset.pkgDetail)));
  $('pkgGrid').querySelectorAll('[data-pkg-order]').forEach(b => b.addEventListener('click', () => openOrder('pkg', +b.dataset.pkgOrder)));
  ikatPoster_($('pkgGrid'));
  ikatShare_($('pkgGrid'));
}

/* ---------- Detail paket/promo (sheet) ---------- */
let DETAIL = { kind: 'mcu', idx: 0 };
function bullets(details) {
  let html = '', inList = false;
  lines(details).forEach(l0 => { const l = istilahTampil_(l0);
    if (l.endsWith(':')) { if (inList) { html += '</ul>'; inList = false; } html += `<p class="bh">${esc(l.slice(0, -1))}</p>`; }
    else { if (!inList) { html += '<ul class="inc">'; inList = true; } html += `<li>${CHECK_SVG}<span>${esc(l)}</span></li>`; }
  });
  if (inList) html += '</ul>';
  return html;
}
function showItem(kind, idx) {
  DETAIL = { kind, idx };
  const it = kind === 'mcu' ? S.mcu[idx] : kind === 'promo' ? S.promos[idx] : S.packages[idx];
  if (!it) return;
  $('paketTitle').textContent = istilahTampil_(kind === 'promo' ? it.title : it.name);
  $('paketHarga').textContent = kind === 'mcu' ? rp(it.total) : kind === 'promo' ? (it.price ? rp(it.price) : (it.discountDetails || '-')) : (pkgPrice(it) ? 'Mulai ' + rp(pkgPrice(it)) : '-');
  let isi = '', terms = '';
  if (kind === 'mcu') isi = bullets(it.items);
  else if (kind === 'promo') { isi = (it.description ? `<p class="sheet-sub">${esc(istilahTampil_(it.description))}</p>` : '') + bullets(it.details); }
  else {
    isi = (it.description ? `<p class="sheet-sub">${esc(istilahTampil_(it.description))}</p>` : '') + bullets(it.details);
    const o = opts(it);
    if (o.length) isi += '<p class="bh">Pilihan &amp; harga</p><ul class="inc">' + o.map(x => `<li>${CHECK_SVG}<span>${esc(istilahTampil_(x.label))} — <b>${rp(x.price)}</b></span></li>`).join('') + '</ul>';
    if (it.terms) terms = '<p class="bh">Syarat &amp; ketentuan</p>' + bullets(it.terms);
    if (it.note) terms += `<p class="hint">${esc(istilahTampil_(it.note))}</p>`;
  }
  const posterWrap = $('paketPosterWrap');
  if (posterWrap) {
    posterWrap.innerHTML = kind === 'pkg' ? posterPaketHtml_(it) : '';
    posterWrap.hidden = !posterWrap.innerHTML;
    ikatPoster_(posterWrap);
  }
  const paketShare = $('paketShareBtn');
  if (paketShare) paketShare.setAttribute('aria-label', 'Bagikan ' + labelShareItem_(kind, it));
  $('paketIsi').outerHTML = '<div id="paketIsi">' + isi + '</div>';
  $('paketTerms').innerHTML = terms;
  openSheet('sheetPaket');
}

/* ---------- Pesan paket (order via WhatsApp, format live) ---------- */
function openOrder(kind, idx) {
  const it = kind === 'mcu' ? S.mcu[idx] : kind === 'promo' ? S.promos[idx] : S.packages[idx];
  if (!it) return;
  ORDER = { kind, item: it, opts: kind === 'pkg' ? opts(it) : [] };
  $('orderTitle').textContent = kind === 'mcu' ? 'Pesan Paket MCU' : 'Pesan Paket';
  $('orderPackName').textContent = istilahTampil_(kind === 'promo' ? it.title : it.name);
  staffRadios($('ordStaff'), 'paket', 'staff');
  $('ordOptWrap').style.display = ORDER.opts.length ? '' : 'none';
  $('ordOpt').innerHTML = ORDER.opts.map((o, i) => `<option value="${i}">${esc(istilahTampil_(o.label))} (${rp(o.price)})</option>`).join('');
  $('ordDate').min = new Date().toISOString().slice(0, 10);
  closeSheets(); openSheet('sheetOrder');
}
function sendOrder(ev) {
  ev.preventDefault();
  const staff = pickedStaff('paket', 'staff');
  const kindLbl = ORDER.kind === 'mcu' ? 'paket MCU' : 'paket/promo';
  const tgl = new Date($('ordDate').value + 'T00:00:00').toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const rencana = tgl + ($('ordNote').value.trim() ? ' (' + $('ordNote').value.trim() + ')' : '');
  let pack = $('orderPackName').textContent.trim();
  if (ORDER.opts.length) { const o = ORDER.opts[+$('ordOpt').value]; pack += ' - ' + istilahTampil_(o.label) + ' (' + rp(o.price) + ')'; }
  const msg = S.set.greeting_paket + ' ' + staff.label + ' saya mau Pesan ' + kindLbl + ' Rincian Sebagai Berikut :\nNama Pasien : ' +
    $('ordName').value.trim() + '\nAlamat : ' + $('ordAddr').value.trim() + '\nNama Paket yang di ambil : ' + pack + '\nRencana Pelaksanaan : ' + rencana;
  window.open(waLink(staff.number, msg), '_blank', 'noopener');
  logLead($('ordName').value, 'Pesan ' + kindLbl + ': ' + pack, 'Rencana: ' + rencana + ' | Petugas: ' + staff.label + ' | Alamat: ' + $('ordAddr').value);
  closeSheets(); $('orderForm').reset();
  toast('Membuka WhatsApp petugas…');
}

/* ---------- Jadwal dokter ---------- */
let AFYA_MAP = null, AFYA_MAP_SRC = null;
function afyaDoctorFor(name) {
  if (!window.AFYA_JADWAL || !AFYA_JADWAL.doctors) return null;
  if (AFYA_MAP_SRC !== AFYA_JADWAL.doctors) {
    AFYA_MAP_SRC = AFYA_JADWAL.doctors;
    AFYA_MAP = new Map();
    AFYA_JADWAL.doctors.forEach(d => { if (!AFYA_MAP.has(d.name)) AFYA_MAP.set(d.name, d); });
  }
  return AFYA_MAP.get(name) || null;
}
/* ---------- Tanggal (filter praktek per tanggal) ---------- */
const NAMA_BULAN_ = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli',
  'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const ymdLocal_ = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
  '-' + String(d.getDate()).padStart(2, '0');
const hariIniYmd_ = () => ymdLocal_(new Date());
const besokYmd_ = () => { const d = new Date(); d.setDate(d.getDate() + 1); return ymdLocal_(d); };
function validYmd_(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}
/* Hari epoch UTC + indeks hari (0=Senin) dari tanggal target — dihitung,
   tidak pernah di-hardcode (25 Des 2026 = Jumat). */
const epochHari_ = ymd => {
  const p = String(ymd).split('-');
  return Math.floor(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
};
const hariKe_ = ymd => (new Date(epochHari_(ymd) * 86400000).getUTCDay() + 6) % 7;
const ymdDariEpoch_ = n => new Date(n * 86400000).toISOString().slice(0, 10);
function tglIndonesia_(ymd) {
  const p = String(ymd || '').split('-');
  return p.length === 3 ? (+p[2]) + ' ' + NAMA_BULAN_[+p[1] - 1] + ' ' + p[0] : String(ymd || '');
}
const tglHariIndonesia_ = ymd => DAYS[hariKe_(ymd)] + ', ' + tglIndonesia_(ymd);
/* Batas horizon status AFYA (meta.dateRange.to; fallback status terakhir). */
function horizonStatus_() {
  const a = window.AFYA_JADWAL;
  if (!a) return '';
  const to = a.meta && a.meta.dateRange && a.meta.dateRange.to;
  if (validYmd_(to)) return to;
  let maks = '';
  (a.statuses || []).forEach(s => {
    const t = s.berlakuSampai || s.date || '';
    if (t > maks) maks = t;
  });
  return maks;
}
const hintHorizon_ = () => {
  const h = horizonStatus_();
  return (S.tanggal && h && S.tanggal > h)
    ? 'Status libur/perubahan hanya tersedia s/d ' + tglIndonesia_(h) + '.' : '';
};

/* ---------- Engine filter tanggal (HM_ENGINE) + fallback identik ----------
   Kontrak jadwal-engine.js: hitung(dayMask, stGrup, stJenis, stHari,
   hariTarget, hariKe) -> Uint8Array per grup (0 tidak / 1 praktek /
   2 berubah). dayMask bit0=Senin; stJenis 1=TIDAK_PRAKTEK,
   2=BERUBAH_SEMENTARA; stHari & hariTarget = hari epoch UTC;
   hariKe 0=Senin. Status berentang berlakuMulai..berlakuSampai
   di-EXPAND satu entri per hari sebelum masuk engine/fallback.
   Indeks grup = urutan S.groups. Array di-cache per data AFYA+grup. */
let ENGINE_CACHE_ = null, ENGINE_SIAP_ = false, ENGINE_HOOKED_ = null;
function hookEngine_() {
  const e = window.HM_ENGINE;
  if (!e || ENGINE_HOOKED_ === e) return;
  ENGINE_HOOKED_ = e;
  if (e.siap && typeof e.siap.then === 'function') {
    e.siap.then(ok => {
      ENGINE_SIAP_ = !!ok;
      if (ok && S.tanggal) renderDoctors(); /* render ulang sekali */
    }).catch(() => { ENGINE_SIAP_ = false; });
  } else ENGINE_SIAP_ = true;
}
function engineArrays_() {
  const statuses = (window.AFYA_JADWAL && AFYA_JADWAL.statuses) || null;
  if (ENGINE_CACHE_ && ENGINE_CACHE_.groups === S.groups && ENGINE_CACHE_.statuses === statuses)
    return ENGINE_CACHE_;
  const dayMask = new Uint8Array(S.groups.length);
  const indeksGrup = new Map();
  S.groups.forEach((g, i) => {
    DAYS.forEach((d, k) => { if (g.days[d]) dayMask[i] |= (1 << k); });
    indeksGrup.set(g.name + '|' + (g.clinic || ''), i);
  });
  const grupArr = [], jenisArr = [], hariArr = [];
  const statusPerGrupTanggal = new Map(); /* "i|ymd" -> status (untuk jam berubah) */
  (statuses || []).forEach(s => {
    const i = indeksGrup.get(s.doctorName + '|' + (s.clinic || ''));
    if (i == null) return;
    const mulai = s.berlakuMulai || s.date, sampai = s.berlakuSampai || s.date;
    if (!validYmd_(mulai) || !validYmd_(sampai)) return;
    const jenis = s.status === 'TIDAK_PRAKTEK' ? 1 : s.status === 'BERUBAH_SEMENTARA' ? 2 : 0;
    if (!jenis) return;
    const a = epochHari_(mulai), b = Math.min(epochHari_(sampai), a + 365);
    for (let h = a; h <= b; h++) {
      grupArr.push(i); jenisArr.push(jenis); hariArr.push(h);
      const kunci = i + '|' + ymdDariEpoch_(h);
      const ada = statusPerGrupTanggal.get(kunci);
      if (!ada || jenis === 1) statusPerGrupTanggal.set(kunci, s);
    }
  });
  ENGINE_CACHE_ = {
    groups: S.groups, statuses,
    dayMask, stGrup: Int32Array.from(grupArr),
    stJenis: Uint8Array.from(jenisArr), stHari: Int32Array.from(hariArr),
    statusPerGrupTanggal
  };
  return ENGINE_CACHE_;
}
/* Fallback JS identik aturan engine (berubah dulu, tidak praktek menang). */
function hitungFallback_(dayMask, stGrup, stJenis, stHari, hariTarget, hariKe) {
  const out = new Uint8Array(dayMask.length);
  const bit = 1 << hariKe;
  for (let i = 0; i < dayMask.length; i++) out[i] = (dayMask[i] & bit) ? 1 : 0;
  [2, 1].forEach(jenisTarget => {
    for (let j = 0; j < stGrup.length; j++) {
      if (stHari[j] !== hariTarget || stJenis[j] !== jenisTarget) continue;
      const g = stGrup[j];
      if (g >= 0 && g < out.length) out[g] = jenisTarget === 2 ? 2 : 0;
    }
  });
  return out;
}
/* Hasil praktek per grup pada satu tanggal: Uint8Array 0/1/2. */
function praktekPada_(ymd) {
  if (!validYmd_(ymd)) return null;
  hookEngine_();
  const a = engineArrays_();
  const hariTarget = epochHari_(ymd), hk = hariKe_(ymd);
  let out = null;
  const e = window.HM_ENGINE;
  if (e && ENGINE_SIAP_ && typeof e.hitung === 'function') {
    try { out = e.hitung(a.dayMask, a.stGrup, a.stJenis, a.stHari, hariTarget, hk); } catch (err) { out = null; }
  }
  if ((!out || out.length !== S.groups.length) && e && typeof e.hitungJS === 'function') {
    try { out = e.hitungJS(a.dayMask, a.stGrup, a.stJenis, a.stHari, hariTarget, hk); } catch (err) { out = null; }
  }
  if (!out || out.length !== S.groups.length)
    out = hitungFallback_(a.dayMask, a.stGrup, a.stJenis, a.stHari, hariTarget, hk);
  return out;
}
const statusGrupPada_ = (i, ymd) => engineArrays_().statusPerGrupTanggal.get(i + '|' + ymd) || null;
function jamPada_(g, i, ymd) {
  const s = statusGrupPada_(i, ymd);
  if (s && s.status === 'BERUBAH_SEMENTARA') {
    const jam = window.jamBerubah_ ? jamBerubah_(s.keterangan)
      : ((/jam praktek\s*(\d{1,2}[.:]\d{2})\s*[-–]\s*(\d{1,2}[.:]\d{2})/i.exec(String(s.keterangan || '')) || [])
        .slice(1).join('–').replace(/:/g, '.'));
    if (jam) return jam;
  }
  return String(g.days[DAYS[hariKe_(ymd)]] || '').replace(/\s*-\s*/g, '–');
}
const jamWita_ = jam => jam ? (/\bWITA\b/i.test(jam) ? jam : jam + ' WITA') : '-';

/* ---------- Penjamin / kanal ---------- */
function renderPayer() {
  if (!$('payerChips')) return;
  chipRow($('payerChips'), ['Non BPJS', 'BPJS'], S.payer, v => { S.payer = v; S.docLimit = 24; renderPayer(); renderDoctors(); });
  $('payerChips').querySelectorAll('.chip').forEach(ch => {
    const v = ch.dataset.v;
    ch.textContent = v === '' ? 'Semua' : v === 'BPJS' ? 'Kamala (BPJS)' : 'Padma (Non BPJS)';
  });
  updatePayerInfo_();
}
function updatePayerInfo_() {
  const el = $('payerInfo'); if (!el) return;
  const dasar = S.payer === 'BPJS' ? (S.set.info_bpjs || '') : S.payer === 'Non BPJS' ? (S.set.info_nonbpjs || '') : '';
  const hint = hintHorizon_();
  el.textContent = dasar && hint ? dasar + ' ' + hint : (dasar || hint);
}
function fillSpecs() {
  if (!$('doctorSpec')) return;
  const specs = [...new Set(S.groups.map(g => g.spec))];
  const cur = $('doctorSpec').value;
  $('doctorSpec').innerHTML = '<option value="">Semua spesialisasi</option>' + specs.map(s => `<option>${esc(s)}</option>`).join('');
  $('doctorSpec').value = specs.includes(cur) ? cur : '';
}
function filteredGroups() {
  const q = (($('jadwalSearch') && $('jadwalSearch').value) || '').toLowerCase();
  const spec = ($('doctorSpec') && $('doctorSpec').value) || '';
  /* Chip Padma (Non BPJS) = kanal PADMA, Kamala (BPJS) = MOBILE_JKN. */
  const cocokPayer = g => !S.payer || (g.kanal
    ? (S.payer === 'Non BPJS' ? g.kanal === 'PADMA' : g.kanal === 'MOBILE_JKN')
    : g.payer === S.payer);
  const hasilTanggal = S.tanggal ? praktekPada_(S.tanggal) : null;
  return S.groups.map((g, i) => ({ g, i })).filter(({ g, i }) =>
    /* Tanpa filter tanggal dokter tidak-praktek tampil; dgn filter
       tanggal hasilTanggal=0 mengecualikannya (tidak praktek hari itu). */
    (Object.keys(g.days).length || g.holidayOnly) &&
    !SPEC_SEMBUNYI_.includes(String(g.spec || '').trim().toLowerCase()) &&
    cocokPayer(g) && (!spec || g.spec === spec) &&
    (!hasilTanggal || hasilTanggal[i] > 0) &&
    (g._lc || g.name.toLowerCase()).includes(q));
}
/* Satu label penjamin/kanal yang jelas: kanal menentukan.
   Tanpa kanal (fallback backend): payer backend apa adanya. */
const labelPoli_ = g => g.kanal === 'PADMA' ? 'Non BPJS · Padma'
  : g.kanal === 'MOBILE_JKN' ? 'BPJS · Mobile JKN'
  : (g.payer || '');
const badgePayerClass_ = g => (g.kanal === 'MOBILE_JKN' || (!g.kanal && g.payer === 'BPJS'))
  ? 'b-bpjs' : 'b-padma';
const isJkn_ = g => g.kanal ? g.kanal === 'MOBILE_JKN' : g.payer === 'BPJS';
const specKlinik_ = g => esc(g.spec) + (g.clinic ? ' · ' + esc(g.clinic) : '');
function dayListHtml(g) {
  const today = DAYS[(new Date().getDay() + 6) % 7];
  return '<ul class="daylist">' + DAYS.map(d =>
    `<li class="${d === today ? 'today' : ''}"><span>${d}${d === today ? ' (hari ini)' : ''}</span><span>${g.days[d] ? esc(g.days[d]) : '<span class="off">Tidak praktek</span>'}</span></li>`).join('') + '</ul>';
}
function docCardHtml(g, i) {
  /* Badge penjamin/kanal (satu) + badge status ringkas. Tanpa badge kedua. */
  const badge = window.renderStatusKartu_ && window.AFYA_JADWAL
    ? `<div class="afya-slot">${renderStatusKartu_({ name: g.name, clinic: g.clinic || '' }, S.tanggal || undefined)}</div>` : '';
  const jadwal = S.tanggal
    ? `<div class="time">${esc(tglHariIndonesia_(S.tanggal))} · ${esc(jamWita_(jamPada_(g, i, S.tanggal)))}</div>`
    : g.holidayOnly
      ? '<div class="time">Belum ada jadwal praktek reguler.</div>'
      : dayListHtml(g);
  return `
  <div class="card doc-card">
    <div class="doc"><div class="avatar ${avClass(g.name)}">${esc(initials(g.name))}</div><div class="info">
      <h3><button type="button" class="doc-name-btn" data-doc-open="${i}">${esc(g.name)}</button></h3>
      <div class="spec">${specKlinik_(g)}</div>
      <div class="badges">
        <span class="badge ${badgePayerClass_(g)}">${esc(labelPoli_(g))}</span>
      </div>
      ${badge}
    </div></div>
    ${jadwal}
    <div class="doc-actions">
      ${g.holidayOnly
        ? '<button type="button" class="btn primary" disabled aria-disabled="true">Tidak Praktek</button>'
        : isJkn_(g)
        ? `<button type="button" class="btn primary" data-jkn="1">Daftar via Mobile JKN</button>`
        : `<button type="button" class="btn primary" data-book="${i}">Booking</button>`}
      <button type="button" class="btn ghost" data-doc-open="${i}" aria-label="Lihat detail jadwal ${esc(g.name)}">Detail</button>
      ${shareBtnHtml_('dokter', i, 'jadwal ' + g.name)}
    </div>
  </div>`;
}
function renderDoctors() {
  const list = filteredGroups();
  if ($('doctorCount')) $('doctorCount').textContent = S.tanggal
    ? list.length + ' dokter praktek ' + tglHariIndonesia_(S.tanggal)
    : list.length + ' dokter ditemukan';
  updatePayerInfo_();
  if (!$('docList')) return;
  $('docList').innerHTML = list.slice(0, S.docLimit).map(({ g, i }) => docCardHtml(g, i)).join('') ||
    keadaanJadwalKosong_() ||
    '<p class="hint">' + (S.tanggal ? 'Tidak ada dokter praktek pada tanggal itu.' : 'Tidak ada dokter yang cocok. Coba filter lain.') + '</p>';
  if ($('doctorMore')) $('doctorMore').style.display = list.length > S.docLimit ? '' : 'none';
  bindDocButtons($('docList')); bindRetryJadwal_($('docList'));
}
function bindDocButtons(root) {
  root.querySelectorAll('[data-book]').forEach(b => b.addEventListener('click', () => bookDoctor(+b.dataset.book)));
  root.querySelectorAll('[data-jkn]').forEach(b => b.addEventListener('click', openJKN));
  root.querySelectorAll('[data-doc-open]').forEach(b => b.addEventListener('click', () => openDoctor(+b.dataset.docOpen)));
  ikatShare_(root);
}
function renderPopDocs() {
  const el = $('popDocs'); if (!el) return;
  const hariIni = hariIniYmd_();
  const hasil = praktekPada_(hariIni);
  /* Hanya yang praktek hari ini (regular − TIDAK_PRAKTEK persis klinik
     + BERUBAH_SEMENTARA hari ini). */
  const pop = S.groups.map((g, i) => ({ g, i })).filter(({ g, i }) =>
    Object.keys(g.days).length && !g.holidayOnly &&
    !SPEC_SEMBUNYI_.includes(String(g.spec || '').trim().toLowerCase()) &&
    (!hasil || hasil[i] > 0)).slice(0, 4);
  el.innerHTML = pop.length ? pop.map(({ g, i }) => `
    <div class="card"><div class="doc"><div class="avatar ${avClass(g.name)}">${esc(initials(g.name))}</div><div class="info">
      <h3>${esc(g.name)}</h3><div class="spec">${specKlinik_(g)}</div>
      <div class="time">Hari ini · ${esc(jamWita_(jamPada_(g, i, hariIni)))}</div>
      <div class="badges"><span class="badge ${badgePayerClass_(g)}">${esc(labelPoli_(g))}</span></div>
      ${window.renderStatusKartu_ && window.AFYA_JADWAL ? `<div class="afya-slot">${renderStatusKartu_({ name: g.name, clinic: g.clinic || '' }, hariIni)}</div>` : ''}
    </div></div>
    <div class="doc-actions">${isJkn_(g)
      ? '<button type="button" class="btn primary" data-jkn="1">Daftar via Mobile JKN</button>'
      : `<button type="button" class="btn primary" data-book="${i}">Booking</button>`}
      <button type="button" class="btn ghost" data-doc-open="${i}" aria-label="Lihat detail jadwal ${esc(g.name)}">Detail</button>
      ${shareBtnHtml_('dokter', i, 'jadwal ' + g.name)}</div></div>`).join('')
    : (keadaanJadwalKosong_() || '<p class="hint">Tidak ada jadwal praktek hari ini.</p>');
  bindDocButtons(el); bindRetryJadwal_(el);
}

/* ---------- Chip + input tanggal (sinkron dua arah) ---------- */
let HORIZON_TOAST_ = '';
function renderDateChips_() {
  const input = $('doctorDate');
  if (input && input.value !== S.tanggal) input.value = S.tanggal;
  const wrap = $('dateChips'); if (!wrap) return;
  wrap.querySelectorAll('button[data-tgl]').forEach(b => {
    const v = b.dataset.tgl;
    const aktif = v === '' ? !S.tanggal
      : v === 'hari-ini' ? S.tanggal === hariIniYmd_()
      : v === 'besok' ? S.tanggal === besokYmd_() : false;
    b.classList.toggle('on', aktif);
    b.setAttribute('aria-pressed', aktif ? 'true' : 'false');
  });
}
function setTanggal_(ymd) {
  S.tanggal = validYmd_(ymd) ? ymd : '';
  S.docLimit = 24;
  renderDateChips_();
  const hint = hintHorizon_();
  if (hint && HORIZON_TOAST_ !== S.tanggal) { HORIZON_TOAST_ = S.tanggal; toast(hint, 4000); }
  if (!hint) HORIZON_TOAST_ = '';
  renderDoctors();
}
function bindTanggal_() {
  const input = $('doctorDate');
  if (input) input.addEventListener('change', () => setTanggal_(input.value));
  const wrap = $('dateChips');
  if (wrap) wrap.querySelectorAll('button[data-tgl]').forEach(b =>
    b.addEventListener('click', () => setTanggal_(
      b.dataset.tgl === 'hari-ini' ? hariIniYmd_()
        : b.dataset.tgl === 'besok' ? besokYmd_() : '')));
  renderDateChips_();
}

/* ---------- Detail dokter & bagikan (seperti live: #dr=) ---------- */
/* Format baru menyertakan klinik agar grup tepat; tanpa klinik
   (data lama) BPJS tetap ditandai ~bpjs seperti tautan lama. */
const drKey = g => encodeURIComponent(g.name).replace(/'/g, '%27') +
  (g.clinic ? '~' + encodeURIComponent(g.clinic).replace(/'/g, '%27')
    : (g.payer === 'BPJS' ? '~bpjs' : ''));
function gi(key) {
  try {
    const bagian = String(key || '').split('~');
    const name = decodeURIComponent(bagian[0] || '');
    const sisa = bagian.slice(1).join('~');
    if (sisa && sisa !== 'bpjs') {
      /* Format baru: nama + klinik persis, lalu ternormalisasi persis. */
      const clinic = decodeURIComponent(sisa);
      let i = S.groups.findIndex(g => g.name === name && (g.clinic || '') === clinic);
      if (i < 0) {
        const nn = namaNorm_(name), nc = namaNorm_(clinic);
        i = S.groups.findIndex(g => namaNorm_(g.name) === nn && namaNorm_(g.clinic || '') === nc);
      }
      if (i >= 0) return i;
      /* Klinik tak cocok (data berubah): jatuh ke pencarian nama di bawah. */
    }
    const bpjs = sisa === 'bpjs';
    let i = S.groups.findIndex(g => g.name === name && (g.payer === 'BPJS') === bpjs);
    if (i < 0) i = S.groups.findIndex(g => g.name === name);
    /* Tautan lama beda tanda baca/kapital: padankan ternormalisasi
       persis ke nama SIM-RS (tanpa tebakan fuzzy, tanpa database). */
    if (i < 0) {
      const nn = namaNorm_(name);
      i = S.groups.findIndex(g => namaNorm_(g.name) === nn && (g.payer === 'BPJS') === bpjs);
      if (i < 0) i = S.groups.findIndex(g => namaNorm_(g.name) === nn);
    }
    return i;
  } catch (e) { return -1; }
}
let DOC_OPEN = -1;
function openDoctor(i) {
  const g = S.groups[i]; if (!g) return;
  DOC_OPEN = i;
  $('docTitle').textContent = g.name;
  $('docSub').textContent = g.spec + (g.clinic ? ' · ' + g.clinic : '') + ' · ' + labelPoli_(g);
  $('docBody').innerHTML = g.holidayOnly
    ? '<p class="hint">Belum ada jadwal praktek reguler untuk dokter ini.</p>'
    : dayListHtml(g);
  $('docBookBtn').disabled = !!g.holidayOnly;
  $('docBookBtn').textContent = g.holidayOnly ? 'Tidak Praktek'
    : isJkn_(g) ? 'Daftar via Mobile JKN' : 'Booking Dokter Ini';
  const docShare = $('docShareBtn');
  if (docShare) docShare.setAttribute('aria-label', 'Bagikan jadwal ' + g.name);
  openSheet('sheetDokter');
  if (window.tampilkanStatusDokter) tampilkanStatusDokter(g.name, g.clinic || '');
}
function shareDoctor(i) { shareItem_('dokter', i); }
/* Deep link menunggu data: hash tidak dibuang sebelum backend/SIM-RS
   tiba, dan item yang sama tidak dibuka berulang tiap renderAll. */
let DATA_BACKEND_SIAP_ = false, DATA_JADWAL_SIAP_ = false, DEEP_TERBUKA_ = '';
function parseDeepLink_(hash) {
  const m = /^#(dr|paket|promo|mcu)=(.+)$/.exec(String(hash || ''));
  return m ? { jenis: m[1], kunci: m[2], hash: String(hash) } : null;
}
function deepTidakDitemukan_(d, page, pesan) {
  DEEP_TERBUKA_ = d.hash;
  history.replaceState(null, '', location.pathname + location.search + '#/' + page);
  showPage(page);
  toast(pesan, 3500);
  return false;
}
function openFromHash() {
  const d = parseDeepLink_(location.hash);
  if (!d) return false;
  if (DEEP_TERBUKA_ === d.hash) return true; /* sudah dibuka: jangan ulangi */
  if (d.jenis === 'dr') {
    const i = S.groups.length ? gi(d.kunci) : -1;
    if (i < 0) {
      if (!DATA_JADWAL_SIAP_) return false; /* tunggu data SIM-RS */
      return deepTidakDitemukan_(d, 'jadwal', 'Jadwal dokter tidak ditemukan.');
    }
    DEEP_TERBUKA_ = d.hash;
    history.replaceState(null, '', location.pathname + location.search + '#/jadwal');
    showPage('jadwal'); openDoctor(i);
    return true;
  }
  const kind = d.jenis === 'paket' ? 'pkg' : d.jenis;
  const list = kind === 'pkg' ? S.packages : kind === 'promo' ? S.promos : S.mcu;
  const idx = cariItem_(list, d.kunci, kind === 'promo' ? 'title' : 'name');
  if (idx < 0) {
    if (!DATA_BACKEND_SIAP_) return false; /* tunggu data backend */
    const nama = kind === 'pkg' ? 'Paket' : kind === 'promo' ? 'Promo' : 'Paket MCU';
    return deepTidakDitemukan_(d, 'paket', nama + ' tidak ditemukan.');
  }
  const page = 'paket'; /* paket/promo/MCU hanya di tab Paket Layanan */
  DEEP_TERBUKA_ = d.hash;
  history.replaceState(null, '', location.pathname + location.search + '#/' + page);
  showPage(page); showItem(kind, idx);
  return true;
}

/* ---------- Mobile JKN (seperti live) ---------- */
function openJKN() {
  const ua = navigator.userAgent;
  const pkg = (String(S.set.jkn_android).match(/id=([\w.]+)/) || [])[1] || 'app.bpjs.mobile';
  if (/android/i.test(ua)) {
    toast('Membuka aplikasi Mobile JKN...');
    location.href = 'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=' + pkg +
      ';S.browser_fallback_url=' + encodeURIComponent(S.set.jkn_android) + ';end';
    return;
  }
  if (/iphone|ipad|ipod/i.test(ua)) {
    toast('Membuka aplikasi Mobile JKN...');
    location.href = S.set.jkn_ios;
    return;
  }
  window.open(S.set.jkn_android, '_blank', 'noopener');
}

/* ---------- Booking dokter (format live + integrasi AFYA) ---------- */
function bookDoctor(i) {
  const g = S.groups[i]; if (!g || g.holidayOnly) return; /* tidak praktek: tidak bisa dibooking */
  if (isJkn_(g)) { openJKN(); return; }
  BOOK = g;
  $('bkSpec').value = g.spec;
  $('bkDoc').value = g.name;
  $('bkDate').min = new Date().toISOString().slice(0, 10);
  $('bkDays').textContent = 'Jadwal praktek: ' + (DAYS.filter(d => g.days[d]).map(d => d + ' ' + g.days[d]).join(', ') || '-');
  staffRadios($('bookStaff'), 'booking', 'bstaff');
  closeSheets(); openSheet('sheetBooking');
  setTimeout(() => $('bkName').focus(), 350);
}
function sendBooking(ev) {
  ev.preventDefault();
  if (!BOOK) return;
  const staff = pickedStaff('booking', 'bstaff');
  const d = new Date($('bkDate').value + 'T00:00:00');
  if (!BOOK.days[DAYS[(d.getDay() + 6) % 7]] && !confirm('Dokter tidak praktek pada hari tersebut. Tetap lanjutkan?')) return;
  const tgl = d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const msg = S.set.greeting_booking + ' ' + staff.label + ' saya mau Booking Dokter dengan Rincian Sebagai Berikut :\nNama Pasien : ' +
    $('bkName').value.trim() + '\nAlamat : ' + $('bkAddr').value.trim() + '\nSpesialisasi : ' + $('bkSpec').value +
    '\nNama Dokter : ' + $('bkDoc').value + '\nRencana Berobat : ' + tgl + '\nPenjaminan : ' + $('bkPay').value;
  const waUrl = waLink(staff.number, msg);
  logLead($('bkName').value, 'Booking dokter: ' + $('bkDoc').value, 'Rencana: ' + tgl + ' | Penjaminan: ' + $('bkPay').value + ' | Petugas: ' + staff.label);
  const af = afyaDoctorFor(BOOK.name);
  const payload = {
    namaPasien: $('bkName').value.trim(), nik: $('bkNik').value.trim(), tglLahir: $('bkDob').value,
    noHp: $('bkHp').value.trim(), alamat: $('bkAddr').value.trim(), dokter: $('bkDoc').value,
    spesialisasi: $('bkSpec').value, clinic: BOOK.clinic || (af ? (af.clinic || '') : ''), tanggalRencana: $('bkDate').value,
    jamSlot: BOOK.days[DAYS[(d.getDay() + 6) % 7]] || '', penjaminan: $('bkPay').value,
    petugasWa: staff.label, waUrl
  };
  closeSheets(); $('bookForm').reset();
  if (window.kirimBookingAfya) {
    kirimBookingAfya(payload); // mencatat ke antrean AFYA lalu membuka WhatsApp (di dalam modul)
    toast('Booking dicatat & membuka WhatsApp petugas…');
  } else {
    window.open(waUrl, '_blank', 'noopener');
  }
}

/* ---------- Konsultasi (daftar petugas, seperti live chatStaff) ---------- */
function renderKonsul() {
  const el = $('konsulList'); if (!el) return;
  const msg = 'Halo RS Hermina Balikpapan, saya ingin menanyakan jadwal dokter.';
  el.innerHTML = forPurpose('paket').map(c =>
    `<a class="staff-opt" target="_blank" rel="noopener" href="${waLink(c.number, msg)}"><span class="av ${avClass(c.label)}">${esc(initials(c.label))}</span><span class="staff-meta"><b>${esc(c.label)}</b><small>Ketuk untuk chat WhatsApp</small></span></a>`).join('');
}

/* ---------- Telemedicine ---------- */
const T = { lat: null, lon: null };
function fillTele() {
  staffRadios($('teleStaff'), 'telemedicine', 'tstaff');
  const specs = [...new Set(S.groups.map(g => g.spec))];
  const cur = $('tSpec').value;
  $('tSpec').innerHTML = '<option value="">Pilih spesialisasi</option>' + specs.map(s => `<option>${esc(s)}</option>`).join('');
  if (specs.includes(cur)) $('tSpec').value = cur;
  fillTeleDoctors();
}
function fillTeleDoctors() {
  const spec = $('tSpec').value;
  const names = [...new Set(S.groups.filter(g => g.spec === spec).map(g => g.name))];
  $('tDoc').innerHTML = spec
    ? '<option value="">Pilih dokter</option><option>Dokter yang tersedia (sesuai jadwal)</option>' + names.map(n => `<option>${esc(n)}</option>`).join('')
    : '<option value="">Pilih spesialisasi dulu</option>';
}
function teleSetPin(lat, lon) {
  T.lat = lat; T.lon = lon;
  const url = 'https://www.google.com/maps?q=' + lat.toFixed(6) + ',' + lon.toFixed(6);
  $('tLink').value = url;
  $('mapBox').hidden = false;
  $('mapFrame').src = 'https://www.google.com/maps?q=' + lat.toFixed(6) + ',' + lon.toFixed(6) + '&z=16&output=embed';
  $('coordText').textContent = lat.toFixed(6) + ', ' + lon.toFixed(6);
  $('mapOpen').href = url;
}
function sendTele(ev) {
  ev.preventDefault();
  const staff = pickedStaff('telemedicine', 'tstaff');
  const link = $('tLink').value.trim();
  const coord = T.lat != null ? T.lat.toFixed(6) + ', ' + T.lon.toFixed(6) : '';
  const msg = S.set.greeting_tele + ' ' + staff.label + ' saya mau Telemedicine dengan Rincian Sebagai Berikut :\nNama Pasien : ' +
    $('tName').value.trim() + '\nAlamat : ' + $('tAddr').value.trim() + '\nSpesialisasi : ' + $('tSpec').value +
    '\nNama Dokter : ' + $('tDoc').value + '\nTitik Koordinat : ' + ([coord, link].filter(Boolean).join(' ') || '-');
  window.open(waLink(staff.number, msg), '_blank', 'noopener');
  logLead($('tName').value, 'Telemedicine: ' + $('tSpec').value + ' - ' + $('tDoc').value,
    'Alamat: ' + $('tAddr').value + ' | Peta: ' + link + ' | Petugas: ' + staff.label);
  toast('Membuka WhatsApp Petugas Telemedicine…');
}

/* ---------- Ambulans (Leaflet + GPS, seperti live) ---------- */
const AM = { map: null, pin: null, circ: null, lat: null, lon: null, acc: null, watch: null, leafPromise: null, mapPromise: null, mapGagal: false };
const LF = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';
function fillAmb() { staffRadios($('ambStaff'), 'igd', 'astaff'); }
/* Pemuatan Leaflet SATU jalur (single-flight): pemanggilan bersamaan
   berbagi promise yang sama — tidak ada script/CSS ganda, tidak ada
   penolakan promise yang tidak tertangani. Kegagalan CDN adalah keadaan
   yang ditangani (peta cadangan), bukan error yang merusak halaman:
   formulir ambulans tetap berfungsi penuh tanpa peta. */
function leaf() {
  if (window.L) return Promise.resolve(true);
  if (AM.leafPromise) return AM.leafPromise;
  AM.leafPromise = new Promise(res => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = LF + 'leaflet.min.css'; document.head.appendChild(css);
    const js = document.createElement('script'); js.src = LF + 'leaflet.min.js';
    js.onload = () => res(!!window.L);
    js.onerror = () => { AM.leafPromise = null; res(false); };
    document.head.appendChild(js);
  });
  return AM.leafPromise;
}
function petaCadangan_() {
  const box = $('a-map'); if (!box || AM.map) return;
  box.innerHTML = '<div class="amb-map-fallback"><p>Peta tidak dapat dimuat (koneksi/CDN). Formulir tetap bisa dikirim — isi alamat jemput selengkapnya, atau ambil titik GPS.</p>' +
    '<button type="button" class="btn ghost" id="ambMapRetry">Coba Muat Peta Lagi</button></div>';
  const btn = $('ambMapRetry');
  if (btn) btn.addEventListener('click', () => { AM.mapGagal = false; box.innerHTML = ''; initMap(); });
}
/* Inisialisasi peta hanya saat halaman Ambulans benar-benar terlihat
   (wadah berukuran nyata) dan hanya sekali; pemanggilan bersamaan
   berbagi satu proses. Mengembalikan promise boolean, tidak pernah
   menolak — pemanggil tidak perlu try/catch. */
function initMap() {
  if (AM.map) { requestAnimationFrame(() => AM.map && AM.map.invalidateSize()); return Promise.resolve(true); }
  if (AM.mapPromise) return AM.mapPromise;
  AM.mapPromise = (async () => {
    const ok = await leaf();
    const box = $('a-map');
    if (!ok || !box) { AM.mapGagal = true; petaCadangan_(); return false; }
    if (box._leaflet_id) { AM.mapGagal = false; return true; }
    const start = [AM.lat != null ? AM.lat : -1.2764, AM.lon != null ? AM.lon : 116.8296];
    AM.map = L.map(box, { scrollWheelZoom: false }).setView(start, 14);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(AM.map);
    AM.map.on('click', e => { setAmb(e.latlng.lat, e.latlng.lng, null, false); revGeo(); });
    if (AM.lat != null) setAmb(AM.lat, AM.lon, AM.acc, false);
    requestAnimationFrame(() => AM.map && AM.map.invalidateSize());
    setTimeout(() => AM.map && AM.map.invalidateSize(), 400);
    return true;
  })().catch(() => { AM.mapGagal = true; petaCadangan_(); return false; })
    .finally(() => { AM.mapPromise = null; });
  return AM.mapPromise;
}
function setAmb(lat, lon, acc, pan) {
  AM.lat = lat; AM.lon = lon; AM.acc = acc;
  $('aCoord').textContent = 'Titik jemput: ' + lat.toFixed(6) + ', ' + lon.toFixed(6) + (acc ? ' (akurasi ±' + Math.round(acc) + ' m)' : '');
  if (!AM.map) return;
  if (!AM.pin) { AM.pin = L.marker([lat, lon]).addTo(AM.map); } else AM.pin.setLatLng([lat, lon]);
  if (acc) {
    if (!AM.circ) { AM.circ = L.circle([lat, lon], { radius: acc }).addTo(AM.map); }
    else { AM.circ.setLatLng([lat, lon]); AM.circ.setRadius(acc); }
  }
  if (pan !== false) AM.map.setView([lat, lon], Math.max(AM.map.getZoom(), 16));
}
function stopGps() { if (AM.watch != null) { navigator.geolocation.clearWatch(AM.watch); AM.watch = null; } }
async function gpsAmb() {
  if (!navigator.geolocation) return toast('Peramban tidak mendukung lokasi. Tandai lokasi di peta secara manual.', 4000);
  initMap(); stopGps();
  let best = 1e9; const t0 = Date.now();
  $('gpsBtn').textContent = 'Mencari sinyal GPS...';
  AM.watch = navigator.geolocation.watchPosition(pos => {
    const a = pos.coords.accuracy;
    if (a <= best) { best = a; setAmb(pos.coords.latitude, pos.coords.longitude, a, true); }
    if (a <= 15 || Date.now() - t0 > 20000) { stopGps(); revGeo(); $('gpsBtn').textContent = 'Ambil Titik GPS Saya'; }
  }, () => { stopGps(); $('gpsBtn').textContent = 'Ambil Titik GPS Saya'; toast('Lokasi tidak bisa diakses. Izinkan akses lokasi, atau tandai di peta.', 4000); },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 25000 });
  setTimeout(() => { if (AM.watch != null) { stopGps(); revGeo(); $('gpsBtn').textContent = 'Ambil Titik GPS Saya'; } }, 21000);
}
async function revGeo() {
  if (AM.lat == null) return;
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=json&lat=' + AM.lat + '&lon=' + AM.lon, { headers: { 'Accept-Language': 'id' } });
    const j = await r.json();
    if (j && j.display_name && !$('aAddr').value) $('aAddr').value = j.display_name;
  } catch (e) {}
}
function sendAmb(ev) {
  ev.preventDefault();
  const staff = pickedStaff('igd', 'astaff');
  const v = id => $(id).value.trim();
  const lat = AM.lat, lon = AM.lon;
  const titik = lat == null ? '-' :
    'https://www.google.com/maps?q=' + lat.toFixed(6) + ',' + lon.toFixed(6) + (AM.acc ? ' (akurasi ±' + Math.round(AM.acc) + ' m)' : '') +
    '\nPeta OSM : https://www.openstreetmap.org/?mlat=' + lat.toFixed(6) + '&mlon=' + lon.toFixed(6) + '#map=18/' + lat.toFixed(6) + '/' + lon.toFixed(6);
  const msg = 'Halo Bapak/ Ibu ' + staff.label + ', saya mau memesan AMBULANS dengan rincian :\nNama Pemesan : ' + v('aName') +
    '\nNama Pasien : ' + v('aPat') + '\nNo. HP : ' + v('aTel') + '\nKeperluan : ' + $('aNeed').value +
    '\nAlamat Jemput : ' + v('aAddr') + '\nTujuan : ' + (v('aDest') || 'RS Hermina Balikpapan') + '\nTitik Lokasi (tap untuk navigasi) : ' + titik;
  window.open(waLink(staff.number, msg), '_blank', 'noopener');
  if (lat == null) toast('Terkirim tanpa titik peta.', 4000);
  logLead(v('aName'), 'Ambulans: ' + $('aNeed').value, 'Pasien: ' + v('aPat') + ' | HP: ' + v('aTel') + ' | Alamat: ' + v('aAddr') +
    ' | Peta: ' + (lat == null ? '-' : lat.toFixed(6) + ',' + lon.toFixed(6)) + ' | Petugas: ' + staff.label);
}

/* ---------- Tanya tarif & layanan ---------- */
function localAsk(q) {
  const stop = /^(berapa|harga|harganya|tarif|biaya|paket|apa|yang|untuk|dan|saya|mau)$/;
  const words = q.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !stop.test(w));
  if (!words.length) return [];
  const need = Math.max(1, Math.ceil(words.length / 2));
  const all = [
    ...S.mcu.map(m => ({ type: 'MCU', name: m.name, price: Number(m.total) || 0, note: '' })),
    ...S.packages.map(p => ({ type: 'Paket', name: p.name, price: pkgPrice(p), note: '' }))
  ];
  return all.filter(x => words.filter(w => x.name.toLowerCase().includes(w)).length >= need).slice(0, 4);
}
async function askQ(ev) {
  ev.preventDefault();
  const q = $('qIn').value.trim();
  if (q.length < 3) return;
  const btn = $('qaForm').querySelector('button[type=submit]');
  btn.disabled = true;
  $('qaOut').innerHTML = '<p class="hint">Mencari...</p>';
  let res = null;
  try { res = await apiPost({ action: 'ask', q }); } catch (e) {}
  const data = res && res.success ? (res.data || []) : localAsk(q);
  $('qaOut').innerHTML = (data.length
    ? data.map(x => `<div class="qa-item"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>${esc(x.name)}</b><span class="tag">${esc(x.type || '')}</span></div>
        ${x.price ? `<p style="margin:4px 0 0">Harga: <b>${rp(x.price)}</b></p>` : '<p class="hint" style="margin:4px 0 0">Harga: konfirmasi ke petugas</p>'}
        ${x.note ? `<p class="hint" style="margin:4px 0 0">${esc(x.note)}</p>` : ''}</div>`).join('') +
      '<p class="hint" style="margin-top:8px">Tarif dapat berubah sewaktu-waktu. Untuk kepastian, konfirmasi ke petugas:</p>'
    : '<div class="qa-item"><b>Pertanyaan Anda belum ada di katalog/database kami.</b><br>Silakan hubungi petugas kami langsung lewat WhatsApp:</div>') +
    '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px">' + staffBtns('saya ingin bertanya: ' + q) + '</div>';
  btn.disabled = false;
}

/* ---------- Rekomendasi AI (aksi recommend + cadangan lokal, seperti live) ---------- */
const RECO_KW = {
  'mcu-rutin': ['mcu simple', 'mcu silver', 'paket umum', 'medical check'],
  'jantung': ['cardio', 'jantung', 'treadmill', 'echocardiography', 'ekg'],
  'wanita': ['wanita', 'femina', 'pap smear', 'mammae', 'mammography', 'hpv', 'gardasil'],
  'pranikah': ['premarital', 'pra-nikah', 'pranikah'],
  'kerja': ['pre employment', 'field worker', 'kerja', 'karyawan', 'occupational'],
  'hamil': ['persalinan', 'partus', 'sc eracs', 'kehamilan'],
  'vaksin': ['vaksin', 'influenza', 'pneumonia', 'hpv', 'gardasil', 'meningitis', 'umroh', 'haji'],
  'anak': ['anak', 'influenza anak', 'pneumonia anak'],
  'lansia': ['lansia', 'femina', 'diamond', 'platinum'],
  'homecare': ['home care', 'homecare', 'perawat'],
  'lainnya': []
};
function recoCatalog() {
  const today = new Date().toISOString().slice(0, 10);
  return [
    ...S.mcu.map(m => ({ type: 'MCU', name: m.name, category: m.category || '', price: Number(m.total) || 0, desc: lines(m.items).slice(0, 8).join(', '), kind: 'mcu', idx: S.mcu.indexOf(m) })),
    ...S.packages.map(p => ({ type: 'Paket', name: p.name, category: p.category || '', price: pkgPrice(p), desc: ((p.description || '') + ' ' + lines(p.details).join(', ')), kind: 'pkg', idx: S.packages.indexOf(p) })),
    ...activePromos().map(p => ({ type: 'Promo', name: p.title, category: 'Promo', price: Number(p.price) || 0, desc: ((p.description || '') + ' ' + lines(p.details).join(', ')), kind: 'promo', idx: S.promos.indexOf(p) }))
  ];
}
function recoLocal(prof) {
  const ranked = recoCatalog().map(it => {
    const hay = (it.name + ' ' + it.category + ' ' + it.desc).toLowerCase();
    let s = 0;
    (RECO_KW[prof.goal] || []).forEach(k => { if (hay.includes(k)) s += 30; });
    String(prof.concern || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 4).forEach(w => { if (hay.includes(w)) s += 6; });
    if (prof.gender === 'Wanita' && /wanita|femina/.test(hay)) s += 18;
    if (prof.gender === 'Pria' && /\bpria\b/.test(hay)) s += 18;
    if (prof.gender === 'Wanita' && /\bpria\b/.test(hay) && !/wanita/.test(hay)) s -= 25;
    if (prof.gender === 'Pria' && /wanita/.test(hay) && !/\bpria\b/.test(hay)) s -= 25;
    if (prof.age.indexOf('Lansia') === 0 && /lansia|diamond|platinum|cardio/.test(hay)) s += 10;
    if (prof.age.indexOf('Anak') === 0 && /anak/.test(hay)) s += 15;
    if (prof.budget > 0 && it.price > 0) { if (it.price <= prof.budget) s += 12; else s -= Math.min(20, Math.round((it.price - prof.budget) / 1000000)); }
    return { it, s };
  }).sort((a, b) => b.s - a.s || (a.it.price || 999999999) - (b.it.price || 999999999));
  const picked = [], seenCat = {};
  ranked.forEach(r => { if (picked.length >= 3) return; if (picked.length >= 2 && seenCat[r.it.category]) return; seenCat[r.it.category] = 1; picked.push(r.it); });
  ranked.forEach(r => { if (picked.length < 3 && !picked.includes(r.it)) picked.push(r.it); });
  return {
    intro: 'Berdasarkan kebutuhan yang Anda pilih, berikut layanan RS Hermina Balikpapan yang paling sesuai untuk dipertimbangkan:',
    recommendations: picked.slice(0, 3).map(it => ({
      name: it.name, type: it.type, kind: it.kind, idx: it.idx,
      reason: 'Sesuai dengan tujuan "' + prof.goalLabel + '"' + (it.category ? ' pada kategori ' + it.category : '') +
        (it.price ? ', dengan tarif ' + rp(it.price) : '') + '. Silakan buka detailnya untuk melihat rincian isi paket sebelum memutuskan.'
    })),
    closing: 'Rekomendasi ini bersifat informasi umum, bukan diagnosis. Untuk keluhan atau kondisi khusus, konsultasikan dulu dengan dokter kami agar pilihan layanannya tepat.'
  };
}
function renderReco(data, note) {
  const box = $('rekHasil');
  const findItem = r => {
    if (r.kind) return r;
    const c = recoCatalog().find(x => x.name === r.name);
    return c || r;
  };
  box.innerHTML = (note ? `<p class="hint">${esc(note)}</p>` : '') +
    (data.intro ? `<p style="font-size:14px;font-weight:700;color:var(--green-deep)">${esc(data.intro)}</p>` : '') +
    (data.recommendations || []).map((r, i) => { const it = findItem(r); return `
      <div class="card" style="margin-bottom:10px;${i === 0 ? 'background:linear-gradient(160deg,#f4fbf7,#eef6ff)' : ''}">
        <div class="paket-head"><h3>${esc(r.name)}</h3><span class="tag">${i === 0 ? 'Paling sesuai' : esc(r.type || 'Saran')}</span></div>
        <p class="paket-desc">${esc(r.reason || '')}</p>
        ${it.kind ? `<div class="paket-btns"><button type="button" class="btn ghost" data-reco-detail="${it.kind}:${it.idx}">Detail</button><button type="button" class="btn primary" data-reco-order="${it.kind}:${it.idx}">Pesan</button></div>` : ''}
      </div>`; }).join('') +
    (data.closing ? `<p class="hint">${esc(data.closing)}</p>` : '');
  box.querySelectorAll('[data-reco-detail]').forEach(b => b.addEventListener('click', () => { const [k, i] = b.dataset.recoDetail.split(':'); showItem(k, +i); }));
  box.querySelectorAll('[data-reco-order]').forEach(b => b.addEventListener('click', () => { const [k, i] = b.dataset.recoOrder.split(':'); openOrder(k, +i); }));
}
async function mintaRekomendasi(ev) {
  ev.preventDefault();
  const goalEl = $('r-goal');
  const prof = {
    gender: $('r-gender').value, age: $('r-age').value, goal: goalEl.value,
    goalLabel: goalEl.options[goalEl.selectedIndex].text, budget: Number($('r-budget').value) || 0,
    payer: $('r-payer').value, concern: $('r-concern').value.trim()
  };
  const btn = $('rBtn');
  btn.disabled = true; btn.textContent = 'Mencarikan rekomendasi...';
  $('rekHasil').innerHTML = '<p class="hint">Sebentar, asisten kami sedang mencocokkan kebutuhan Anda dengan katalog RS Hermina Balikpapan...</p>';
  try {
    const r = await apiPost({ action: 'recommend', profile: prof });
    if (!r.success || !r.data) throw new Error(r.error || 'Gagal');
    renderReco(r.data, r.source === 'fallback' ? (r.note || 'AI sedang mencapai limit, rekomendasi cadangan dari katalog ditampilkan.') : null);
    logLead('Pengunjung Website', 'Rekomendasi: ' + prof.goalLabel, 'Tujuan: ' + prof.goalLabel + '; Budget: ' + (prof.budget || 'Fleksibel') + '; Penjamin: ' + prof.payer);
  } catch (e) {
    renderReco(recoLocal(prof), 'Rekomendasi dihitung langsung dari katalog di halaman ini.');
  }
  btn.disabled = false; btn.textContent = 'Carikan Rekomendasi Untuk Saya';
}

/* ---------- Rating ---------- */
function setStar(n) {
  RS = n;
  $('stars').querySelectorAll('button').forEach(b => {
    b.classList.toggle('on', +b.dataset.star <= n);
    b.setAttribute('aria-checked', +b.dataset.star === n ? 'true' : 'false');
  });
}
async function sendRating(ev) {
  ev.preventDefault();
  if (!RS) return toast('Pilih bintang 1–5 dulu.');
  const r = await apiPost({
    action: 'submitRating', stars: RS, name: $('rName').value, kritik: $('rKritik').value,
    kesan: $('ratingText').value, pesan: $('rPesan').value, website: $('rWeb').value
  }).catch(() => ({}));
  toast(r.success ? 'Terima kasih atas penilaian Anda!' : (r.error || 'Gagal mengirim.'));
  if (r.success) { $('ratingForm').reset(); setStar(0); $('ratingDone').classList.add('show'); }
}

/* ---------- Sheets & navigasi sub-halaman ---------- */
const PAGES = ['beranda', 'jadwal', 'paket', 'ambulans', 'bantuan', 'admin'];
let SHEET_RETURN = null; /* pemicu sheet, untuk mengembalikan fokus saat sheet ditutup */
function openSheet(id) {
  const ae = document.activeElement;
  if (ae && ae !== document.body && !(ae.closest && ae.closest('.sheet'))) SHEET_RETURN = ae;
  closeSheets(true);
  const sheet = $(id);
  sheet.classList.add('show');
  $('scrim').classList.add('show');
  /* Fokus masuk ke dialog: opsi terpilih (sheet tema) atau wadah dialog itu sendiri */
  const target = sheet.querySelector('[aria-checked="true"]') || sheet;
  try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) {} }
}
function closeSheets(keepScrim) {
  const wasOpen = document.querySelector('.sheet.show');
  document.querySelectorAll('.sheet.show').forEach(s => s.classList.remove('show'));
  if (!keepScrim) $('scrim').classList.remove('show');
  if (!keepScrim && wasOpen && SHEET_RETURN) {
    const ae = document.activeElement;
    const focusLost = !ae || ae === document.body || (ae.closest && ae.closest('.sheet'));
    if (focusLost && SHEET_RETURN.isConnected !== false) {
      try { SHEET_RETURN.focus({ preventScroll: true }); } catch (e) { try { SHEET_RETURN.focus(); } catch (e2) {} }
    }
    SHEET_RETURN = null;
  }
}
function sheetKeydown(e) {
  const sheet = document.querySelector('.sheet.show');
  if (e.key === 'Escape') {
    const shareBox = $('shareFallback');
    if (shareBox && shareBox.classList.contains('show')) { e.preventDefault(); tutupShareFallback_(); return; }
    const posterBox = $('posterLightbox');
    if (posterBox && posterBox.classList.contains('show')) { e.preventDefault(); tutupPoster_(); }
    else if (sheet) { e.preventDefault(); closeSheets(); }
    else if ($('notifPanel').classList.contains('show')) { closeNotif(); $('bellBtn').focus(); }
    return;
  }
  const posterBox = $('posterLightbox');
  if (e.key === 'Tab' && posterBox && posterBox.classList.contains('show')) {
    e.preventDefault(); $('posterLightboxClose').focus(); return;
  }
  if (e.key !== 'Tab' || !sheet) return;
  const items = [...sheet.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
    .filter(el => el.getClientRects && el.getClientRects().length);
  if (!items.length) { e.preventDefault(); return; }
  const first = items[0], last = items[items.length - 1], ae = document.activeElement;
  if (e.shiftKey && (ae === first || ae === sheet || !sheet.contains(ae))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && ae === last) { e.preventDefault(); first.focus(); }
}
function go(page, anchor) {
  DEEP_TERBUKA_ = ''; /* navigasi manual: deep link sama boleh dibuka lagi */
  if (page === 'cek-data') page = 'ambulans'; /* tautan lama */
  if (!PAGES.includes(page)) page = 'beranda';
  if (page === 'admin' && !S.token) { openLogin(); return; }
  const target = '#/' + page;
  if (location.hash !== target) { history.pushState(null, '', target); }
  showPage(page, anchor);
}
/* Indikator tab aktif yang bergeser mulus (hm-v20). Tanpa JS / tanpa tab aktif
   (halaman admin) indikator disembunyikan dan tampilan lama tetap berlaku. */
let TAB_IND = null, CUR_PAGE = null;
function moveTabInd(animate) {
  const nav = document.querySelector('nav.tabbar');
  if (!nav) return;
  if (!TAB_IND) {
    TAB_IND = document.createElement('span');
    TAB_IND.className = 'tab-ind';
    TAB_IND.setAttribute('aria-hidden', 'true');
    nav.insertBefore(TAB_IND, nav.firstChild);
    nav.classList.add('hm-ind');
  }
  const on = nav.querySelector('button.on');
  if (!on) { TAB_IND.style.opacity = '0'; return; }
  if (!animate) TAB_IND.style.transition = 'none';
  TAB_IND.style.width = on.offsetWidth + 'px';
  TAB_IND.style.height = on.offsetHeight + 'px';
  TAB_IND.style.top = on.offsetTop + 'px';
  TAB_IND.style.transform = 'translateX(' + on.offsetLeft + 'px)';
  TAB_IND.style.opacity = '1';
  if (!animate) requestAnimationFrame(() => { TAB_IND.style.transition = ''; });
}
window.addEventListener('resize', () => moveTabInd(false), { passive: true });
window.addEventListener('orientationchange', () => setTimeout(() => moveTabInd(false), 60), { passive: true });
function showPage(page, anchor) {
  const changed = CUR_PAGE !== page;
  CUR_PAGE = page;
  document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + page));
  if (changed && !REDUCED_MOTION()) {
    const pg = $('page-' + page);
    if (pg) {
      pg.classList.remove('hm-enter');
      void pg.offsetWidth; /* mulai ulang animasi masuk bertahap */
      pg.classList.add('hm-enter');
      clearTimeout(pg._enterH);
      pg._enterH = setTimeout(() => pg.classList.remove('hm-enter'), 700);
    }
  }
  document.querySelectorAll('[data-go]').forEach(b => {
    if (b.closest('.tabbar')) {
      const on = b.dataset.go === page && !b.dataset.anchor;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
  });
  moveTabInd(!!TAB_IND); /* pertama kali tampil tanpa geser, sesudahnya meluncur */
  closeSheets();
  closeNotif();
  /* Fokus tidak boleh tertinggal di halaman yang baru disembunyikan */
  const ae = document.activeElement;
  if (ae && ae.closest) {
    const host = ae.closest('.page');
    if (host && host.id !== 'page-' + page) {
      const title = document.querySelector('#page-' + page + ' h1');
      if (title) { title.tabIndex = -1; try { title.focus({ preventScroll: true }); } catch (e) {} }
    }
  }
  if (page === 'admin' && S.token) showAdmin();
  /* Peta ambulans diinisialisasi tepat saat halamannya ditampilkan
     (wadah terlihat & berukuran nyata), bukan lewat MutationObserver
     yang ikut terpicu setiap perubahan class animasi. */
  if (page === 'ambulans') requestAnimationFrame(() => initMap());
  if (anchor) {
    setTimeout(() => { const el = $(anchor); if (el) el.scrollIntoView({ behavior: REDUCED_MOTION() ? 'auto' : 'smooth', block: 'start' }); }, 60);
  } else window.scrollTo({ top: 0 });
  if (window.trackEvent) trackEvent('page_view', page, {});
}
function routeFromHash() {
  if (parseDeepLink_(location.hash)) { openFromHash(); return; }
  DEEP_TERBUKA_ = '';
  const m = /^#\/([\w-]+)(?:\/([\w-]+))?/.exec(location.hash);
  if (m && m[1] === 'cek-data') { history.replaceState(null, '', '#/ambulans'); showPage('ambulans'); return; } /* tautan lama */
  if (m && m[1] === 'bantuan' && m[2] === 'sec-ambulans') { history.replaceState(null, '', '#/ambulans'); showPage('ambulans'); return; } /* tautan lama */
  const page = m && PAGES.includes(m[1]) ? m[1] : 'beranda';
  if (page === 'admin' && !S.token) { showPage('beranda'); return; }
  showPage(page, m && m[2] ? m[2] : undefined);
}

/* ---------- Tema tampilan: Terang / Gelap / Natal / Tahun Baru ----------
   Natal & Tahun Baru ditambah 17 Des 2026 atas perintah pengguna (demo dulu).
   Pilihan tersimpan di localStorage 'hm_theme2'; default tetap terang/gelap.
   Migrasi nilai lama: minang/dayak/jawa -> terang; natal/tahunbaru kini sah;
   kunci lama hm_skin/hm_theme dipetakan sama; tanpa kunci mengikuti
   prefers-color-scheme. Logika yang sama berjalan di skrip head index.html. */
const THEME_META = { 'terang': '#f4f8f5', 'gelap': '#000000', 'natal': '#0d4d2e', 'tahunbaru': '#1b1035' }; /* gelap AMOLED */
const THEME_NAMES = ['terang', 'gelap', 'natal', 'tahunbaru'];
/* Favicon khusus per tema (identik hm-v17): SVG didefinisikan di skrip head. */
const FAVICON_DEFAULT = 'icon-192.png';
const FAVICONS = {};
Object.keys(window.__hmFav || {}).forEach(k => { FAVICONS[k] = 'data:image/svg+xml,' + encodeURIComponent(window.__hmFav[k]); });
const THEME_BANNERS = {
  'natal': '<b>Selamat Natal &amp; Tahun Baru</b> — RS Hermina Balikpapan siap melayani Anda. Damai dan sukacita menyertai Anda dan keluarga.',
  'tahunbaru': '<b>Selamat Tahun Baru!</b> RS Hermina Balikpapan siap melayani Anda. Semoga tahun ini membawa kesehatan untuk Anda dan keluarga.'
};
const THEME_MIGRATE = { 'minang': 'terang', 'dayak': 'terang', 'jawa': 'terang' };
const SKIN_MIGRATE = { 'natal': 'natal', 'tahun-baru': 'tahunbaru', 'minangkabau': 'terang', 'dayak': 'terang' };
function resolveTheme() {
  let v = null;
  try {
    v = localStorage.getItem('hm_theme2');
    if (v && THEME_MIGRATE[v]) v = THEME_MIGRATE[v];
    if (!THEME_NAMES.includes(v)) {
      const sk = localStorage.getItem('hm_skin');
      if (sk && SKIN_MIGRATE[sk]) v = SKIN_MIGRATE[sk];
      else if (localStorage.getItem('hm_theme') === 'dark') v = 'gelap';
      else if (!localStorage.getItem('hm_theme') && matchMedia('(prefers-color-scheme: dark)').matches) v = 'gelap';
      else v = 'terang';
    }
    localStorage.setItem('hm_theme2', v);
  } catch (e) {}
  return THEME_NAMES.includes(v) ? v : 'terang';
}
function currentTheme() { return document.documentElement.getAttribute('data-theme') || 'terang'; }
function renderThemeUI() {
  const t = currentTheme();
  document.querySelectorAll('[data-theme-opt]').forEach(b => {
    const on = b.dataset.themeOpt === t;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  const bn = $('skinBanner');
  if (bn) {
    let dismissed = '';
    try { dismissed = localStorage.getItem('hm_theme_banner') || ''; } catch (e) {}
    if (THEME_BANNERS[t] && dismissed !== t) {
      $('skinBannerText').innerHTML = THEME_BANNERS[t];
      bn.hidden = false;
    } else bn.hidden = true;
  }
}
function applyTheme(name, save) {
  if (!THEME_NAMES.includes(name)) name = 'terang';
  const switching = save !== false && currentTheme() !== name;
  const reduced = typeof REDUCED_MOTION === 'function' && REDUCED_MOTION();
  const doApply = () => {
    document.documentElement.setAttribute('data-theme', name);
    const mt = document.querySelector('meta[name=theme-color]');
    if (mt) mt.content = THEME_META[name];
    const fav = document.getElementById('faviconLink');
    if (fav) fav.href = FAVICONS[name] || FAVICON_DEFAULT;
    if (save !== false) { try { localStorage.setItem('hm_theme2', name); } catch (e) {} }
    renderThemeUI();
  };
  if (!switching || reduced) { doApply(); return; }
  /* Ganti tema lembut (hm-v20): View Transition crossfade bila tersedia;
     fallback transisi warna permukaan lewat kelas hm-switching. */
  if (document.startViewTransition) {
    try { document.startViewTransition(doApply); return; } catch (e) { /* lanjut fallback */ }
  }
  document.documentElement.classList.add('hm-switching');
  requestAnimationFrame(() => requestAnimationFrame(() => {
    doApply();
    setTimeout(() => document.documentElement.classList.remove('hm-switching'), 380);
  }));
}

/* ---------- Notifikasi (getNotifs + izin browser, seperti live) ---------- */
/* Notifikasi perubahan jadwal AFYA (interim 12 jam, dari
   jadwal-afya-data.json via jadwal-afya.js) digabung di lonceng yang sama,
   di atas notifikasi backend. Status terbaca disimpan per id stabil. */
const AK = 'hm_afya_notif_seen';
const CK = 'hm_notif_dibersihkan_v1';
function afyaNotifs() { return window.AFYA_NOTIFICATIONS || []; }
function afyaSeen() { try { return JSON.parse(localStorage.getItem(AK) || '[]'); } catch (e) { return []; } }
function notifDibersihkan_() {
  try {
    const v = JSON.parse(localStorage.getItem(CK) || '{}');
    return { sim: Array.isArray(v.sim) ? v.sim.map(String) : [], backend: Array.isArray(v.backend) ? v.backend.map(String) : [] };
  } catch (e) { return { sim: [], backend: [] }; }
}
function simpanNotifDibersihkan_(v) {
  try { localStorage.setItem(CK, JSON.stringify({ sim: v.sim.slice(-500), backend: v.backend.slice(-500) })); } catch (e) {}
}
function notifTerlihat_() {
  const bersih = notifDibersihkan_();
  return {
    sim: afyaNotifs().filter(n => !bersih.sim.includes(String(n.id))),
    backend: NT.filter(n => !bersih.backend.includes(String(n.id)))
  };
}
function bersihkanNotifikasi_() {
  const terlihat = notifTerlihat_();
  if (!terlihat.sim.length && !terlihat.backend.length) return;
  const bersih = notifDibersihkan_();
  bersih.sim = [...new Set(bersih.sim.concat(terlihat.sim.map(n => String(n.id))))];
  bersih.backend = [...new Set(bersih.backend.concat(terlihat.backend.map(n => String(n.id))))];
  simpanNotifDibersihkan_(bersih);
  if (NT[0]) localStorage.setItem(NK, NT[0].id);
  const aIds = afyaNotifs().map(n => n.id);
  if (aIds.length) localStorage.setItem(AK, JSON.stringify(aIds.slice(0, 200)));
  nRender();
  toast('Pemberitahuan dibersihkan.');
}
function nRender() {
  const box = $('notifList'); if (!box) return;
  const seen = localStorage.getItem(NK) || '';
  const aSeen = afyaSeen();
  const terlihat = notifTerlihat_();
  const unread = terlihat.backend.filter(n => String(n.id) > seen).length +
    terlihat.sim.filter(n => !aSeen.includes(n.id)).length;
  const bell = $('bellN');
  bell.textContent = unread; bell.classList.toggle('hidden', !unread);
  const semua = terlihat.sim.concat(terlihat.backend);
  const tombolBersihkan = $('notifClear');
  if (tombolBersihkan) tombolBersihkan.disabled = !semua.length;
  box.innerHTML = semua.length ? semua.slice(0, 20).map(n =>
    `<div class="notif-item"><span class="dot"></span><span><b>${esc(istilahTampil_(n.title || ''))}</b>${n.body ? ' — ' + esc(istilahTampil_(n.body)) : ''}<br><small style="color:var(--ink-3)">${esc(istilahTampil_(n.date || ''))}</small></span></div>`).join('')
    : '<p class="hint" style="margin-top:10px">Tidak ada pemberitahuan.</p>';
}
function showN(n) {
  try { new Notification(istilahTampil_(n.title || 'RS Hermina Balikpapan'), { body: istilahTampil_(n.body || ''), icon: 'icon-192.png' }); } catch (e) {}
}
async function pollNotif() {
  try { NT = await apiGet('getNotifs') || []; } catch (e) { return; }
  if (NT.length && !localStorage.getItem(NK) && !localStorage.getItem(NF)) {
    localStorage.setItem(NK, NT[0].id); localStorage.setItem(NF, NT[0].id);
  }
  const first = localStorage.getItem(NF) || '';
  const fresh = NT.filter(n => String(n.id) > first).reverse().slice(-3);
  if (fresh.length) {
    localStorage.setItem(NF, NT[0].id);
    if (!REDUCED_MOTION()) { const bb = $('bellBtn'), bn = $('bellN');
      if (bb) { bb.classList.remove('hm-ring'); void bb.offsetWidth; bb.classList.add('hm-ring');
        setTimeout(() => bb.classList.remove('hm-ring'), 750); }
      if (bn) { bn.classList.remove('hm-pop'); void bn.offsetWidth; bn.classList.add('hm-pop');
        setTimeout(() => bn.classList.remove('hm-pop'), 420); } }
    if ('Notification' in window && Notification.permission === 'granted') fresh.forEach(showN);
  }
  if (NT[0] && navigator.serviceWorker && navigator.serviceWorker.controller)
    navigator.serviceWorker.controller.postMessage({ t: 'seen', id: NT[0].id });
  nRender();
}
async function askNotif() {
  if (!('Notification' in window)) { toast('Peramban ini belum mendukung notifikasi.'); return 'unsupported'; }
  let p = Notification.permission;
  try { p = await Notification.requestPermission(); } catch (e) {}
  try { localStorage.setItem('hm_notif_permission', p); } catch (e) {}
  toast(p === 'granted' ? 'Notifikasi diaktifkan.' : 'Notifikasi tidak diizinkan.');
  if (p === 'granted' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (reg.periodicSync) {
        try { await reg.periodicSync.register('hm-notif', { minInterval: 6 * 3600 * 1000 }); } catch (e) {}
      }
      /* Push hanya bila kunci VAPID publik memang terisi — jangan
         mengarang kunci. Default kosong: cukup izin + periodic sync. */
      const vapid = typeof window.HM_VAPID_PUBLIC === 'string' ? window.HM_VAPID_PUBLIC.trim() : '';
      if (vapid && reg.pushManager) {
        const raw = atob(vapid.replace(/-/g, '+').replace(/_/g, '/') +
          '='.repeat((4 - vapid.length % 4) % 4));
        const key = Uint8Array.from(raw, c => c.charCodeAt(0));
        await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        try { localStorage.setItem('hm_push_subscribed', '1'); } catch (e) {}
      }
    } catch (e) {}
  }
  nRender();
  refreshPwaPrompt_();
  return p;
}
function closeNotif() {
  $('notifPanel').classList.remove('show');
  $('bellBtn').setAttribute('aria-expanded', 'false');
}
function toggleNotif() {
  const panel = $('notifPanel');
  const opening = !panel.classList.contains('show');
  panel.classList.toggle('show', opening);
  $('bellBtn').setAttribute('aria-expanded', opening ? 'true' : 'false');
  if (opening) {
    nRender();
    if (NT[0]) localStorage.setItem(NK, NT[0].id);
    const aIds = notifTerlihat_().sim.map(n => n.id);
    if (aIds.length) localStorage.setItem(AK, JSON.stringify(aIds.slice(0, 200)));
    $('bellN').classList.add('hidden');
  }
}

/* ---------- Pasang aplikasi (PWA) + kartu ajakan ---------- */
let DEF = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function instShow() {
  const btn = $('btnInstall');
  if (btn) btn.style.display = (standalone() || !DEF) ? 'none' : '';
  refreshPwaPrompt_();
}
async function installApp() {
  if (standalone()) { toast('Aplikasi sudah terpasang.'); refreshPwaPrompt_(); return; }
  if (DEF) {
    DEF.prompt();
    const c = await DEF.userChoice;
    if (c.outcome === 'accepted') DEF = null;
    instShow();
  } else toast('Menu peramban → "Tambahkan ke Layar Utama".', 4000);
  refreshPwaPrompt_();
}
/* Kartu #pwaPrompt: sopan — hanya bila belum standalone, ada yang bisa
   ditawarkan (install prompt / izin notifikasi belum granted), tidak
   baru ditutup (<14 hari), dan setelah interaksi pertama / 8 detik. */
let PWA_DUE_ = false;
function refreshPwaPrompt_() {
  const card = $('pwaPrompt'); if (!card) return;
  const notifDidukung = 'Notification' in window;
  const notifBeres = notifDidukung && Notification.permission === 'granted';
  const installBeres = !!standalone();
  const installBtn = $('pwaInstallBtn'), notifBtn = $('pwaNotifBtn');
  if (installBtn) installBtn.hidden = installBeres;
  if (notifBtn) notifBtn.hidden = !notifDidukung || notifBeres;
  let dismissed = 0;
  try { dismissed = +localStorage.getItem('hm_pwa_dismissed') || 0; } catch (e) {}
  const baruDitutup = dismissed && (Date.now() - dismissed) < 14 * 24 * 3600 * 1000;
  const adaTawaran = !!DEF || (notifDidukung && !notifBeres);
  card.hidden = !(PWA_DUE_ && !installBeres && adaTawaran && !baruDitutup &&
    !(installBeres && notifBeres));
}
function initPwaPrompt_() {
  const card = $('pwaPrompt'); if (!card) return;
  const close = $('pwaClose'), installBtn = $('pwaInstallBtn'), notifBtn = $('pwaNotifBtn');
  if (close) close.addEventListener('click', () => {
    try { localStorage.setItem('hm_pwa_dismissed', String(Date.now())); } catch (e) {}
    card.hidden = true;
  });
  if (installBtn) installBtn.addEventListener('click', installApp);
  if (notifBtn) notifBtn.addEventListener('click', askNotif);
  const due = () => { if (!PWA_DUE_) { PWA_DUE_ = true; refreshPwaPrompt_(); } };
  document.addEventListener('pointerdown', due, { once: true, passive: true });
  document.addEventListener('keydown', due, { once: true });
  setTimeout(due, 8000);
  refreshPwaPrompt_();
}

/* ---------- Admin (alur live: login, adminList, adminSave, adminDelete, adminColumn, adminUpload, adminStats) ---------- */
const ADM = {
  'Promos': { t: 'Promo', help: 'Promo aktif dipakai rekomendasi paket dan tautan promo. Rincian: satu poin per baris.', cols: ['title', 'category', 'discountDetails', 'isActive'], f: [['title', 'Judul promo', 'text'], ['category', 'Kategori', 'sel:Promo,Layanan Kamar,Program Unggulan,Fasilitas,Info'], ['description', 'Deskripsi singkat', 'area'], ['details', 'Rincian (satu poin per baris)', 'area6'], ['discountDetails', 'Keterangan singkat', 'text'], ['price', 'Harga (Rp, opsional)', 'num'], ['bannerUrl', 'Gambar promo (URL atau unggah)', 'img'], ['startDate', 'Mulai (kosong = selalu tampil)', 'date'], ['endDate', 'Berakhir', 'date'], ['isActive', 'Tampilkan di website', 'bool']] },
  'MCU': { t: 'Paket MCU', help: 'Rincian pemeriksaan: satu per baris.', cols: ['name', 'category', 'total', 'isActive'], f: [['name', 'Nama paket', 'text'], ['category', 'Kategori', 'text'], ['items', 'Rincian pemeriksaan (satu per baris)', 'area10'], ['total', 'Total (Rp)', 'num'], ['isActive', 'Tampilkan di website', 'bool']] },
  'Packages': { t: 'Paket Layanan', help: 'Baris rincian yang berakhiran titik dua (:) tampil sebagai sub-judul. Pilihan harga: NAMA|HARGA, satu per baris.', cols: ['name', 'category', 'isActive'], f: [['name', 'Nama paket', 'text'], ['category', 'Kategori', 'text'], ['description', 'Deskripsi singkat', 'area'], ['details', 'Rincian (satu poin per baris)', 'area10'], ['options', 'Pilihan & harga (NAMA|HARGA per baris)', 'area6'], ['terms', 'Syarat dan ketentuan (per baris)', 'area6'], ['note', 'Catatan', 'text'], ['isActive', 'Tampilkan di website', 'bool']] },
  'Doctors': { t: 'Jadwal Dokter', simrs: true, help: 'Daftar dokter mengikuti SIM-RS.', cols: [], f: [] },
  'Contacts': { t: 'Kontak WhatsApp', help: 'Petugas yang dihubungi pasien. Pilih keperluannya. Maksimal 10 kontak, minimal 1 aktif.', cols: ['label', 'number', 'purposes', 'isActive'], f: [['label', 'Nama petugas', 'text'], ['number', 'Nomor WhatsApp (08... atau 62...)', 'text'], ['purposes', 'Untuk keperluan', 'multi'], ['isActive', 'Aktif', 'bool']] },
  'Tarif': { t: 'Tarif Harga', help: 'Database harga untuk pertanyaan pasien (harga angka saja). Hanya yang Aktif yang dijawab ke pasien.', cols: ['name', 'category', 'price', 'isActive'], f: [['name', 'Nama layanan/tindakan', 'text'], ['category', 'Kategori', 'text'], ['price', 'Harga (Rp)', 'num'], ['note', 'Catatan (syarat, keterangan)', 'area'], ['isActive', 'Aktif (boleh dijawab)', 'bool']] },
  'Notifs': { t: 'Notifikasi', help: 'Pemberitahuan di lonceng website. Terisi otomatis saat promo/paket/tarif diubah; tambah manual untuk fitur baru.', cols: ['title', 'body', 'date', 'isActive'], f: [['title', 'Judul', 'text'], ['body', 'Isi singkat', 'area'], ['isActive', 'Tampilkan', 'bool']] },
  'Settings': { t: 'Teks & Pengaturan', help: 'Sapaan WhatsApp, catatan jadwal, link Instagram, link Mobile JKN, dan teks lain di website.', cols: ['key', 'value'], f: [['key', 'Kunci', 'key'], ['value', 'Isi', 'area']], nokey: true },
  'Statistik': { t: 'Statistik', stats: true }
};
const A = { sheet: 'Promos', rows: [], edit: null, extra: [] };
const KEYF = sheet => sheet === 'Settings' ? 'key' : 'id';
const PURPOSES = ['paket', 'booking', 'telemedicine', 'igd'];

function openLogin() {
  if (S.token) { go('admin'); showAdmin(); return; }
  $('loginErr').style.display = 'none';
  openSheet('sheetLogin');
}
async function doLogin(ev) {
  ev.preventDefault();
  const btn = $('loginBtn'), err = $('loginErr');
  btn.disabled = true; btn.textContent = 'Memeriksa...'; err.style.display = 'none';
  try {
    const r = await apiPost({ action: 'login', username: $('loginUser').value, password: $('loginPass').value });
    if (!r.success) throw new Error(r.error);
    S.token = r.token; S.admin = r.admin;
    sessionStorage.setItem('hm_token', r.token);
    sessionStorage.setItem('hm_admin', JSON.stringify(r.admin));
    $('loginPass').value = '';
    closeSheets(); go('admin'); showAdmin();
  } catch (e) {
    err.textContent = e.message; err.style.display = 'block';
  }
  btn.disabled = false; btn.textContent = 'Masuk';
}
async function showAdmin() {
  $('adminName').textContent = S.admin ? '· ' + (S.admin.name || '') : '';
  renderTabs();
  await loadAdmin();
}
function renderTabs() {
  $('adminTabs').innerHTML = Object.keys(ADM).map(k =>
    `<button type="button" class="chip ${A.sheet === k ? 'on' : ''}" data-atab="${k}" aria-pressed="${A.sheet === k}">${ADM[k].t}</button>`).join('');
  $('adminTabs').querySelectorAll('[data-atab]').forEach(b => b.addEventListener('click', () => { A.sheet = b.dataset.atab; renderTabs(); loadAdmin(); }));
}
async function loadAdmin() {
  const cfg = ADM[A.sheet];
  $('adminHelp').textContent = cfg.help || '';
  $('colTools').innerHTML = ['Promos', 'MCU', 'Packages', 'Contacts'].includes(A.sheet)
    ? '<button type="button" id="colAdd">+ Tambah kolom</button><button type="button" id="colDel">− Hapus kolom</button>' : '';
  const ca = $('colAdd'), cd = $('colDel');
  if (ca) ca.addEventListener('click', () => colOp('add'));
  if (cd) cd.addEventListener('click', () => colOp('delete'));
  $('adminSync').style.display = 'none'; /* sinkron web Hermina tidak dipakai lagi */
  $('adminAdd').style.display = (cfg.stats || cfg.simrs) ? 'none' : '';
  if (cfg.simrs) {
    /* ALL IN SIM-RS: sheet Doctors di database tidak dibaca website,
       jadi tidak ditampilkan/diedit di sini agar tidak ada yang
       mengubah sumber yang sudah tidak dipakai. */
    $('adminTableWrap').style.display = 'none';
    $('statsBox').style.display = '';
    $('statsBox').innerHTML = '<p class="hint">Daftar dokter mengikuti SIM-RS. Nama, klinik, spesialisasi, hari, jam, dan penjamin dokter diambil dari data sinkron SIM-RS, bukan dari database website. Perubahan jadwal dilakukan di SIM-RS dan tampil setelah sinkronisasi berikutnya.</p>';
    return;
  }
  if (cfg.stats) { $('adminTableWrap').style.display = 'none'; $('statsBox').style.display = ''; loadStats(); return; }
  $('adminTableWrap').style.display = ''; $('statsBox').style.display = 'none';
  $('adminBody').innerHTML = '<tr><td class="hint" style="padding:14px">Memuat...</td></tr>';
  try {
    const r = await apiPost({ action: 'adminList', token: S.token, sheet: A.sheet });
    if (!r.success) { if (/sesi/i.test(r.error || '')) forceLogout(); throw new Error(r.error); }
    A.extra = r.extra || [];
    let rows = r.data || [];
    if (A.sheet === 'Settings') {
      const byKey = {}; rows.forEach(x => byKey[x.key] = x);
      rows = Object.keys(DEFAULT_SET).map(k => byKey[k] || { key: k, value: DEFAULT_SET[k], _def: true })
        .concat(rows.filter(x => !(x.key in DEFAULT_SET)));
    }
    A.rows = rows; renderAdmin();
  } catch (e) {
    $('adminBody').innerHTML = '<tr><td style="padding:14px;color:#C42B1C">' + esc(e.message) + '</td></tr>';
  }
}
function cellVal(row, col) {
  const v = row[col];
  if (col === 'isActive') {
    const on = v === true || String(v).toLowerCase() === 'true' || v === 1;
    return `<button type="button" class="chip ${on ? 'on' : ''}" data-toggle-active>${on ? 'Aktif' : 'Nonaktif'}</button>`;
  }
  if (col === 'price' || col === 'total') return v ? rp(v) : '';
  return esc(String(v == null ? '' : v).slice(0, 60));
}
function renderAdmin() {
  const cfg = ADM[A.sheet];
  const q = ($('adminSearch').value || '').toLowerCase();
  const cols = cfg.cols.concat(A.extra || []);
  $('adminHead').innerHTML = cols.map(c => `<th>${esc(c)}</th>`).join('') + '<th>Aksi</th>';
  const rows = A.rows.map((r, i) => ({ r, i })).filter(({ r }) => !q || JSON.stringify(r).toLowerCase().includes(q));
  $('adminBody').innerHTML = rows.map(({ r, i }) =>
    `<tr>${cols.map(c => `<td data-col="${esc(c)}" data-row="${i}">${cellVal(r, c)}</td>`).join('')}<td><span class="acts"><button type="button" data-edit-row="${i}">Ubah</button></span></td></tr>`).join('') ||
    '<tr><td class="hint" style="padding:14px">Tidak ada data.</td></tr>';
  $('adminBody').querySelectorAll('[data-edit-row]').forEach(b => b.addEventListener('click', () => openEdit(A.rows[+b.dataset.editRow])));
  $('adminBody').querySelectorAll('[data-toggle-active]').forEach(b => b.addEventListener('click', ev => {
    const td = ev.target.closest('td'); toggleActive(A.rows[+td.dataset.row]);
  }));
}
async function toggleActive(row) {
  const key = KEYF(A.sheet);
  const cur = row.isActive === true || String(row.isActive).toLowerCase() === 'true';
  const out = { [key]: row[key], isActive: !cur };
  const r = await apiPost({ action: 'adminSave', token: S.token, sheet: A.sheet, row: out }).catch(() => ({}));
  if (r.success) { toast('Tersimpan.'); afterChange(); } else toast('Gagal: ' + (r.error || 'tidak diketahui'), 3500);
}
function fieldHtml(f, val) {
  const [name, label, type] = f;
  const id = 'f-' + name;
  if (type === 'bool') return `<label class="edit-check"><input type="checkbox" id="${id}" ${val === true || String(val).toLowerCase() === 'true' ? 'checked' : ''}> ${esc(label)}</label>`;
  if (type === 'multi') {
    const set = String(val || '').split(',').map(x => x.trim());
    return `<div class="field"><span class="fld-label">${esc(label)}</span>${PURPOSES.map(p =>
      `<label class="edit-check"><input type="checkbox" name="f-purposes" value="${p}" ${set.includes(p) ? 'checked' : ''}> ${p}</label>`).join('')}</div>`;
  }
  if (type && type.startsWith('sel:')) {
    const os = type.slice(4).split(',');
    return `<div class="field"><label for="${id}">${esc(label)}</label><select id="${id}">${os.map(o => `<option ${String(val) === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
  }
  if (type === 'area' || type === 'area6' || type === 'area10')
    return `<div class="field"><label for="${id}">${esc(label)}</label><textarea id="${id}" rows="${type === 'area10' ? 10 : type === 'area6' ? 6 : 3}">${esc(val == null ? '' : val)}</textarea></div>`;
  if (type === 'img')
    return `<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" type="text" value="${esc(val == null ? '' : val)}" placeholder="URL gambar"><input type="file" id="${id}-file" accept="image/jpeg" style="margin-top:6px"><p class="hint">Unggah JPEG (maks 700 KB) atau tempel URL.</p></div>`;
  if (type === 'key')
    return `<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" type="text" value="${esc(val == null ? '' : val)}" ${A.edit ? 'readonly' : ''}></div>`;
  return `<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" type="${type === 'num' ? 'number' : type === 'date' ? 'date' : 'text'}" value="${esc(val == null ? '' : val)}"></div>`;
}
function openEdit(row) {
  if (ADM[A.sheet].simrs) return; /* daftar dokter mengikuti SIM-RS */
  A.edit = row || null;
  const cfg = ADM[A.sheet];
  $('editTitle').textContent = (row ? 'Ubah ' : 'Tambah ') + cfg.t;
  const fields = cfg.f.concat((A.extra || []).map(x => [x, x, 'text']));
  $('editBody').innerHTML = fields.map(f => fieldHtml(f, row ? row[f[0]] : '')).join('');
  $('editDel').style.display = row ? '' : 'none';
  cfg.f.forEach(f => {
    if (f[2] === 'img') {
      const file = $('f-' + f[0] + '-file');
      if (file) file.addEventListener('change', () => pickImg(f[0], file));
    }
  });
  openSheet('sheetEdit');
}
async function pickImg(field, input) {
  const file = input.files && input.files[0];
  if (!file) return;
  if (file.size > 700000) return toast('Gambar terlalu besar (maks 700 KB).', 3500);
  const b64 = await new Promise(res => {
    const rd = new FileReader();
    rd.onload = () => res(String(rd.result).split(',')[1]);
    rd.readAsDataURL(file);
  });
  toast('Mengunggah gambar...');
  const r = await apiPost({ action: 'adminUpload', token: S.token, image: b64 }).catch(() => ({}));
  if (r.success && r.url) { $('f-' + field).value = r.url; toast('Gambar terunggah.'); }
  else toast('Gagal mengunggah: ' + (r.error || 'tidak diketahui'), 3500);
}
async function saveEdit(ev) {
  ev.preventDefault();
  if (ADM[A.sheet].simrs) return;
  const cfg = ADM[A.sheet];
  const row = {};
  if (A.edit) row[KEYF(A.sheet)] = A.edit[KEYF(A.sheet)];
  cfg.f.concat((A.extra || []).map(x => [x, x, 'text'])).forEach(f => {
    const [name, , type] = f;
    if (type === 'bool') row[name] = $('f-' + name).checked;
    else if (type === 'multi') row[name] = [...document.querySelectorAll('input[name="f-purposes"]:checked')].map(x => x.value).join(',');
    else row[name] = $('f-' + name).value;
  });
  const btn = $('editSave');
  btn.disabled = true; btn.textContent = 'Menyimpan...';
  try {
    const r = await apiPost({ action: 'adminSave', token: S.token, sheet: A.sheet, row });
    if (!r.success) throw new Error(r.error);
    closeSheets(); toast('Tersimpan.'); afterChange();
  } catch (e) { toast('Gagal menyimpan: ' + e.message, 3500); }
  btn.disabled = false; btn.textContent = 'Simpan';
}
async function deleteEdit() {
  if (ADM[A.sheet].simrs) return;
  if (!A.edit || !confirm('Hapus data ini?')) return;
  const r = await apiPost({ action: 'adminDelete', token: S.token, sheet: A.sheet, id: A.edit[KEYF(A.sheet)] }).catch(() => ({}));
  if (r.success) { closeSheets(); toast('Data dihapus.'); afterChange(); }
  else toast('Gagal menghapus: ' + (r.error || 'tidak diketahui'), 3500);
}
async function colOp(op) {
  const name = prompt(op === 'add' ? 'Nama kolom baru (huruf/angka/_ , maks 30):' : 'Nama kolom yang dihapus:');
  if (!name) return;
  const r = await apiPost({ action: 'adminColumn', token: S.token, sheet: A.sheet, op, name: name.trim() }).catch(() => ({}));
  if (r.success) { toast('Kolom diperbarui.'); loadAdmin(); }
  else toast('Gagal: ' + (r.error || 'tidak diketahui'), 3500);
}
async function syncDoctors() { /* nonaktif: daftar dokter mengikuti SIM-RS */ }
function afterChange() { loadAdmin(); loadAll(true); }
function forceLogout() {
  S.token = ''; S.admin = null;
  sessionStorage.clear();
  toast('Sesi habis. Silakan login ulang.', 3500);
  go('beranda');
}
async function logout() {
  try { await apiPost({ action: 'logout', token: S.token }); } catch (e) {}
  forceLogout();
}

/* ---------- Statistik admin ---------- */
let ST = null, CHART = null;
function needChart() {
  if (window.Chart) return Promise.resolve();
  return new Promise(res => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js';
    s.onload = res; s.onerror = res; document.head.appendChild(s);
  });
}
async function loadStats() {
  await needChart();
  const box = $('statsBox');
  box.innerHTML = '<p class="hint">Memuat statistik...</p>';
  const r = await apiPost({ action: 'adminStats', token: S.token }).catch(() => ({ error: 'Gagal memuat' }));
  if (!r.success) { if (/sesi/i.test(r.error || '')) forceLogout(); box.innerHTML = '<p class="hint">' + esc(r.error || 'Gagal memuat') + '</p>'; return; }
  ST = r; drawStats();
}
function countUpStats() {
  if (REDUCED_MOTION() || !window.requestAnimationFrame) return;
  document.querySelectorAll('#statsBox [data-count]').forEach(el => {
    const target = +el.dataset.count || 0; if (!target) return;
    const t0 = performance.now(), dur = 650;
    const step = now => { const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * e).toLocaleString('id-ID');
      if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
function drawStats() {
  if (!ST) return;
  const days = Number(($('stPeriod') || {}).value || 30);
  const visits = ST.visits.filter(v => !days || (Date.now() - new Date(v[0]).getTime()) <= days * 864e5);
  const totW = visits.reduce((a, v) => a + v[1], 0);
  const totU = visits.reduce((a, v) => a + v[2], 0);
  const leads = ST.leads || [];
  $('statsBox').innerHTML = `
    <div class="stats-grid">
      <div class="stat-box"><b data-count="${totW}">${totW.toLocaleString('id-ID')}</b><span>Kunjungan (${days || 'semua'} hari)</span></div>
      <div class="stat-box"><b data-count="${totU}">${totU.toLocaleString('id-ID')}</b><span>Pengunjung unik</span></div>
      <div class="stat-box"><b data-count="${leads.length}">${leads.length}</b><span>Total lead masuk</span></div>
      <div class="stat-box"><b>${ST.ratings ? ST.ratings.avg : 0}</b><span>Rating rata-rata (${ST.ratings ? ST.ratings.count : 0} penilaian)</span></div>
    </div>
    <div class="stat-controls">
      <select id="stPeriod" class="chip" aria-label="Periode">
        <option value="7">7 hari terakhir</option><option value="30" selected>30 hari terakhir</option><option value="90">90 hari terakhir</option><option value="0">Semua</option>
      </select>
      <select id="stType" aria-label="Jenis grafik">
        <option value="bar">Grafik batang</option><option value="line">Grafik garis</option>
      </select>
    </div>
    <div class="chart-wrap"><canvas id="stChart" height="180"></canvas></div>
    <h3 style="margin:18px 2px 8px">Lead Terbaru</h3>
    <div class="tbl-wrap"><table class="admin"><thead><tr><th>Tanggal</th><th>Jenis</th><th>Dokter</th><th>Poli</th><th>Petugas</th><th>Rencana</th><th>Sumber</th></tr></thead>
    <tbody>${leads.slice(-50).reverse().map(l => `<tr>${l.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') || '<tr><td class="hint" style="padding:12px">Belum ada lead.</td></tr>'}</tbody></table></div>`;
  countUpStats();
  $('stPeriod').value = String(days);
  $('stPeriod').addEventListener('change', drawStats);
  $('stType').addEventListener('change', drawStats);
  if (window.Chart) {
    if (CHART) CHART.destroy();
    CHART = new Chart($('stChart'), {
      type: $('stType').value,
      data: {
        labels: visits.map(v => v[0]),
        datasets: [
          { label: 'Kunjungan', data: visits.map(v => v[1]), backgroundColor: 'rgba(10,122,75,.55)', borderColor: '#0a7a4b', tension: .3 },
          { label: 'Pengunjung unik', data: visits.map(v => v[2]), backgroundColor: 'rgba(0,122,255,.45)', borderColor: '#007aff', tension: .3 }
        ]
      },
      options: { responsive: true, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } }
    });
  }
}

/* ---------- Inisialisasi ---------- */
document.addEventListener('DOMContentLoaded', () => {
  /* Tema tampilan (SATU pemilih): resolusi + migrasi kunci lama, lalu ikat tombolnya
     PALING AWAL dan dijaga null — kegagalan binding lain tidak boleh mematikan tema. */
  applyTheme(resolveTheme(), false);
  const temaBtnEarly = $('skinBtn');
  if (temaBtnEarly) temaBtnEarly.addEventListener('click', () => openSheet('sheetTema'));
  const temaMenuEarly = $('temaMenuBtn');
  if (temaMenuEarly) temaMenuEarly.addEventListener('click', () => openSheet('sheetTema'));
  const sbc = $('skinBannerClose'); if (sbc) sbc.addEventListener('click', () => { $('skinBanner').hidden = true; try { localStorage.setItem('hm_theme_banner', currentTheme()); } catch (e) {} });
  document.querySelectorAll('[data-theme-opt]').forEach(b => b.addEventListener('click', () => { applyTheme(b.dataset.themeOpt); closeSheets(); }));
  /* navigasi */
  document.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => go(b.dataset.go, b.dataset.anchor)));
  window.addEventListener('hashchange', routeFromHash);
  /* header */
  $('bellBtn').addEventListener('click', e => { e.stopPropagation(); toggleNotif(); });
  document.addEventListener('click', e => { if (!e.target.closest('#notifPanel') && !e.target.closest('#bellBtn')) closeNotif(); });
  $('notifPerm').addEventListener('click', askNotif);
  $('notifClear').addEventListener('click', bersihkanNotifikasi_);
  $('posterLightboxClose').addEventListener('click', tutupPoster_);
  $('posterLightbox').addEventListener('click', e => { if (e.target === e.currentTarget) tutupPoster_(); });
  renderPkgChips(); renderPkgs(); nRender();
  $('menuBtn').addEventListener('click', () => openSheet('sheetMenu'));
  $('btnAdmin').addEventListener('click', openLogin);
  $('btnInstall').addEventListener('click', installApp);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); DEF = e; instShow(); });
  window.addEventListener('appinstalled', () => { DEF = null; instShow(); });
  instShow();
  initPwaPrompt_();
  $('scrim').addEventListener('click', () => closeSheets());
  document.addEventListener('keydown', sheetKeydown);
  document.querySelectorAll('.sheet .grab').forEach(g => g.addEventListener('click', () => closeSheets()));
  /* beranda */
  $('homeSearch').addEventListener('submit', e => { e.preventDefault(); $('jadwalSearch').value = $('homeSearchInput').value; go('jadwal'); renderDoctors(); });
  $('rekForm').addEventListener('submit', mintaRekomendasi);
  $('stars').querySelectorAll('button').forEach(b => b.addEventListener('click', () => setStar(+b.dataset.star)));
  $('stars').addEventListener('keydown', e => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = Math.min(5, Math.max(1, (RS || 0) + (e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1)));
    setStar(next);
    const btn = $('stars').querySelector('[data-star="' + next + '"]');
    if (btn) btn.focus();
  });
  $('ratingForm').addEventListener('submit', sendRating);
  $('mapOpenBtn').addEventListener('click', () => window.open('https://www.google.com/maps?q=RS+Hermina+Balikpapan', '_blank', 'noopener'));
  /* jadwal */
  $('jadwalSearch').addEventListener('input', debounce(() => { S.docLimit = 24; renderDoctors(); }));
  $('doctorSpec').addEventListener('change', () => { S.docLimit = 24; renderDoctors(); });
  bindTanggal_(); hookEngine_();
  $('doctorMore').addEventListener('click', () => { S.docLimit += 24; renderDoctors(); });
  $('bookForm').addEventListener('submit', sendBooking);
  $('docBookBtn').addEventListener('click', () => { const i = DOC_OPEN; closeSheets(); if (i >= 0) bookDoctor(i); });
  $('docShareBtn').addEventListener('click', () => { if (DOC_OPEN >= 0) shareDoctor(DOC_OPEN); });
  /* paket */
  $('mcuSearch').addEventListener('input', debounce(renderMcu));
  $('pkgSearch').addEventListener('input', debounce(renderPkgs));
  $('paketPesanBtn').addEventListener('click', () => openOrder(DETAIL.kind, DETAIL.idx));
  const paketShareBtn = $('paketShareBtn');
  if (paketShareBtn) paketShareBtn.addEventListener('click', () => shareItem_(DETAIL.kind, DETAIL.idx));
  $('paketTanya').addEventListener('click', () => {
    const it = DETAIL.kind === 'mcu' ? S.mcu[DETAIL.idx] : DETAIL.kind === 'promo' ? S.promos[DETAIL.idx] : S.packages[DETAIL.idx];
    const name = DETAIL.kind === 'promo' ? it.title : it.name;
    const staff = forPurpose('paket')[0];
    window.open(waLink(staff.number, 'Halo ' + staff.label + ', saya mau bertanya tentang ' + name), '_blank', 'noopener');
  });
  $('orderForm').addEventListener('submit', sendOrder);
  /* bantuan */
  $('qaForm').addEventListener('submit', askQ);
  $('tSpec').addEventListener('change', fillTeleDoctors);
  $('teleForm').addEventListener('submit', sendTele);
  $('teleGpsBtn').addEventListener('click', () => {
    if (!navigator.geolocation) return toast('Peramban tidak mendukung lokasi.');
    navigator.geolocation.getCurrentPosition(p => teleSetPin(p.coords.latitude, p.coords.longitude),
      () => toast('Lokasi tidak bisa diakses. Izinkan akses lokasi di peramban Anda.', 4000), { enableHighAccuracy: true, timeout: 20000 });
  });
  $('ambForm').addEventListener('submit', sendAmb);
  $('gpsBtn').addEventListener('click', gpsAmb);
  $('ambMapBtn').addEventListener('click', () => {
    if (AM.lat == null) { initMap().then(ok => toast(ok ? 'Peta dibuka — tandai lokasi jemput.' : 'Peta tidak dapat dimuat. Isi alamat jemput atau ambil titik GPS.', 4000)); return; }
    window.open('https://www.google.com/maps?q=' + AM.lat.toFixed(6) + ',' + AM.lon.toFixed(6), '_blank', 'noopener');
  });
  /* Peta ambulans: diinisialisasi dari showPage() saat halaman Ambulans
     ditampilkan (lihat sana) — tidak ada observer class di sini. */
  /* admin */
  $('loginForm').addEventListener('submit', doLogin);
  $('adminSearch').addEventListener('input', debounce(renderAdmin));
  $('adminAdd').addEventListener('click', () => openEdit(null));
  $('adminSync').addEventListener('click', syncDoctors);
  $('adminLogout').addEventListener('click', logout);
  $('editForm').addEventListener('submit', saveEdit);
  $('editDel').addEventListener('click', deleteEdit);
  /* service worker */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(reg => { reg.update().catch(() => {}); }).catch(() => {});
    /* Versi baru mengambil alih: muat ulang SEKALI agar HTML+JS yang
       berjalan selalu satu versi utuh (tidak campuran lama/baru). */
    if (navigator.serviceWorker.controller) {
      let swReloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swReloaded) return; swReloaded = true; location.reload();
      });
    }
    /* Beri tahu service worker alamat API agar periodic sync notifikasi
       (chk() di sw.js) bisa memeriksa pemberitahuan baru. */
    navigator.serviceWorker.ready.then(reg => { if (reg.active) reg.active.postMessage({ t: 'cfg', api: API_URL }); }).catch(() => {});
  }
  /* data + routing + notifikasi */
  $('year').textContent = new Date().getFullYear();
  routeFromHash();
  loadAll();
  setTimeout(pollNotif, 1200);
  setInterval(() => { if (!document.hidden) pollNotif(); }, 120000);
  document.addEventListener('afya-jadwal-ready', () => {
    AFYA_GAGAL = false;
    DATA_JADWAL_SIAP_ = true;
    /* Data AFYA tiba: bangun ulang daftar dokter dari AFYA (master
       nama/klinik/spesialisasi verbatim), bukan lagi dari backend. */
    buildGroups(); fillSpecs(); renderDoctors(); renderPopDocs(); fillTele(); renderJadwalUpdate();
    openFromHash();
    nRender();
  });
  document.addEventListener('afya-jadwal-gagal', () => {
    AFYA_GAGAL = true;
    DATA_JADWAL_SIAP_ = true;
    buildGroups(); renderDoctors(); renderPopDocs(); renderJadwalUpdate();
    openFromHash();
  });
  /* Deep link tidak pernah dibuang selagi data belum tiba; bila data
     sangat lama, beri tahu saja — hash tetap, item dibuka otomatis
     begitu data datang (renderAll/afya-jadwal-ready memanggil
     openFromHash). */
  setTimeout(() => {
    if (parseDeepLink_(location.hash) && DEEP_TERBUKA_ !== location.hash)
      toast('Data masih dimuat. Tautan akan dibuka otomatis begitu data tiba.', 4000);
  }, 30000);
});
