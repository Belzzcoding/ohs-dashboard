const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const output = path.join(root, "ohs-public-build");
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
fs.copyFileSync(path.join(root, "index.html"), path.join(output, "index.html"));
for (const folder of ["assets/css", "assets/img", "assets/js"]) {
    fs.cpSync(path.join(root, folder), path.join(output, folder), {
        recursive: true,
        filter: (file) => file !== path.join(root, "assets/js/config.js"),
    });
}
