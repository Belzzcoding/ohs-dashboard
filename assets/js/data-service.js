const DataService = (() => {
  // Terima koma desimal dan akhiran %. Isian kosong menghasilkan null.
  function toNumber(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const cleaned = String(value).trim().replace("%", "").replace(",", ".");
    if (cleaned === "") return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  const nonNegative = (v) => {
    const n = toNumber(v);
    return n !== null && n >= 0 ? n : null;
  };

  // Sediakan 12 bulan agar posisi data pada grafik tetap sesuai kalender.
  function normalizeMonthly(rawMonthly, def) {
    const byMonth = {};
    (Array.isArray(rawMonthly) ? rawMonthly : []).forEach((m) => {
      const month = toNumber(m && m.month);
      if (month >= 1 && month <= 12) byMonth[month] = m;
    });
    const months = Array.from({ length: 12 }, (_, i) => {
      const m = byMonth[i + 1] || {};
      const realisasi = nonNegative(m.realisasi);
      const target = nonNegative(m.target);
      const result = Scoring.evaluate(def, realisasi, target);
      return {
        month: i + 1,
        realisasi, // Simpan realisasi meski target belum diisi.
        target,
        realisasiYtd: nonNegative(m.realisasi_ytd),
        performance: result ? result.score : null,
        status: result ? (result.passed ? "met" : "notMet") : null,
        ytd: null,
      };
    });
    months.forEach((entry, i) => {
      const y = Scoring.evaluateYtd(def, months, i);
      if (y)
        entry.ytd = {
          realisasi: y.realisasi,
          target: y.target,
          performance: y.score,
          status: y.passed ? "met" : "notMet",
        };
    });
    return months;
  }

  function normalize(raw) {
    if (
      !raw ||
      typeof raw !== "object" ||
      !raw.years ||
      typeof raw.years !== "object"
    ) {
      throw new Error(
        "Format data tidak dikenali: properti 'years' tidak ada.",
      );
    }
    const years = {};
    Object.keys(raw.years).forEach((year) => {
      const list = (raw.years[year] && raw.years[year].indicators) || [];
      years[String(year)] = {
        indicators: list.map((ind) => {
          const id = String(ind.id || "")
            .trim()
            .toLowerCase();
          const def = ohsConfig.indicators.find((d) => d.id === id);
          return {
            id,
            target: Scoring.passScore(def),
            monthly: normalizeMonthly(ind.monthly, def),
          };
        }),
      };
    });
    const meta = raw.meta || {};
    return {
      meta: {
        isMockData: Boolean(meta.isMockData),
        lastUpdated: meta.lastUpdated || null,
        note: meta.note || "",
      },
      years,
    };
  }

  async function loadLocal() {
    const res = await fetch(dataSource.localUrl, { cache: "no-cache" });
    if (!res.ok)
      throw new Error(
        `Gagal memuat ${dataSource.localUrl} (HTTP ${res.status})`,
      );
    return normalize(await res.json());
  }

  function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = "";
    let inQuotes = false;
    const src = String(text).replace(/^﻿/, "");
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"' && src[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(cell);
        cell = "";
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && src[i + 1] === "\n") i++;
        row.push(cell);
        cell = "";
        rows.push(row);
        row = [];
      } else {
        cell += ch;
      }
    }
    if (cell !== "" || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
  }

  // Setiap baris CSV mewakili satu indikator dalam satu bulan.
  function fromRows(rows) {
    if (!rows.length) throw new Error("Sheet kosong.");
    const header = rows[0].map((h) => String(h).trim().toLowerCase());
    const col = (name) => header.indexOf(name);
    ["year", "month", "indicator", "realisasi"].forEach((name) => {
      if (col(name) === -1)
        throw new Error(`Kolom '${name}' tidak ditemukan di sheet.`);
    });

    const years = {};
    let lastUpdated = null;
    rows.slice(1).forEach((r) => {
      const get = (name) => (col(name) === -1 ? "" : r[col(name)]);
      const year = toNumber(get("year"));
      const month = toNumber(get("month"));
      const id = String(get("indicator")).trim().toLowerCase();
      if (!year || !(month >= 1 && month <= 12) || !id) return;

      const y = (years[year] = years[year] || { indicators: {} });
      const ind = (y.indicators[id] = y.indicators[id] || { id, monthly: [] });
      ind.monthly.push({
        month,
        realisasi: get("realisasi"),
        target: get("target"),
        realisasi_ytd: get("realisasi_ytd"),
      });

      const lu = String(get("last_updated")).trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(lu) && (!lastUpdated || lu > lastUpdated))
        lastUpdated = lu;
    });

    const out = { meta: { isMockData: false, lastUpdated }, years: {} };
    Object.keys(years).forEach((year) => {
      out.years[year] = { indicators: Object.values(years[year].indicators) };
    });
    return normalize(out);
  }

  async function loadSheets() {
    if (!ohsUtils.isSafeUrl(dataSource.sheetsCsvUrl)) {
      throw new Error(
        "dataSource.sheetsCsvUrl belum diisi dengan URL https:// yang valid.",
      );
    }
    const res = await fetch(dataSource.sheetsCsvUrl, { cache: "no-cache" });
    if (!res.ok)
      throw new Error(`Gagal memuat Google Sheets (HTTP ${res.status})`);
    return fromRows(parseCsv(await res.text()));
  }

  async function load() {
    return dataSource.type === "sheets" ? loadSheets() : loadLocal();
  }

  return { load, normalize, parseCsv, fromRows, toNumber };
})();
