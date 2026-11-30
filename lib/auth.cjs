const {
    createHmac,
    randomBytes,
    scrypt,
    timingSafeEqual,
} = require("node:crypto");
const { promisify } = require("node:util");

const derive = promisify(scrypt);
const cookieName = "__Host-ohs_session";
const sessionSeconds = 8 * 60 * 60;
const usernamePattern = /^[a-z0-9._@-]{1,100}$/;
const hashPattern = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{64})$/;
const dummySalt = "00000000000000000000000000000000";

function passwordKey(password, salt) {
    return derive(password, Buffer.from(salt, "hex"), 32, {
        N: 32768,
        r: 8,
        p: 3,
        maxmem: 64 * 1024 * 1024,
    });
}

async function hashPassword(password) {
    const salt = randomBytes(16).toString("hex");
    const key = await passwordKey(password, salt);
    return ["scrypt", salt, key.toString("hex")].join("$");
}

async function verifyPassword(password, storedHash) {
    const parts = hashPattern.exec(storedHash || "");
    const calculated = await passwordKey(password, parts?.[1] || dummySalt);
    const expected = parts ? Buffer.from(parts[2], "hex") : Buffer.alloc(32);
    return timingSafeEqual(calculated, expected) && Boolean(parts);
}

function signature(value) {
    const secret = process.env.OHS_SESSION_SECRET;
    if (!secret || Buffer.byteLength(secret) < 32)
        throw new Error("Sesi dashboard belum dikonfigurasi.");
    return createHmac("sha256", secret).update(value).digest("base64url");
}

function sessionCookie(username) {
    const expires = Math.floor(Date.now() / 1000) + sessionSeconds;
    const payload = Buffer.from(JSON.stringify({ username, expires })).toString(
        "base64url",
    );
    return cookie(payload + "." + signature(payload), sessionSeconds);
}

function cookie(value = "", maxAge = 0) {
    return `${cookieName}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function sessionUser(req) {
    const raw = (req.headers.cookie || "")
        .split(/;\s*/)
        .find((part) => part.startsWith(cookieName + "="));
    const value = raw?.slice(cookieName.length + 1) || "";
    if (!/^[\w-]{1,256}\.[\w-]{43}$/.test(value)) return null;

    const [payload, supplied] = value.split(".");
    if (!timingSafeEqual(Buffer.from(supplied), Buffer.from(signature(payload))))
        return null;
    try {
        const { username, expires } = JSON.parse(Buffer.from(payload, "base64url"));
    return typeof username === "string" &&
        usernamePattern.test(username) &&
        Number.isInteger(expires) &&
        expires > Date.now() / 1000
        ? username
        : null;
    } catch {
        return null;
    }
}

function sameOrigin(req) {
    try {
        const origin = new URL(req.headers.origin);
        return (
        origin.host === req.headers.host &&
        (origin.protocol === "https:" ||
            (!process.env.VERCEL && origin.protocol === "http:"))
        );
    } catch {
        return false;
    }
}

module.exports = {
    cookie,
    hashPassword,
    sameOrigin,
    sessionCookie,
    sessionUser,
    usernamePattern,
    verifyPassword,
};
