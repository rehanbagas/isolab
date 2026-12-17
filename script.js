"use strict";

/* ====== Konfigurasi ====== */
const MAKS_SISI = 1200;   // sisi terpanjang gambar yang diproses (px)
const MAKS_ITERASI = 100; // batas pengaman agar tidak berputar selamanya

/* ====== Elemen DOM ====== */
const $ = (id) => document.getElementById(id);
const fileInput = $("fileInput");
const dropzone = $("dropzone");
const pesan = $("pesan");
const panelKontrol = $("panelKontrol");
const panelHasil = $("panelHasil");
const slider = $("slider");
const sliderNilai = $("sliderNilai");
const cekInvert = $("cekInvert");
const cvAsli = $("cvAsli");
const cvGray = $("cvGray");
const cvBiner = $("cvBiner");
const cvHisto = $("cvHisto");
const klasifikasiStatus = $("klasifikasiStatus");
const klasifikasiHasil = $("klasifikasiHasil");

/* ====== State ====== */
const state = {
  gray: null,
  w: 0,
  h: 0,
  hist: new Array(256).fill(0),
  iso: 0,          // threshold hasil Isodata
  mu1: 0,          // rata-rata kelas gelap pada threshold akhir
  mu2: 0,          // rata-rata kelas terang pada threshold akhir
  langkah: [],     // riwayat iterasi
  threshold: 0,    // threshold yang sedang dipakai (bisa diubah slider)
};
let modelKlasifikasi = null;
let prosesMuatModel = null;
let nomorKlasifikasi = 0;

/* ====== 1. INPUT GAMBAR ====== */
fileInput.addEventListener("change", (e) => {
  if (e.target.files[0]) muatFile(e.target.files[0]);
});

["dragenter", "dragover"].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("drag"); })
);
["dragleave", "drop"].forEach((ev) =>
  dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove("drag"); })
);
dropzone.addEventListener("drop", (e) => {
  const file = e.dataTransfer.files[0];
  if (file) muatFile(file);
});

function tampilkanPesan(teks, error = false) {
  pesan.textContent = teks;
  pesan.classList.toggle("error", error);
}

function muatFile(file) {
  if (!file.type.startsWith("image/")) {
    tampilkanPesan("File bukan gambar. Pilih file JPG, PNG, atau WEBP.", true);
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    prosesGambar(img);
    klasifikasikanBarang(img);
    tampilkanPesan(`Berhasil memuat: ${file.name}`);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    tampilkanPesan("Gambar tidak dapat dibaca. Coba file lain.", true);
  };
  img.src = url;
}

/* ====== 2. PEMROSESAN ====== */
function prosesGambar(img) {
  const skala = Math.min(1, MAKS_SISI / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * skala));
  const h = Math.max(1, Math.round(img.naturalHeight * skala));
  state.w = w;
  state.h = h;

  [cvAsli, cvGray, cvBiner].forEach((c) => { c.width = w; c.height = h; });
  const ctxAsli = cvAsli.getContext("2d", { willReadFrequently: true });
  ctxAsli.drawImage(img, 0, 0, w, h);
  const data = ctxAsli.getImageData(0, 0, w, h).data;

  // Langkah 1: grayscale + histogram
  const gray = new Uint8ClampedArray(w * h);
  const hist = new Array(256).fill(0);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const g = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    gray[p] = g;
    hist[g]++;
  }
  state.gray = gray;
  state.hist = hist;

  const ctxGray = cvGray.getContext("2d");
  const imgGray = ctxGray.createImageData(w, h);
  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    imgGray.data[i] = imgGray.data[i + 1] = imgGray.data[i + 2] = gray[p];
    imgGray.data[i + 3] = 255;
  }
  ctxGray.putImageData(imgGray, 0, 0);

  // Langkah 2: hitung threshold Isodata
  const hasil = hitungIsodata(hist, w * h);
  state.iso = hasil.threshold;
  state.mu1 = hasil.mu1;
  state.mu2 = hasil.mu2;
  state.langkah = hasil.langkah;
  state.threshold = hasil.threshold;

  // Atur UI
  slider.value = state.threshold;
  cekInvert.checked = false;
  $("statIso").textContent = state.iso;
  $("statIter").textContent = state.langkah.length;
  $("statUkuran").textContent = `${w}×${h}`;
  panelKontrol.hidden = false;
  panelHasil.hidden = false;

  isiTabelIterasi();
  perbarui();
}

