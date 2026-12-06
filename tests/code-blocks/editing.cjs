const assert = require("node:assert/strict");
const { Text } = require("@codemirror/state");
const { loadTs } = require("../helpers/load-module.cjs");
const fences = loadTs("src/features/code-blocks/fence-model.ts");
const indentation = loadTs("src/shared/markdown/indentation.ts", { obsidian: {} });
const { indentWidth } = loadTs("src/shared/markdown/indentation.ts", { obsidian: {} });
const { quoteDepth, quoteMarkerPrefix } = loadTs("src/shared/markdown/structure.ts");
const { parseBlockCaption } = loadTs("src/features/blocks/captions.ts");
const { isImageBlockLine } = loadTs("src/features/blocks/images.ts");
const { isTableRow } = loadTs("src/features/tables/model.ts");
const { findColorTagPairs } = loadTs("src/shared/markdown/inline-tags.ts");
const { createFenceEditingTools } = loadTs("src/features/code-blocks/fence-editing.ts");

const splitQuoteMarkers = (text, depth) => {
  let rest = text;
  let prefix = "";
  for (let index = 0; index < depth; index++) {
    const match = /^(\s*>[ \t]?)/.exec(rest);
    if (!match) break;
    prefix += match[0];
    rest = rest.slice(match[0].length);
  }
  return { prefix, rest };
};

const tools = createFenceEditingTools({
  cachedFences: fences.cachedFences,
  fenceAt: fences.fenceAt,
  RE_BLANK: /^\s*$/,
  RE_QUOTE: /^\s*>/,
  RE_LIST: /^\s*(?:[-*+]|\d+[.)])[ \t]+/,
  RE_QUOTE_PREFIX: /^(?:[ \t]*>)+[ \t]?/,
  RE_QUOTE_ONLY: /^(?:[ \t]*>)+[ \t]*$/,
  RE_HR: /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/,
  RE_HEADING: /^#{1,6}[ \t]+/,
  indentWidth,
  indentCharsForColumns: fences.indentCharsForColumns,
  indentPrefix: indentation.indentPrefix,
  DEFAULT_INDENT_UNIT: indentation.DEFAULT_INDENT_UNIT,
  quoteMarkerPrefix,
  quotePrefixParts: () => null,
  splitQuoteMarkers,
  quoteDepth,
  codeCaptionMeta: fences.codeCaptionMeta,
  parseBlockCaption,
  isImageBlockLine,
  isTableRow,
  fenceLineParts: fences.fenceLineParts,
  findColorTagPairs,
  isLivePreviewEditor: () => false,
  fenceBodyRange: fences.fenceBodyRange,
  toggleWrap() {},
  enclosingTagPairInDoc() { return null; },
  rangeTouchesPairs() { return false; },
  cachedColorTagPairs() { return []; },
  vaultIndentUnit: () => indentation.DEFAULT_INDENT_UNIT,
  createCodeBlockKeymap() {},
  RE_LIST_MARKER: /^\s*(?:[-*+]|\d+[.)])[ \t]+/,
  fenceRowTextStart() { return 0; },
});

const unclosed = Text.of(["```js"]);
const enter = tools.fenceEnterPlan(unclosed, unclosed.length);
assert.deepEqual(enter, { from: unclosed.length, to: unclosed.length, insert: "\n\n```", cursor: unclosed.length + 1 });

const closed = Text.of(["```txt", "body", "```"]);
const bodyLine = closed.line(2);
const bodyEnter = tools.fenceEnterPlan(closed, bodyLine.to);
assert.deepEqual(bodyEnter, { from: bodyLine.to, to: bodyLine.to, insert: "\n", cursor: bodyLine.to + 1 });

const exit = tools.fenceExitPlan(unclosed, unclosed.length);
assert.equal(exit.insert, "\n```\n");
assert.equal(exit.cursor, unclosed.length + exit.insert.length);

const captioned = Text.of(["```txt", "body", "```", '<small class="nf-caption" data-nf-kind="code">note</small>']);
const captionFence = fences.cachedFences(captioned)[0];
const captionExit = tools.fenceExitPlan(captioned, captioned.line(2).to, [captionFence]);
assert.equal(captionExit.from, captioned.line(4).to);
assert.equal(captionExit.insert, "\n");
assert.equal(captionExit.cursor, captioned.length + 1);

console.log("Code-fence Enter, exit, and caption-aware caret plans passed.");
