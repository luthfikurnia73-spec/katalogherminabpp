/*
 * jadwal-engine.js — glue + fallback JS untuk engine Rust/WASM
 * (jadwal-engine.wasm, sumber: rust-jadwal/jadwal_engine.rs).
 * Katalog dokter RS Hermina Balikpapan — filter praktek per tanggal.
 *
 * Kontrak (dipakai app.js):
 *   window.HM_ENGINE = {
 *     siap: Promise<boolean>,   // true bila WASM termuat & siap dipakai
 *     hitung(dayMask, stGrup, stJenis, stHari, hariTarget, hariKe)
 *       -> Uint8Array|null
 *   }
 *   dayMask    Uint8Array per grup, bit0=Senin .. bit6=Minggu
 *   stGrup     Int32Array indeks grup per status
 *   stJenis    Uint8Array 1=TIDAK_PRAKTEK, 2=BERUBAH_SEMENTARA
 *   stHari     Int32Array hari epoch UTC tanggal status
 *              (satu entri = satu hari; status berentang tanggal
 *               berlakuMulai..berlakuSampai WAJIB di-expand pemanggil
 *               menjadi satu entri per hari sebelum memanggil hitung)
 *   hariTarget int hari epoch UTC tanggal yang ditanya
 *   hariKe     0=Senin .. 6=Minggu untuk hariTarget
 *   Hasil per grup: 0=tidak praktek hari itu, 1=praktek normal,
 *   2=praktek berubah sementara. Aturan: praktek bila bit hariKe ada di
 *   dayMask ATAU ada BERUBAH_SEMENTARA grup itu pada hariTarget; bila ada
 *   TIDAK_PRAKTEK grup itu pada hariTarget -> 0 (menang atas semuanya).
 *
 * hitung() mengembalikan null bila WASM belum siap/gagal atau input tidak
 * valid — pemanggil memakai fallback JS identik (tersedia juga sebagai
 * HM_ENGINE.hitungJS dengan tanda tangan & aturan yang sama persis).
 *
 * Pemuatan lazy & tidak memblokir render: fetch dimulai setelah tick
 * pertama (setTimeout 0), streaming bila server mengirim MIME
 * application/wasm, selain itu fallback arrayBuffer.
 */