/* ====== KLASIFIKASI BARANG ====== */
async function dapatkanModelKlasifikasi() {
  if (modelKlasifikasi) return modelKlasifikasi;
  if (!window.mobilenet) {
    throw new Error("Library klasifikasi tidak tersedia.");
  }
  if (!prosesMuatModel) {
    prosesMuatModel = window.mobilenet.load({ version: 2, alpha: 1.0 });
  }
  try {
    modelKlasifikasi = await prosesMuatModel;
    return modelKlasifikasi;
  } catch (error) {
    prosesMuatModel = null;
    throw error;
  }
}

function terjemahkanLabel(label) {
  const teks = label.toLowerCase();
  const kategori = [
    [/\b(granny smith|apple)\b/, "Apel"],
    [/\b(jacket|coat|cardigan|sweatshirt|kimono|cloak|poncho)\b/, "Jaket"],
    [/\b(shirt|t-shirt|tee shirt|jersey|sweater|pullover)\b/, "Baju"],
    [/\b(jean|jeans|trouser|pants|shorts)\b/, "Celana"],
    [/\b(sneaker|running shoe|loafer|sandal|shoe|boot)\b/, "Sepatu"],
    [/\b(backpack|knapsack|rucksack)\b/, "Tas ransel"],
    [/\b(handbag|purse|wallet)\b/, "Tas"],
    [/\b(bottle|water bottle)\b/, "Botol"],
    [/\b(cup|mug|goblet)\b/, "Cangkir"],
    [/\b(banana)\b/, "Pisang"],
    [/\b(orange)\b/, "Jeruk"],
    [/\b(strawberry)\b/, "Stroberi"],
    [/\b(car|sports car|limousine)\b/, "Mobil"],
    [/\b(bicycle|mountain bike)\b/, "Sepeda"],
    [/\b(cellular telephone|mobile phone|smartphone)\b/, "Ponsel"],
  ];
  const cocok = kategori.find(([pola]) => pola.test(teks));
  return cocok ? cocok[1] : label;
}

async function klasifikasikanBarang(img) {
  const permintaan = ++nomorKlasifikasi;
  klasifikasiHasil.hidden = true;
  klasifikasiStatus.textContent = "Memuat model klasifikasi dan menganalisis gambar...";

  try {
    const model = await dapatkanModelKlasifikasi();
    const prediksi = await model.classify(img, 3);
    if (permintaan !== nomorKlasifikasi) return;
    if (prediksi.length === 0) throw new Error("Model tidak menghasilkan prediksi.");

    $("labelBarang").textContent = terjemahkanLabel(prediksi[0].className);
    $("keyakinanBarang").textContent = `Keyakinan model: ${(prediksi[0].probability * 100).toFixed(1)}%`;
    const alternatif = $("alternatifBarang");
    alternatif.replaceChildren();
    prediksi.slice(1).forEach((item) => {
      const li = document.createElement("li");
      li.textContent = `${terjemahkanLabel(item.className)} (${(item.probability * 100).toFixed(1)}%)`;
      alternatif.appendChild(li);
    });
    klasifikasiHasil.hidden = false;
    klasifikasiStatus.textContent = "Gambar berhasil dianalisis.";
  } catch (error) {
    if (permintaan !== nomorKlasifikasi) return;
    console.error("Klasifikasi barang gagal:", error);
    klasifikasiStatus.textContent = "Klasifikasi gagal. Periksa koneksi internet, lalu unggah ulang gambar.";
  }
}

/**
 * Rata-rata keabuan piksel pada rentang tingkat keabuan [dari, sampai].
 * Dihitung dari histogram, jadi cepat (maksimal 256 langkah).
 */
function rataRata(hist, dari, sampai) {
  let jumlah = 0;
  let berat = 0;
  for (let i = dari; i <= sampai; i++) {
    jumlah += hist[i];
    berat += i * hist[i];
  }
  return jumlah === 0 ? null : berat / jumlah;
}

/**
 * Algoritma Isodata (Ridler-Calvard).
 * 1. Tebak T awal = rata-rata seluruh piksel.
 * 2. Bagi piksel: kelas gelap (<= T) dan kelas terang (> T).
 * 3. Hitung rata-rata kelas gelap (mu1) dan kelas terang (mu2).
 * 4. T baru = (mu1 + mu2) / 2.
 * 5. Ulangi langkah 2-4 sampai T tidak berubah.
 */
function hitungIsodata(hist, total) {
  // Langkah 1: T awal
  let T = Math.round(rataRata(hist, 0, 255));
  const langkah = [];
  let mu1 = 0;
  let mu2 = 0;

  for (let iter = 1; iter <= MAKS_ITERASI; iter++) {
    // Langkah 2-3
    const m1 = rataRata(hist, 0, T);
    const m2 = rataRata(hist, T + 1, 255);

    // Gambar hampir seragam: salah satu kelas kosong, iterasi tidak bisa lanjut
    if (m1 === null || m2 === null) break;

    mu1 = m1;
    mu2 = m2;

    // Langkah 4
    const Tbaru = Math.round((m1 + m2) / 2);
    langkah.push({ iter, Tlama: T, mu1: m1, mu2: m2, Tbaru });

    // Langkah 5: berhenti jika sudah konvergen
    if (Tbaru === T) break;
    T = Tbaru;
  }

  return { threshold: T, mu1, mu2, langkah };
}

