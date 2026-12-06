const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const esbuild = require("esbuild");
const { root } = require("../helpers/load-module.cjs");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "notion-operation-release-test-"));
try {
  const scripts = path.join(temp, "scripts");
  fs.mkdirSync(scripts);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  fs.copyFileSync(path.join(root, "manifest.json"), path.join(temp, "manifest.json"));
  fs.copyFileSync(path.join(root, "styles.css"), path.join(temp, "styles.css"));
  fs.copyFileSync(path.join(root, "scripts/package-release.cjs"), path.join(scripts, "package-release.cjs"));

  esbuild.buildSync({
    entryPoints: [path.join(root, "src/main.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "es2020",
    external: ["obsidian", "@codemirror/view", "@codemirror/state", "@codemirror/language"],
    outfile: path.join(temp, "main.js"),
  });

  const result = spawnSync(process.execPath, [path.join(scripts, "package-release.cjs")], {
    cwd: temp,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const output = path.join(temp, "dist", manifest.id);
  assert.deepEqual(fs.readdirSync(output).sort(), ["main.js", "manifest.json", "styles.css"]);
  assert(fs.statSync(path.join(output, "main.js")).size > 100_000);
  assert.equal(JSON.parse(fs.readFileSync(path.join(output, "manifest.json"), "utf8")).id, manifest.id);
  assert.equal(fs.readFileSync(path.join(output, "styles.css"), "utf8"), fs.readFileSync(path.join(root, "styles.css"), "utf8"));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

console.log("Release build bundles the plugin and packages the required files under the manifest id.");
