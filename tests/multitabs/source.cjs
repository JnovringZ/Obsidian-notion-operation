const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const esbuild = require('esbuild');
function load(entry) {
  const result = esbuild.buildSync({ entryPoints: [path.join(__dirname, '../../src/features/multitabs', entry)], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const filename = path.join(__dirname, 'compiled-test.cjs');
  const loaded = new Module(filename, module); loaded.filename = filename; loaded.paths = module.paths;
  loaded._compile(result.outputFiles[0].text, filename); return loaded.exports;
}
const {sourceBlocks, captureBlock, rewriteTab, rewriteTabBody, applySourceEdit} = load('source.ts');
const {parseTabs, isMultitabsFence} = load('parser.ts');
const {safeFenceTemplate} = load('fence-template.ts');
assert.equal(isMultitabsFence('multitabs'), true);
assert.equal(isMultitabsFence('tabs' + 'down'), false);
assert.equal(sourceBlocks('```tabs' + 'down\ntab: A\nx\n```').length, 0);
const {serializeConfig, configEdit} = load('config.ts');
const block = '```multitabs\ntab: Tab1\nHello\ntab: Tab2\nWorld\n```';
function remove(text, index, locatorIndex = 0) {
  const target = sourceBlocks(text)[locatorIndex];
  assert(target, 'block must be discoverable');
  const snapshot = captureBlock(text, target.locator, target.source);
  return applySourceEdit(text, rewriteTab(text, snapshot, {type:'delete', index}));
}
assert(parseTabs('tab: Tab1\nHello\n', 'fenced').ok);
assert(parseTabs('tab: New tab\nx\ntab: New tab\ny\n', 'fenced').ok);
const rootRegion = sourceBlocks(block)[0];
assert.equal(safeFenceTemplate(block, rootRegion, '```\ncode\n```', false), '~~~\ncode\n~~~');
const childTemplate = safeFenceTemplate(block, rootRegion, '```multitabs\ntab: Tab1\n\ntab: Tab2\n\n```', true);
assert(childTemplate.startsWith('~~~~~~~~~~~~~~~~multitabs'));
const rootSnapshot = captureBlock(block, rootRegion.locator, rootRegion.source);
const nestedDocument = applySourceEdit(block, rewriteTabBody(block, rootSnapshot, 0, childTemplate.replace('‸', '')));
assert.equal(sourceBlocks(nestedDocument).length, 2);
const childRegion = sourceBlocks(nestedDocument)[1];
assert.equal(safeFenceTemplate(nestedDocument, childRegion, '```\ncode\n```', false), '~~~\ncode\n~~~');
const crlfBlock = block.replace(/\n/g, '\r\n');
assert.equal(safeFenceTemplate(crlfBlock, sourceBlocks(crlfBlock)[0], '```\nx\n```', false), '~~~\nx\n~~~');
const unsafeNested = '```multitabs\ntab: Outer\n~~~multitabs\ntab: Inner\ntext\n~~~\ntab: Other\ntext\n```';
assert.equal(safeFenceTemplate(unsafeNested, sourceBlocks(unsafeNested)[1], '```\nx\n```', false), null);
const one = remove(block, 1);
assert.equal(one, '```multitabs\ntab: Tab1\nHello\n```');
assert.equal(remove(one, 0), '');
assert.equal(remove('Before\n\n'+one+'\n\nAfter', 0), 'Before\n\n\nAfter');
assert.equal(serializeConfig({theme:'obsidian', layout:'multi'}), 'config: layout=multi, theme=obsidian');
assert.equal(parseTabs('config: theme=obsidian\ntab: One\nbody\n', 'fenced').options.theme, 'obsidian');
assert.equal(serializeConfig({}), '');
assert.equal(configEdit('tab: Tab1\nText\n', {theme:'obsidian'}).replacement, 'config: theme=obsidian\n');
const nested = '````multitabs\ntab: Parent\nBefore\n```multitabs\ntab: Child\nNested\n```\nAfter\ntab: Other\nSibling\n````';
assert.equal(sourceBlocks(nested).length, 2);
assert.equal(remove(nested, 0, 1), '````multitabs\ntab: Parent\nBefore\nAfter\ntab: Other\nSibling\n````');
const quoted = '> [!note] Heading\n>\n> ```multitabs\n> tab: Only\n> Text\n> ```\n>\n> Tail';
assert.equal(remove(quoted, 0), '> [!note] Heading\n>\n>\n> Tail');
const nestedQuoted = [
  '> [!note] Heading', '>', '> ````multitabs', '> tab: Parent', '> Before',
  '> ```multitabs', '> tab: Child', '> Nested', '> ```', '> After',
  '> tab: Other', '> Sibling', '> ````', '>', '> Tail',
].join('\r\n');
assert.equal(sourceBlocks(nestedQuoted).length, 2);
assert.equal(remove(nestedQuoted, 0, 1), nestedQuoted.replace('> ```multitabs\r\n> tab: Child\r\n> Nested\r\n> ```\r\n', ''));
const staleTarget = sourceBlocks(block)[0];
const stale = captureBlock(block, staleTarget.locator, staleTarget.source);
assert.throws(() => rewriteTab(block + '\nexternal', stale, {type: 'delete', index: 0}), /changed/i);
const withFrontmatter = '---\ntitle: Example\n---\n\n'+one+'\nEnd';
assert.equal(remove(withFrontmatter, 0), '---\ntitle: Example\n---\n\nEnd');
console.log('Multitabs source, deletion, nesting, duplicate names, and theme settings passed.');
