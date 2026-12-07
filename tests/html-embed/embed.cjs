const assert = require('node:assert/strict');
const { loadTs } = require('../helpers/load-module.cjs');
const { parseHtmlEmbedBlock, htmlEmbedSourceEdit } = loadTs('src/features/html-embed/model.ts');

assert.deepEqual(parseHtmlEmbedBlock('https://example.com\n'), { url: 'https://example.com', width: null, height: null });
assert.deepEqual(parseHtmlEmbedBlock('https://example.com/path\nwidth: 600\nheight: 400'), { url: 'https://example.com/path', width: 600, height: 400 });
for (const url of ['', 'javascript:alert(1)', 'file:///tmp/x', 'https://', 'https:example.com']) {
  assert.equal(parseHtmlEmbedBlock(url), null);
}
assert.equal(parseHtmlEmbedBlock('https://example.com\nwidth: 0\nheight: 20000').width, null);

function apply(text, source, section, dimensions) {
  const edit = htmlEmbedSourceEdit(text, source, section, dimensions);
  return edit && text.slice(0, edit.from) + edit.replacement + text.slice(edit.to);
}
const original = 'before\n```html-embed\nhttps://example.com\ncustom: keep\n```\nafter';
const source = 'https://example.com\ncustom: keep\n';
assert.equal(apply(original, source, { lineStart: 1, lineEnd: 4 }, { width: 600, height: 400 }),
  'before\n```html-embed\nhttps://example.com\ncustom: keep\nwidth: 600\nheight: 400\n```\nafter');
const resized = '```html-embed\nhttps://example.com\nwidth: 500\nheight: 300\n```';
assert.equal(apply(resized, 'https://example.com\nwidth: 500\nheight: 300', { lineStart: 0, lineEnd: 3 }, { height: 700 }),
  '```html-embed\nhttps://example.com\nwidth: 500\nheight: 700\n```');
const duplicated = `${resized}\n\n${resized}`;
assert.equal(htmlEmbedSourceEdit(duplicated, 'https://example.com\nwidth: 500\nheight: 300', null, { width: 600 }), null);
const second = apply(duplicated, 'https://example.com\nwidth: 500\nheight: 300', { lineStart: 6, lineEnd: 10 }, { width: 600 });
assert.equal(second, `${resized}\n\n${resized.replace('width: 500', 'width: 600')}`);
assert.equal(htmlEmbedSourceEdit(original, 'https://different.example', { lineStart: 1, lineEnd: 4 }, { width: 600 }), null);
const quote = '> [!note]\r\n> ```html-embed\r\n> https://example.com\r\n> ```\r\n';
assert.equal(apply(quote, 'https://example.com\n', { lineStart: 1, lineEnd: 3 }, { width: 350 }),
  '> [!note]\r\n> ```html-embed\r\n> https://example.com\r\n> width: 350\r\n> ```\r\n');
const tabs = '````multitabs\ntab: One\n~~~html-embed\nhttps://example.com\n~~~\n````';
assert.equal(apply(tabs, 'https://example.com', null, { height: 420 }), tabs.replace('https://example.com\n~~~', 'https://example.com\nheight: 420\n~~~'));
console.log('HTML embed URL parsing and safe dimension edits passed.');
