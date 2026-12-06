const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");
const styles = loadTs("src/features/styles/page-style.ts", { obsidian: {} });

assert.deepEqual(styles.cssClassList("custom, nf-serif nf-small"), ["custom", "nf-serif", "nf-small"]);
assert.deepEqual(styles.cssClassList(["nf-mono", 4, "custom"]), ["nf-mono", "custom"]);
assert.deepEqual(styles.pageStyleOf(["nf-mono", "nf-serif", "nf-wide"]), {
  font: "mono",
  small: false,
  wide: true,
});
assert.deepEqual(styles.nextCssClasses(["custom", "nf-serif", "nf-small", "custom"], { font: "mono" }), [
  "custom",
  "nf-small",
  "nf-mono",
]);
assert.deepEqual(styles.nextCssClasses("custom nf-wide", { toggle: "wide" }), ["custom"]);
assert.deepEqual(styles.nextCssClasses(null, { small: true }), ["nf-small"]);

async function verifyFrontmatterWrites() {
  const file = {};
  const frontmatter = { cssclasses: ["custom", "nf-serif"] };
  let writes = 0;
  const app = {
    metadataCache: { getFileCache: () => ({ frontmatter }) },
    fileManager: {
      async processFrontMatter(_file, edit) {
        writes++;
        edit(frontmatter);
      },
    },
  };
  await styles.applyPageStyle(app, file, { font: "mono" });
  assert.deepEqual(frontmatter.cssclasses, ["custom", "nf-mono"]);
  await styles.applyPageStyle(app, file, { font: "mono" });
  assert.equal(writes, 1);

  frontmatter.cssclasses = ["nf-wide"];
  await styles.applyPageStyle(app, file, { wide: false });
  assert.equal(Object.hasOwn(frontmatter, "cssclasses"), false);
  assert.equal(writes, 2);
}

verifyFrontmatterWrites().then(() => {
  console.log("Per-page style classes and frontmatter persistence passed.");
});