/* ====== 3. HASIL ====== */
function isiTabelIterasi() {
  const tbody = $("tabelIter").querySelector("tbody");
  tbody.innerHTML = "";

  if (state.langkah.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.textContent = "Gambar terlalu seragam, iterasi tidak dapat dilakukan.";
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  state.langkah.forEach((s, idx) => {
    const tr = document.createElement("tr");
    if (idx === state.langkah.length - 1) tr.className = "akhir";
    [s.iter, s.Tlama, s.mu1.toFixed(2), s.mu2.toFixed(2), s.Tbaru].forEach((nilai) => {
      const td = document.createElement("td");
      td.textContent = nilai;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

function binarisasi() {
  const { gray, w, h, threshold } = state;
  const invert = cekInvert.checked;
  const ctx = cvBiner.getContext("2d");
  const out = ctx.createImageData(w, h);
  let putih = 0;

  for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
    let terang = gray[p] > threshold;
    if (invert) terang = !terang;
    const v = terang ? 255 : 0;
    if (terang) putih++;
    out.data[i] = out.data[i + 1] = out.data[i + 2] = v;
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  $("statPutih").textContent = ((putih / gray.length) * 100).toFixed(1) + "%";
}

function gambarHistogram() {
  const dpr = window.devicePixelRatio || 1;
  const lebar = cvHisto.clientWidth;
  const tinggi = cvHisto.clientHeight;
  if (!lebar || !tinggi) return;
  cvHisto.width = Math.round(lebar * dpr);
  cvHisto.height = Math.round(tinggi * dpr);

  const ctx = cvHisto.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, lebar, tinggi);

  const pad = { kiri: 8, kanan: 8, atas: 10, bawah: 22 };
  const area = { w: lebar - pad.kiri - pad.kanan, h: tinggi - pad.atas - pad.bawah };
  const maxHist = Math.max(...state.hist, 1);
  const lebarBar = area.w / 256;
  const x = (i) => pad.kiri + i * lebarBar;

  // Batang histogram
  ctx.fillStyle = "#c9aeb4";
  for (let i = 0; i < 256; i++) {
    const tb = (state.hist[i] / maxHist) * area.h;
    ctx.fillRect(x(i), pad.atas + area.h - tb, Math.max(lebarBar, 1), tb);
  }

  // Garis putus-putus: rata-rata kelas gelap (mu1) dan terang (mu2) hasil Isodata
  if (state.langkah.length > 0) {
    ctx.strokeStyle = "#b94d68";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    [state.mu1, state.mu2].forEach((mu) => {
      const xm = pad.kiri + (mu + 0.5) * lebarBar;
      ctx.beginPath();
      ctx.moveTo(xm, pad.atas);
      ctx.lineTo(xm, pad.atas + area.h);
      ctx.stroke();
    });
    ctx.setLineDash([]);
  }

  // Garis threshold
  const xt = x(state.threshold) + lebarBar / 2;
  ctx.strokeStyle = "#d3a15e";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(xt, pad.atas);
  ctx.lineTo(xt, pad.atas + area.h);
  ctx.stroke();

  // Label sumbu
  ctx.fillStyle = "#75666a";
  ctx.font = "12px system-ui, sans-serif";
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillText("0", pad.kiri, tinggi - 6);
  ctx.textAlign = "right";
  ctx.fillText("255", lebar - pad.kanan, tinggi - 6);
  ctx.textAlign = xt > lebar / 2 ? "right" : "left";
  ctx.fillStyle = "#792d45";
  ctx.fillText(`T = ${state.threshold}`, xt + (xt > lebar / 2 ? -6 : 6), pad.atas + 12);
}

function perbarui() {
  sliderNilai.textContent = state.threshold;
  binarisasi();
  gambarHistogram();
}

/* ====== Interaksi ====== */
slider.addEventListener("input", () => {
  state.threshold = parseInt(slider.value, 10);
  perbarui();
});

$("btnIso").addEventListener("click", () => {
  state.threshold = state.iso;
  slider.value = state.iso;
  perbarui();
});

cekInvert.addEventListener("change", perbarui);

$("btnUnduh").addEventListener("click", () => {
  cvBiner.toBlob((blob) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `hasil-isodata-T${state.threshold}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, "image/png");
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state.gray) gambarHistogram(); }, 120);
});