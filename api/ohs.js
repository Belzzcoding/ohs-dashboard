const { readFile } = require("node:fs/promises");
const path = require("node:path");
const auth = require("../lib/auth.cjs");
const { dataCsv, sheetValues } = require("../lib/sheets.cjs");

const pages = {
    dashboard: ["dashboard.html", "text/html"],
    sot: ["laporan_sot.html", "text/html"],
    documents: ["dokumen.html", "text/html"],
    employees: ["karyawan.html", "text/html"],
    config: ["assets/js/config.js", "text/javascript"],
};
const samples = new Set([
    "dashboard-data.json",
    "employees.json",
    "info.json",
    "sot.json",
]);
const periodPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
const sotMetrics = [
    "aktual_observer",
    "target_observer",
    "observasi_aman",
    "observasi_tidak_aman",
    "tindak_lanjut_selesai",
    "tindak_lanjut_proses",
];
const attempts = new Map();

function send(res, status, body = "", contentType = "text/plain") {
    res.statusCode = status;
    res.setHeader("Content-Type", contentType + "; charset=utf-8");
    res.end(body);
}

function redirect(res, url) {
    res.statusCode = 303;
    res.setHeader("Location", url);
    res.end();
}

function rateLimited(req) {
    const now = Date.now();
    for (const [ip, attempt] of attempts) {
        if (attempt.expires <= now) attempts.delete(ip);
    }
    const ip = process.env.VERCEL
        ? req.headers["x-vercel-forwarded-for"]
        : req.socket?.remoteAddress;
    const key = typeof ip === "string" ? ip.split(",")[0].trim() : "unknown";
    const current = attempts.get(key);
    if (current) return ++current.count > 8;
    if (attempts.size >= 2048) return true;
        attempts.set(key, { count: 1, expires: now + 10 * 60 * 1000 });
    return false;
}

async function formFields(req) {
    if (
        typeof req.body === "object" &&
        req.body !== null &&
        !Buffer.isBuffer(req.body)
    ) {
        return req.body;
    }
    let raw = req.body?.toString() || "";
    if (req.body == null) {
        for await (const chunk of req) {
        raw += chunk;
        if (Buffer.byteLength(raw) > 4096) return {};
        }
    }
    return Buffer.byteLength(raw) <= 4096
        ? Object.fromEntries(new URLSearchParams(raw))
        : {};
}

async function login(req, res) {
    if (rateLimited(req)) return redirect(res, "/?login=slow");
    const form = await formFields(req);
    const username =
        typeof form.username === "string" ? form.username.trim().toLowerCase() : "";
    const password = form.password;
    if (
        !auth.usernamePattern.test(username) ||
        typeof password !== "string" ||
        !password ||
        Buffer.byteLength(password) > 1024
    )
    return redirect(res, "/?login=invalid");

    const [account] = await sheetValues("account", { username });
    const active =
        Boolean(account) &&
        ["true", "aktif", "1"].includes(String(account?.[2]).trim().toLowerCase());
        if (!(await auth.verifyPassword(password, active ? account[1] : null))) {
            return redirect(res, "/?login=invalid");
        }
        res.setHeader("Set-Cookie", auth.sessionCookie(username));
        return redirect(res, "/dashboard.html");
}

function columns(rows, wanted) {
    const [header, ...values] = rows;
    if (!header) return [];
        const fields = header.map((cell) => String(cell).trim().toLowerCase());
        const names = wanted.filter((name) => fields.includes(name));
        return [
            names,
            ...values.map((row) => names.map((name) => row[fields.indexOf(name)])),
        ];
    }

async function getData(source, period, res) {
    if (source === "sot") {
        if (period !== null) {
            if (!periodPattern.test(period))
            return send(res, 404, "Periode tidak ditemukan.");
            
            const rows = await sheetValues("sotMonth", { period });
            if (rows === null) return send(res, 404, "Periode tidak ditemukan.");
            
            const values = columns(rows, [
                "jenis_rekap",
                "unit",
                ...sotMetrics,
                "lokasi",
                "nomor_dokumen",
            ]);
            return send(res, 200, dataCsv(values), "text/csv");
        }

    const [header, ...periods] = columns(await sheetValues("sotIndex"), [
        "periode",
        ...sotMetrics,
        "last_updated",
    ]);
    if (header?.[0] !== "periode")
        throw new Error("Kolom periode tidak ditemukan di Indeks SOT.");
        const index = [
            [...header, "url_csv"],
            ...periods.map((row) => [
            ...row,
            "/api/ohs?action=data&source=sot&period=" + encodeURIComponent(row[0]),
            ]),
        ];
    return send(res, 200, dataCsv(index), "text/csv");
    }

  const sources = {
    dashboard: [
      "year",
      "month",
      "indicator",
      "realisasi",
      "target",
      "realisasi_ytd",
      "last_updated",
    ],
    info: ["type", "date", "title", "detail", "expires"],
    employees: ["year", "month", "unit", "tetap", "kontrak"],
  };
  if (!Object.hasOwn(sources, source) || period !== null)
    return send(res, 404, "Sumber tidak ditemukan.");
  const rows = await sheetValues(source);
  return send(res, 200, dataCsv(columns(rows, sources[source])), "text/csv");
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const query = new URL(req.url, "http://localhost").searchParams;
  const param = (name) => {
    const value = req.query?.[name] ?? query.get(name);
    return typeof value === "string" ? value : null;
  };
  const action = param("action");

  try {
    if (action === "login" || action === "logout") {
      if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return send(res, 405, "Gunakan POST.");
      }
      if (!auth.sameOrigin(req))
        return send(res, 403, "Permintaan tidak diizinkan.");
      if (action === "login") return await login(req, res);
      res.setHeader("Set-Cookie", auth.cookie());
      return redirect(res, "/");
    }

    if (!["page", "sample", "data"].includes(action))
      return send(res, 404, "Halaman tidak ditemukan.");
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      return send(res, 405, "Gunakan GET atau HEAD.");
    }
    const view = param("view");
    const page =
      action === "page" && Object.hasOwn(pages, view) ? pages[view] : null;
    if (!auth.sessionUser(req)) {
      return page?.[1] === "text/html"
        ? redirect(res, "/")
        : send(res, 401, "Silakan login.");
    }

    if (page) {
      const [file, type] = page;
      return send(
        res,
        200,
        await readFile(path.resolve(__dirname, "..", file)),
        type,
      );
    }
    const name = param("file");
    if (action === "sample" && samples.has(name)) {
      return send(
        res,
        200,
        await readFile(path.resolve(__dirname, "../assets/data", name)),
        "application/json",
      );
    }
    if (action === "data")
      return await getData(param("source"), param("period"), res);
    return send(res, 404, "Halaman tidak ditemukan.");
  } catch (error) {
    console.error("[OHS]", error.message);
    if (action === "login") return redirect(res, "/?login=unavailable");
    return send(res, 503, "Layanan dashboard belum tersedia.");
  }
};
