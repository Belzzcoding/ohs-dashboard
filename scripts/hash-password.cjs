const { createInterface } = require("node:readline");
const { Writable } = require("node:stream");
const { hashPassword } = require("../lib/auth.cjs");

const output = new Writable({
    write(_chunk, _encoding, callback) {
        callback();
    },
});
const terminal = Boolean(process.stdin.isTTY);
const input = createInterface({ input: process.stdin, output, terminal });
if (terminal)
    process.stderr.write("Masukkan password baru (input disembunyikan): ");

input.once("line", async (password) => {
    input.close();
    if (terminal) process.stderr.write("\n");
    if (password.length < 8 || Buffer.byteLength(password) > 1024) {
        process.stderr.write(
        "Gunakan minimum 8 karakter dan maksimum 1.024 byte.\n",
    );
        process.exitCode = 1;
        return;
    }
    try {
        console.log(await hashPassword(password));
    } catch {
        process.stderr.write("Hash password gagal dibuat.\n");
        process.exitCode = 1;
    }
});
