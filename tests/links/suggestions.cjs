const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");

function fuzzy(query) {
  const needle = query.toLowerCase();
  return (candidate) => {
    const value = candidate.toLowerCase();
    const index = value.indexOf(needle);
    return index < 0 ? null : { score: 100 - index - Math.max(0, value.length - needle.length) };
  };
}

const { rankLinkTargets } = loadTs("src/features/links/ui/popover.ts", {
  obsidian: { AbstractInputSuggest: class {}, prepareFuzzySearch: fuzzy },
});
const files = [
  { path: "archive/Plan.md", basename: "Plan", extension: "md" },
  { path: "Plan.md", basename: "Plan", extension: "md" },
  { path: "Plan.png", basename: "Plan", extension: "png" },
  { path: "work/Planner.md", basename: "Planner", extension: "md" },
];

assert.deepEqual(rankLinkTargets("Plan", files, ["archive/Plan.md"], fuzzy).map((file) => file.path), [
  "archive/Plan.md",
  "Plan.md",
  "Plan.png",
  "work/Planner.md",
]);
assert.deepEqual(rankLinkTargets("https://site.test", files, [], fuzzy), []);
assert.deepEqual(rankLinkTargets("Plan#Heading", files, [], fuzzy), []);
assert.equal(rankLinkTargets("planner", files, [], fuzzy)[0].path, "work/Planner.md");

console.log("Link destination suggestion filtering and ranking passed.");