(function () {
  'use strict';

  var root = typeof window !== 'undefined' ? window : globalThis;

  // URL wasm: relatif terhadap file script ini; dapat ditimpa sebelum
  // script dimuat lewat window.HM_ENGINE_WASM_URL (mis. untuk pengujian).
  var wasmUrl = 'jadwal-engine.wasm';
  if (typeof root.HM_ENGINE_WASM_URL === 'string' && root.HM_ENGINE_WASM_URL) {
    wasmUrl = root.HM_ENGINE_WASM_URL;
  } else if (
    typeof document !== 'undefined' &&
    document.currentScript &&
    document.currentScript.src
  ) {
    wasmUrl = document.currentScript.src.replace(/[^/]*$/, 'jadwal-engine.wasm');
  }


  // Byte WASM tertanam (base64, 963 byte) — jalur unggah hanya menerima
  // teks, dan file sekecil ini lebih hemat tertanam daripada fetch terpisah.
  var WASM_B64 = 'AGFzbQEAAAABFwNgAX8Bf2ACf38AYAl/f39/f39/f38AAwQDAAECBQMBAAYGCAF/AUGAgAQLByUEBm1lbW9yeQIABWFsbG9jAAAHZGVhbGxvYwABBmhpdHVuZwACCuMGA6sCAQZ/AkAgAA0AQQAPCyAAQQ9qIQACQAJAQQAtAICAhIAARQ0AQQAoAoiAlIAAIQEMAQtBAEL4/w83A5CAhIAAQQBBAToAgICEgABBCCEBQQBBCDYCiICUgAALIABBeHEhAkEAIQNBACEAAkADQCAAIQQgASIARQ0BIABBjICEgABqKAAAIQEgAEGIgISAAGoiBSgAACIGIAJJDQALAkACQCAGIAJrIgZBD0sNAAJAIAQNAEEAIAE2AoiAlIAADAILIARBjICEgABqIAE2AAAMAQsgACACaiIAQYyAhIAAaiABNgAAIABBiICEgABqIAY2AAACQAJAIARFDQAgBEGMgISAAGogADYAAAwBC0EAIAA2AoiAlIAACyAFIAI2AAALIAVBCGohAwsgAwuDAgEHfwJAIABFDQAgAEGYgISAAEkNACAAQYiAlIAATw0AIABBiICEgABrIgBBeGohAiAAQYCAhIAAaigAACEDQQAoAoiAlIAAIQQDQCACIANqIQUgBCEGQQAhAAJAAkACQANAIAAhByAGIgBFDQEgAEGMgISAAGooAAAhBgJAIABBiICEgABqKAAAIgggAGogAkYNACAFIABHDQELCyAHDQFBACAGNgKIgJSAACAGIQQMAgtBACACNgKIgJSAACACQYyAhIAAaiAENgAAIAJBiICEgABqIAM2AAAMAwsgB0GMgISAAGogBjYAAAsgACACIAAgAkkbIQIgCCADaiEDDAALCwuuAgEHfyOAgICAAEEQayEJAkAgAUUNACAIRQ0AQQAhCkEBIAdB/wFxdEEAIAdBB0kbIQsCQANAIAEgCkYNAQJAAkAgAEUNAEEBIQcgCyAAIApqLQAAcQ0BC0EAIQcLIAggCmogBzoAACAKQQFqIQoMAAsLIARFDQAgA0UNACACRQ0AIAVFDQAgCUGCAjsBDCAJQQxqIQxBACENA0AgDUECRg0BQQJBACAMIA1qLQAAIg5BAkYbIQ8gBSEKIAIhCyADIQAgBCEHAkADQCAKRQ0BAkAgBygCACAGRw0AIAAtAAAgDkcNACALKAIAIglBAEgNACAJIAFPDQAgCCAJaiAPOgAACyAKQX9qIQogC0EEaiELIABBAWohACAHQQRqIQcMAAsLIA1BAWohDQwACwsL';
  function byteTertanam() {
    var bin = atob(WASM_B64);
    var buf = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return buf;
  }

  var exportsWasm = null; // { memory, alloc, dealloc, hitung }

  function muat() {
    if (
      typeof fetch !== 'function' ||
      typeof WebAssembly === 'undefined' ||
      typeof WebAssembly.instantiate !== 'function'
    ) {
      return Promise.resolve(false);
    }
    function selesai(instance) {
      var e = instance && instance.exports;
      if (
        !e ||
        !e.memory ||
        typeof e.alloc !== 'function' ||
        typeof e.dealloc !== 'function' ||
        typeof e.hitung !== 'function'
      ) {
        return false;
      }
      exportsWasm = e;
      return true;
    }
    function lewatArrayBuffer() {
      return fetch(wasmUrl)
        .then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.arrayBuffer();
        })
        .then(function (buf) {
          return WebAssembly.instantiate(buf, {});
        })
        .then(function (res) {
          return selesai(res.instance);
        });
    }
    // Utamakan byte tertanam; fetch hanya bila HM_ENGINE_WASM_URL ditimpa.
    if (!root.HM_ENGINE_WASM_URL) {
      return WebAssembly.instantiate(byteTertanam(), {})
        .then(function (res) { return selesai(res.instance); })
        .catch(function () { return false; });
    }
    if (typeof WebAssembly.instantiateStreaming === 'function') {
      return WebAssembly.instantiateStreaming(fetch(wasmUrl), {})
        .then(function (res) {
          return selesai(res.instance);
        })
        .catch(function () {
          // MIME salah / streaming ditolak: coba jalur arrayBuffer.
          return lewatArrayBuffer().catch(function () {
            return false;
          });
        });
    }
    return lewatArrayBuffer().catch(function () {
      return false;
    });
  }

  // Lazy: jangan bersaing dengan render pertama.
  var siap = new Promise(function (resolve) {
    setTimeout(function () {
      muat().then(resolve, function () {
        resolve(false);
      });
    }, 0);
  });

  function inputValid(dayMask, stGrup, stJenis, stHari, hariTarget, hariKe) {
    return (
      dayMask instanceof Uint8Array &&
      stGrup instanceof Int32Array &&
      stJenis instanceof Uint8Array &&
      stHari instanceof Int32Array &&
      stGrup.length === stJenis.length &&
      stGrup.length === stHari.length &&
      Number.isInteger(hariTarget) &&
      hariTarget >= -2147483648 &&
      hariTarget <= 2147483647 &&
      Number.isInteger(hariKe) &&
      hariKe >= 0 &&
      hariKe <= 6
    );
  }

  // Fallback JS identik dengan engine Rust (aturan & urutan sama persis).
  function hitungJS(dayMask, stGrup, stJenis, stHari, hariTarget, hariKe) {
    if (!inputValid(dayMask, stGrup, stJenis, stHari, hariTarget, hariKe)) {
      return null;
    }
    var n = dayMask.length;
    var out = new Uint8Array(n);
    var bit = 1 << hariKe;
    for (var i = 0; i < n; i++) {
      out[i] = dayMask[i] & bit ? 1 : 0;
    }
    // BERUBAH_SEMENTARA dulu (->2), lalu TIDAK_PRAKTEK (->0, menang).
    for (var pass = 0; pass < 2; pass++) {
      var jenisTarget = pass === 0 ? 2 : 1;
      for (var j = 0; j < stGrup.length; j++) {
        if (stHari[j] !== hariTarget || stJenis[j] !== jenisTarget) continue;
        var g = stGrup[j];
        if (g < 0 || g >= n) continue;
        out[g] = jenisTarget === 2 ? 2 : 0;
      }
    }
    return out;
  }

  function hitung(dayMask, stGrup, stJenis, stHari, hariTarget, hariKe) {
    if (!exportsWasm) return null; // belum siap / gagal: pemanggil fallback
    if (!inputValid(dayMask, stGrup, stJenis, stHari, hariTarget, hariKe)) {
      return null;
    }
    var nGrup = dayMask.length;
    if (nGrup === 0) return new Uint8Array(0);
    var nStatus = stGrup.length;
    var e = exportsWasm;
    var alokasi = []; // [ptr, len] untuk dibebaskan di finally
    function allocCopy(typed) {
      if (typed.byteLength === 0) return 0;
      var ptr = e.alloc(typed.byteLength);
      if (!ptr) throw new Error('alloc gagal');
      alokasi.push([ptr, typed.byteLength]);
      // View dibuat setelah alloc (memori bisa saja tumbuh saat alloc).
      new Uint8Array(e.memory.buffer, ptr, typed.byteLength).set(
        new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength)
      );
      return ptr;
    }
    try {
      var pMask = allocCopy(dayMask);
      var pGrup = allocCopy(stGrup);
      var pJenis = allocCopy(stJenis);
      var pHari = allocCopy(stHari);
      var pOut = e.alloc(nGrup);
      if (!pOut) throw new Error('alloc gagal');
      alokasi.push([pOut, nGrup]);
      e.hitung(
        pMask,
        nGrup,
        pGrup,
        pJenis,
        pHari,
        nStatus,
        hariTarget,
        hariKe,
        pOut
      );
      // Salin keluar sebelum memori dibebaskan.
      return new Uint8Array(
        new Uint8Array(e.memory.buffer, pOut, nGrup)
      );
    } catch (err) {
      return null;
    } finally {
      for (var k = alokasi.length - 1; k >= 0; k--) {
        try {
          e.dealloc(alokasi[k][0], alokasi[k][1]);
        } catch (err) {
          /* abaikan: jangan sampai menutupi hasil */
        }
      }
    }
  }

  root.HM_ENGINE = {
    siap: siap,
    hitung: hitung,
    hitungJS: hitungJS,
  };
})();
