const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const esbuild = require('esbuild');
const result = esbuild.buildSync({ entryPoints: [path.join(__dirname, '../../src/main.ts')], bundle:true, write:false, platform:'node', format:'cjs', external:['obsidian', '@codemirror/view', '@codemirror/state', '@codemirror/language'] });
const originalLoad = Module._load;
const obsidian = new Proxy({}, {get: () => class {}});
Module._load = function(request, ...args) { return request === 'obsidian' ? obsidian : originalLoad.call(this, request, ...args); };
const filename = path.join(__dirname, '../test-bundle.cjs');
const loaded = new Module(filename, module); loaded.filename = filename; loaded.paths = module.paths;
loaded._compile(result.outputFiles[0].text, filename);
Module._load = originalLoad;
const {SLASH_COMMANDS, SlashSuggest} = loaded.exports;
const command = SLASH_COMMANDS.find(item => item.id === 'tabs');
assert(command);
const htmlEmbedCommand = SLASH_COMMANDS.find(item => item.id === 'html-embed');
assert(htmlEmbedCommand);
const { slashMatchTier, searchSlashCommands } = loadSlashSearch();
assert(slashMatchTier(htmlEmbedCommand, 'html-embed') > 0);
assert(slashMatchTier(htmlEmbedCommand, '网页') > 0);
assert.equal(htmlEmbedCommand.insert, '```html-embed\nhttps://‸\n```');
assert.equal(htmlEmbedCommand.name, 'HTML Embed');
assert(searchSlashCommands([htmlEmbedCommand], 'html', {columnLayout: true, toggleBlocks: true, htmlEmbed: true}).length);
assert.equal(searchSlashCommands([htmlEmbedCommand], 'html', {columnLayout: true, toggleBlocks: true, htmlEmbed: false}).length, 0);
assert.equal(searchSlashCommands([htmlEmbedCommand], '', {columnLayout: true, toggleBlocks: true, htmlEmbed: false}).length, 0);
function loadSlashSearch() { return require('../helpers/load-module.cjs').loadTs('src/features/slash-commands/search.ts'); }
function insert(line) {
  let source = line;
  let cursor;
  const editor = {
    getLine(n) { return source.split('\n')[n]; },
    lineCount() { return source.split('\n').length; },
    replaceRange(text, from, to) {
      const lines = source.split('\n');
      const offset = (pos) => lines.slice(0, pos.line).reduce((n, part) => n + part.length + 1, 0) + pos.ch;
      source = source.slice(0, offset(from)) + text + source.slice(offset(to));
    },
    setCursor(pos) { cursor = pos; },
  };
  SlashSuggest.insertSnippetInto(editor, {line:0, ch:line.indexOf('/tabs')}, {line:0, ch:line.indexOf('/tabs') + 5}, command);
  return {source, cursor};
}
const root = insert('/tabs');
assert.equal(root.source, '```multitabs\ntab: Tab1\n\ntab: Tab2\n\n```');
assert.deepEqual(root.cursor, {line:2, ch:0});
const quoted = insert('> /tabs');
assert.equal(quoted.source, '> ```multitabs\n> tab: Tab1\n> \n> tab: Tab2\n> \n> ```');
assert.deepEqual(quoted.cursor, {line:2, ch:2});
console.log('/tabs inserts the default fenced container at the root and inside a quote.');

const {columnSlashCompletion, DEFAULT_SETTINGS, addTurnIntoSection} = loaded.exports;
const {EditorState} = require('@codemirror/state');
const state = EditorState.create({doc:'/h1'});
const completion = columnSlashCompletion({settings:DEFAULT_SETTINGS}, {state, pos:3}, () => ({}));
assert(completion && completion.options.some(option => option.label === 'Heading 1'));
const htmlState = EditorState.create({doc:'/html'});
const htmlMenu = columnSlashCompletion({settings:DEFAULT_SETTINGS}, {state:htmlState, pos:5}, () => ({}));
assert(htmlMenu && htmlMenu.options.some(option => option.label === 'HTML Embed'));
const disabledHtmlMenu = columnSlashCompletion({settings:{...DEFAULT_SETTINGS, htmlEmbed:false}}, {state:htmlState, pos:5}, () => ({}));
assert(!disabledHtmlMenu || !disabledHtmlMenu.options.some(option => option.label === 'HTML Embed'));
const redState = EditorState.create({doc:'/red'});
const tabColorMenu = columnSlashCompletion({settings:DEFAULT_SETTINGS}, {state:redState, pos:4}, () => ({}), undefined, true);
assert(tabColorMenu && tabColorMenu.options.some(option => option.label.includes('Red')));
const columnColorMenu = columnSlashCompletion({settings:DEFAULT_SETTINGS}, {state:redState, pos:4}, () => ({}));
assert(!columnColorMenu || !columnColorMenu.options.some(option => option.label.includes('Text color')));
const fencedState = EditorState.create({doc:'~~~js\n/x\n~~~'});
assert.equal(columnSlashCompletion({settings:DEFAULT_SETTINGS}, {state:fencedState, pos:8}, () => ({}), undefined, true), null);
let capturedTemplate = null;
const codeState = EditorState.create({doc:'/code'});
const codeMenu = columnSlashCompletion({settings:DEFAULT_SETTINGS}, {state:codeState, pos:5}, () => ({
  getLine: () => '/code', lineCount: () => 1,
  replaceRange(text) { capturedTemplate = text; }, setCursor() {},
}), (template) => template.replaceAll('```', '~~~'));
codeMenu.options.find(option => option.label === 'Code block').apply({state:codeState}, null, 0, 5);
assert(capturedTemplate.startsWith('~~~') && capturedTemplate.endsWith('~~~'));

class TestMenu {
  constructor() { this.items = []; this.dom = {classList:{values:new Set(), add(...names){names.forEach(name => this.values.add(name));}}}; }
  setUseNativeMenu(value) { this.native = value; return this; }
  addItem(callback) {
    const item = {setTitle(value){this.title=value;return this;}, setIcon(){return this;}, setChecked(){return this;}, onClick(){return this;}, setIsLabel(){return this;}, setSubmenu(){this.submenu=new TestMenu();return this.submenu;}};
    callback(item); this.items.push(item); return this;
  }
  addSeparator() { return this; }
}
const parent = new TestMenu();
addTurnIntoSection(parent, {}, null, {current:'text',turnable:true,wraps:['code'],onTurn(){},onWrap(){}});
const submenu = parent.items[0].submenu;
assert.equal(submenu.native, false);
assert(submenu.dom.classList.values.has('nf-handle-submenu'));
assert(submenu.items.every(item => typeof item.title === 'string'));
console.log('Inline slash completion and compact, non-native Turn into submenu passed.');

assert.equal(SLASH_COMMANDS.some(item => item.id === 'toggle-callout'), false);
assert.equal(SLASH_COMMANDS.find(item => item.id === 'cols2').name, '2 columns');
assert.equal(SLASH_COMMANDS.find(item => item.id === 'cols3').name, '3 columns');
assert.equal(SLASH_COMMANDS.find(item => item.id === 'math').name, 'Equation block');
