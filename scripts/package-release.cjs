const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const output = path.join(root, "dist", manifest.id);

fs.mkdirSync(output, { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) {
  fs.copyFileSync(path.join(root, file), path.join(output, file));
}
console.log(`Release files written to ${path.relative(root, output)}`);
