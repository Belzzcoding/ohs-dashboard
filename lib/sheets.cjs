const { createHmac } = require("node:crypto");

function configured(name) {
    const value = process.env[name];
    if (!value?.trim()) throw new Error(`Konfigurasi ${name} belum diisi.`);
    return value.trim();
}

async function sheetValues(source, fields = {}) {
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
    if (!/^[a-f0-9]{64}$/.test(secret))
        throw new Error("Rahasia Apps Script harus 64 karakter heksadesimal.");
    const timestamp = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({ source, ...fields });
    const signature = createHmac("sha256", secret)
        .update(timestamp + "." + payload)
        .digest("hex");
    const signal = AbortSignal.timeout(15_000);

    let response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timestamp, payload, signature }),
        redirect: "manual",
        signal,
    });
    // ContentService mengirim hasil melalui URL sementara milik Google.
    if ([301, 302, 303].includes(response.status)) {
        const location = response.headers.get("location");
        const resultUrl = new URL(location || url);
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
