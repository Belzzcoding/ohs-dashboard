const { createHmac } = require("node:crypto");

const reportCache = new Map();
const pendingReads = new Map();
const REPORT_CACHE_MS = 45_000;
const MAX_CACHED_REPORTS = 32;

function configured(name) {
    const value = process.env[name];
    if (!value?.trim()) throw new Error(`Konfigurasi ${name} belum diisi.`);
    return value.trim();
}

function sheetValues(source, fields = {}) {
    if (source === "account") return requestSheetValues(source, fields);

    const key = JSON.stringify([source, fields.period ?? null]);
    const cached = reportCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
        return Promise.resolve(cached.values);
    }
    if (pendingReads.has(key)) return pendingReads.get(key);

    const request = requestSheetValues(source, fields)
        .then((values) => {
        if (values !== null) {
            reportCache.delete(key);
        if (reportCache.size >= MAX_CACHED_REPORTS) {
            reportCache.delete(reportCache.keys().next().value);
        }
        reportCache.set(key, {
            values,
            expiresAt: Date.now() + REPORT_CACHE_MS,
        });
        }
        return values;
    })
    .finally(() => pendingReads.delete(key));

    pendingReads.set(key, request);
    return request;
}

async function requestSheetValues(source, fields) {
    const url = new URL(configured("OHS_APPS_SCRIPT_URL"));
    if (
        url.protocol !== "https:" ||
        url.hostname !== "script.google.com" ||
        url.port ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !/^\/(?:macros\/s|a\/macros\/[^/]+\/s)\/[\w-]+\/exec$/.test(url.pathname)
    ) {
        throw new Error("Gunakan URL deployment Apps Script yang diakhiri /exec.");
    }

    const secret = configured("OHS_APPS_SCRIPT_SECRET");
    if (!/^[a-f0-9]{64}$/.test(secret)) {
        throw new Error("Rahasia Apps Script harus 64 karakter heksadesimal.");
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({ source, ...fields });
    const signature = createHmac("sha256", secret)
        .update(timestamp + "." + payload)
        .digest("hex");

    const timeoutMs = process.env.VERCEL ? 15_000 : 30_000;
    const signal = AbortSignal.timeout(timeoutMs);
    let phase = "menjalankan script";

    try {
        let response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ timestamp, payload, signature }),
            redirect: "manual",
            signal,
        });

        // ContentService mengirim hasil lewat URL sementara milik Google.
        if ([301, 302, 303].includes(response.status)) {
            const resultUrl = new URL(response.headers.get("location") || url);
            if (
                resultUrl.protocol !== "https:" ||
                resultUrl.hostname !== "script.googleusercontent.com" ||
                resultUrl.port ||
                resultUrl.username ||
                resultUrl.password
            ) {
                throw new Error(
                    "Apps Script tidak bisa diakses oleh server. Periksa izin deployment.",
                );
            }
            phase = "mengambil hasil";
            response = await fetch(resultUrl, { redirect: "error", signal });
        }   

        if (
            !response.ok ||
            !response.headers.get("content-type")?.includes("application/json")
        ) {
            throw new Error(
                `Apps Script belum mengembalikan data JSON (HTTP ${response.status}).`,
            );
        }

        phase = "membaca hasil";
        const result = await response.json();
        if (
            result?.ok !== true ||
            (result.values !== null && !Array.isArray(result.values))
        ) {
            throw new Error(
                result?.code === "forbidden"
                ? "Tanda tangan permintaan Apps Script ditolak. Periksa rahasia bersama."
                : "Apps Script gagal membaca tab yang diminta. Periksa log eksekusi.",
            );
        }
        return result.values;
    } catch (error) {
        if (!signal.aborted) throw error;
        const target = fields.period ? `${source} ${fields.period}` : source;
        throw new Error(
            `Apps Script melebihi ${timeoutMs / 1000} detik saat ${phase} (${target}).`,
            { cause: error },
        );
    }
}

function dataCsv(rows) {
    return rows
        .map((row) =>
        row
        .map((value) => {
            const cell = String(value ?? "");
            return /[",\r\n]/.test(cell)
            ? '"' + cell.replaceAll('"', '""') + '"'
            : cell;
        })
        .join(","),
        )
    .join("\n");
}

module.exports = { dataCsv, sheetValues };
