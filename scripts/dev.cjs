const { spawnSync } = require("node:child_process");
const { readFile } = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const host = "127.0.0.1";
const port = Number(process.argv[2] ?? 3000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error("Gunakan nomor port antara 1 dan 65535.");
    process.exit(1);
}

try {
    process.loadEnvFile(path.join(root, ".env.local"));
} catch (error) {
    if (error.code !== "ENOENT") throw error;
}

const required = [
    "OHS_APPS_SCRIPT_URL",
    "OHS_APPS_SCRIPT_SECRET",
    "OHS_SESSION_SECRET",
];

const missing = required.filter((key) => !process.env[key]?.trim());
if (missing.length) {
    console.error("Isi pengaturan berikut di .env.local:", missing.join(", "));
    process.exit(1);
}

const config = require("../vercel.json");
const publicDir = path.resolve(root, config.outputDirectory);
const build = spawnSync(
    process.execPath,
    [path.join(__dirname, "build-public.cjs")],
    {
        cwd: root,
        stdio: "inherit",
    },
);

if (build.error) throw build.error;
if (build.status !== 0) process.exit(build.status ?? 1);

const handler = require("../api/ohs.js");
const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".png": "image/png",
};

function rewritePath(pathname) {
    const sections = pathname.split("/");
    for (const { source, destination } of config.rewrites) {
        const parts = source.split("/");
        if (parts.length !== sections.length) continue;
    
        const captures = new Map();
        const matches = parts.every((part, index) => {
            if (!part.startsWith(":")) return part === sections[index];
            if (!sections[index]) return false;
        captures.set(part, sections[index]);
        return true;
        });
        if (matches)
            return destination.replace(/:\w+/g, (part) => captures.get(part) ?? part);
    }
    return null;
}

async function serve(req, res) {
    const pathname = new URL(req.url, `http://${host}:${port}`).pathname;
    const destination = rewritePath(pathname);
    if (destination) req.url = destination;
    if (destination || pathname === "/api/ohs") return handler(req, res);

    if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { Allow: "GET, HEAD" }).end();
        return;
    }
    const requested =
        pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
    const file = path.resolve(publicDir, "." + requested);
    if (!file.startsWith(publicDir + path.sep)) {
        res.writeHead(404).end();
        return;
    }
    try {
        const content = await readFile(file);
        res.writeHead(200, {
        "Content-Type":
            contentTypes[path.extname(file)] || "application/octet-stream",
        "Cache-Control": "no-store",
        });
    res.end(req.method === "HEAD" ? undefined : content);
    } catch (error) {
        if (!["ENOENT", "EISDIR", "ENOTDIR"].includes(error.code)) throw error;
        res.writeHead(404).end();
    }
}

const server = http.createServer((req, res) => {
    serve(req, res).catch((error) => {
        console.error("[OHS lokal]", error.message);
        if (!res.headersSent) res.writeHead(500);
        res.end();
    });
});

server.on("error", (error) => {
    console.error(
        error.code === "EADDRINUSE"
        ? `Port ${port} sedang dipakai. Coba node scripts/dev.cjs ${port + 1}.`
        : error.message,
    );
    process.exitCode = 1;
});
server.listen(port, host, () =>
    console.log(`Dashboard OHS lokal: http://${host}:${port}/`),
);
