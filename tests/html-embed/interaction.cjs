const assert = require('node:assert/strict');
const { loadTs } = require('../helpers/load-module.cjs');
class Element {
  constructor(doc) { this.ownerDocument = doc; this.children = []; this.style = {}; this.handlers = {}; this.parentElement = null; this.clientWidth = 800; }
  appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  replaceChildren(...children) { for (const child of this.children) child.parentElement = null; this.children = []; this.append(...children); }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null; }
  setAttribute() {}
  addEventListener(name, callback) { (this.handlers[name] ??= []).push(callback); }
  dispatch(name, event) { for (const handler of this.handlers[name] ?? []) handler(event); }
  getBoundingClientRect() { return { width: this.style.width?.endsWith('%') ? 500 : parseInt(this.style.width) || 500, height: parseInt(this.style.height) || 300 }; }
  closest() { return null; }
  createEl(tag, options) { const el = this.ownerDocument.createElement(tag); el.textContent = options?.text; return this.appendChild(el); }
}
class Doc {
  constructor() { this.handlers = {}; }
  createElement() { return new Element(this); }
  addEventListener(name, handler) { (this.handlers[name] ??= new Set()).add(handler); }
  removeEventListener(name, handler) { this.handlers[name]?.delete(handler); }
  dispatch(name, event) { for (const handler of [...(this.handlers[name] ?? [])]) handler(event); }
}
class MarkdownRenderChild { constructor(el) { this.containerEl = el; } }
class TFile { constructor(path) { this.path = path; } }
class MarkdownView {}
class Notice { constructor(message) { notices.push(message); } }
const notices = [];
const { registerHtmlEmbeds } = loadTs('src/features/html-embed/index.ts', { obsidian: { MarkdownRenderChild, MarkdownView, TFile, Notice } });
const doc = new Doc();
const file = new TFile('note.md');
let text = '```html-embed\nhttps://example.com\n```';
const plugin = {
  settings: { htmlEmbed: true },
  addCommand(command) { this.command = command; },
  registerMarkdownCodeBlockProcessor(name, processor) { this.name = name; this.processor = processor; },
  app: { workspace: { getLeavesOfType: () => [] }, vault: {
    getAbstractFileByPath: () => file,
    cachedRead: async () => text,
    process: async (_, update) => { text = update(text); },
  } },
};
const feature = registerHtmlEmbeds(plugin);
assert.equal(plugin.name, 'html-embed');
assert.equal(plugin.command.id, 'insert-html-embed');
function render(source) {
  const root = new Element(doc);
  let child;
  plugin.processor(source, root, { sourcePath: file.path, getSectionInfo: () => ({text, lineStart: 0, lineEnd: 5}), addChild(value) { child = value; child.onload(); } });
  return { root, child, wrapper: root.children[0] };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
function start(handle, x = 0, y = 0) { handle.dispatch('pointerdown', {button: 0, pointerId: 1, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {}}); }
function event(x, y) { return {pointerId: 1, clientX: x, clientY: y}; }
(async () => {
  let rendered = render('https://example.com\n');
  let wrapper = rendered.wrapper;
  assert.equal(wrapper.style.height, '500px');
  const webview = wrapper.children.find(el => el.className === 'nf-html-embed-webview');
  const status = wrapper.children.find(el => el.className === 'nf-html-embed-status');
  assert.equal(status.textContent, 'Loading…');
  webview.dispatch('did-finish-load', {});
  assert.equal(status.hidden, true);
  webview.dispatch('did-start-loading', {});
  assert.equal(status.hidden, true, 'page interactions must not bring back the loading overlay');
  webview.dispatch('did-fail-load', {isMainFrame: false});
  assert.equal(status.hidden, true, 'subframe failures must not cover the page');
  webview.dispatch('did-fail-load', {isMainFrame: true, errorCode: -2});
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, 'Could not load page.');
  webview.dispatch('did-finish-load', {});
  assert.equal(status.hidden, true);
  let widthHandle = wrapper.children.find(el => el.className === 'nf-html-embed-resize nf-html-embed-resize-width');
  start(widthHandle);
  doc.dispatch('pointermove', event(120, 100));
  assert.equal(wrapper.style.width, '620px');
  assert.equal(wrapper.style.height, '500px');
  doc.dispatch('pointerup', event(120, 100));
  await tick();
  assert.match(text, /width: 620/);
  rendered.child.onunload();

  rendered = render('https://example.com\nwidth: 620\n');
  wrapper = rendered.wrapper;
  let heightHandle = wrapper.children.find(el => el.className === 'nf-html-embed-resize nf-html-embed-resize-height');
  start(heightHandle);
  doc.dispatch('pointermove', event(100, 80));
  doc.dispatch('pointerup', event(100, 80));
  await tick();
  assert.match(text, /width: 620\nheight: 580/);
  rendered.child.onunload();

  rendered = render('https://example.com\nwidth: 620\nheight: 580\n');
  wrapper = rendered.wrapper;
  const corner = wrapper.children.find(el => el.className === 'nf-html-embed-resize nf-html-embed-resize-both');
  start(corner);
  doc.dispatch('pointermove', event(300, 100));
  assert.equal(wrapper.style.width, '800px');
  assert.equal(wrapper.style.height, '680px');
  doc.dispatch('keydown', {key: 'Escape', preventDefault() {}, stopPropagation() {}});
  assert.equal(wrapper.style.width, '620px');
  assert.equal(wrapper.style.height, '580px');
  assert.doesNotMatch(text, /width: 800/);

  start(corner);
  doc.dispatch('pointermove', event(20, 20));
  await tick();
  text += '\nchanged';
  doc.dispatch('pointerup', event(20, 20));
  await tick();
  assert.match(notices.pop(), /changed while resizing/);
  assert.doesNotMatch(text, /width: 640/);
  rendered.child.onunload();
  assert.equal([...doc.handlers.pointermove].length, 0);
  rendered = render('https://example.com\n');
  const activeWebview = rendered.wrapper.children.find(el => el.className === 'nf-html-embed-webview');
  plugin.settings.htmlEmbed = false;
  feature.refresh();
  assert.equal(activeWebview.parentElement, null);
  assert.equal(rendered.root.children[0].textContent, 'HTML Embed is disabled in Notion Operation settings.');
  assert.equal(plugin.command.editorCheckCallback(true, {}), false);
  plugin.settings.htmlEmbed = true;
  feature.refresh();
  assert.equal(rendered.root.children[0].style.height, '500px');
  assert.equal(plugin.command.editorCheckCallback(true, {}), true);
  rendered.child.onunload();
  rendered = render('https://example.com\nheight: 400\n');
  assert.equal(rendered.wrapper.style.height, '400px');
  rendered.child.onunload();
  console.log('HTML embed drag, cancellation, save, and concurrent edit protection passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
