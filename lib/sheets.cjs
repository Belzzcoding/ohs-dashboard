const { createSign } = require("node:crypto");

const tokenEndpoint = "https://oauth2.googleapis.com/token";
const sheetsEndpoint = "https://sheets.googleapis.com/v4/spreadsheets";
let token;
let refreshToken;

function configured(name) {
    const value = process.env[name];
    if (!value?.trim()) throw new Error(`Konfigurasi ${name} belum diisi.`);
    return value.trim();
}

async function requestToken() {
    const iat = Math.floor(Date.now() / 1000);
    const encode = (value) =>
        Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = {
        iss: configured("GOOGLE_SERVICE_ACCOUNT_EMAIL"),
        scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
        aud: tokenEndpoint,
        iat,
        exp: iat + 3600,
    };
    const payload = encode({ alg: "RS256", typ: "JWT" }) + "." + encode(claims);
    const key = configured("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY").replace(
        /\\n/g,
        "\n",
    );
    const signature = createSign("RSA-SHA256")
        .update(payload)
        .sign(key, "base64url");
    const response = await fetch(tokenEndpoint, {
        method: "POST",
        body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: payload + "." + signature,
    }),
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok)
        throw new Error(
        `Autentikasi Google Sheets gagal (HTTP ${response.status}).`,
    );
    const data = await response.json();
    if (!data.access_token)
        throw new Error("Google tidak mengembalikan token Sheets.");
    return {
        value: data.access_token,
        expires: Date.now() + Number(data.expires_in || 3600) * 1000,
    };
}

async function accessToken() {
    if (token && token.expires > Date.now() + 60_000) return token.value;
    refreshToken ??= requestToken()
        .then((value) => {
        token = value;
    })
        .finally(() => {
        refreshToken = null;
        });
    await refreshToken;
    return token.value;
}

async function sheetValues(id, tab, cells) {
    const range = "'" + tab.replaceAll("'", "''") + "'!" + cells;
    const url = `${sheetsEndpoint}/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;
    const response = await fetch(url, {
        headers: { Authorization: `Bearer ${await accessToken()}` },
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok)
        throw new Error(`Google Sheets gagal dibaca (HTTP ${response.status}).`);
    const data = await response.json();
    return data.values || [];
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

module.exports = { configured, dataCsv, sheetValues };
        