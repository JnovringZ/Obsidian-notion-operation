const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');
const {EditorState, Text} = require('@codemirror/state');
const project = path.join(__dirname, '../..');
const source = fs.readFileSync(path.join(project, 'src/app/plugin.ts'), 'utf8') + '\nexport { openBlockMenu };\n';
const bundle = esbuild.buildSync({stdin:{contents:source,resolveDir:path.join(project,'src/app'),sourcefile:'app/plugin.ts',loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian','@codemirror/view','@codemirror/state','@codemirror/language']});
const menus = [];
class FakeItem {
  constructor() { this.title = ''; this.dom={style:{},classList:{values:new Set(),add(...names){names.forEach(name=>this.values.add(name));}}}; this.iconEl={style:{},classList:{values:new Set(),add(...names){names.forEach(name=>this.values.add(name));}}}; }
  setTitle(value) { this.title=value; return this; }
  setIcon(value) { this.icon=value; return this; }
  setChecked(value) { this.checked=value; return this; }
  setDisabled(value) { this.disabled=value; return this; }
  setWarning() { return this; }
  setIsLabel() { this.label=true; return this; }
  setSection(value) { this.section=value; return this; }
  onClick(callback) { this.click=callback; return this; }
  setSubmenu() { this.submenu=new FakeMenu(); return this.submenu; }
}
class FakeMenu {
  constructor() { this.items=[]; this.dom={classList:{values:new Set(),add(...names){names.forEach(name=>this.values.add(name));}}}; menus.push(this); }
  setUseNativeMenu(value) { this.native=value; return this; }
  setNoIcon() { this.noIcon=true; return this; }
  setParentElement() { return this; }
  onHide(callback) { this.hideCallback=callback; return this; }
  addItem(callback) { const item = new FakeItem(); callback(item); this.items.push(item); return this; }
  addSeparator() { return this; }
  showAtPosition() { return this; }
  showAtMouseEvent() { return this; }
}
function fakeElement() {
  return {className:'',textContent:'',classList:{add(){},remove(){}},style:{setProperty(){}},append(){},appendChild(){},createSpan(){return fakeElement();},remove(){},querySelector(){return null;}};
}
const ownerDoc = {
  body:{createDiv:fakeElement,classList:{add(){},remove(){}}},
  defaultView:{Event, getComputedStyle(){return {paddingLeft:'0',paddingRight:'0'};}},
  createElement:fakeElement, createDocumentFragment:fakeElement,
  createTextNode(text){return {textContent:text};}, querySelector(){return null;},dispatchEvent(){},
};
const oldLoad = Module._load;
const obsidian = new Proxy({Menu:FakeMenu}, {get:(target,key) => key in target ? target[key] : class {}});
Module._load = function(request,...args) { return request==='obsidian' ? obsidian : oldLoad.call(this,request,...args); };
const filename = path.join(project,'block-menu-test-bundle.cjs');
const loaded = new Module(filename,module); loaded.filename=filename; loaded.paths=module.paths;
loaded._compile(bundle.outputFiles[0].text,filename);
Module._load = oldLoad;
const {imageSizePresets,setImageWidth,isMultitabsFence,scanFences,codeCaptionMeta,ownedBlockCaption,captionOwnedInSource,captionOwnerIn,codeFoldClick,getBlockRange,openBlockMenu,VisualBlockCaptionWidget}=loaded.exports;
const sizes=imageSizePresets(1000);
assert.deepEqual(sizes.slice(0,9).map(item=>item.percent),[10,20,30,40,50,60,70,80,90]);
assert.deepEqual(sizes.slice(0,9).map(item=>item.width),[100,200,300,400,500,600,700,800,900]);
assert.equal(sizes.filter(item=>item.title==='50% Width').length,1);
assert.equal(imageSizePresets(35).filter(item=>item.percent != null).length,10);
assert(imageSizePresets(null).slice(0,10).every(item=>item.width===null));
assert.equal(setImageWidth('![[img.png|alt|480]]',300),'![[img.png|alt|300]]');
assert.equal(setImageWidth('![alt|480](img.png)',300),'![alt|300](img.png)');
function open(text, pageWidth = 1000, factionColors = false) {
  const state=EditorState.create({doc:text});
  const actions=[];
  const view={state,dom:{ownerDocument:ownerDoc,closest(){return null;}},contentDOM:{clientWidth:pageWidth,ownerDocument:ownerDoc},dispatch(spec){actions.push(spec);},focus(){}};
  const fences=scanFences(state.doc);
  const block=getBlockRange(state.doc,1,fences);
  const app={workspace:{getLeavesOfType(){return [];}},internalPlugins:{getEnabledPluginById(){return null;}}};
  menus.length=0;
  openBlockMenu(app,view,block,fences,{x:0,y:0},true,true,true,undefined,undefined,undefined,factionColors);
  return {root:menus[0],state,view,actions,fences};
}
const image=open('![[img.png]]');
assert(image.root.items.some(item=>item.title==='Image'));
assert(!image.root.items.some(item=>typeof item.title==='object'));
const imageSize=image.root.items.find(item=>item.title==='Image size').submenu;
const imageAlign=image.root.items.find(item=>item.title==='Image alignment').submenu;
assert.equal(imageSize.native,false); assert.equal(imageAlign.native,false);
assert.equal(imageSize.noIcon,true);
assert.equal(imageAlign.noIcon,undefined);
assert(imageSize.dom.classList.values.has('nf-handle-submenu'));
assert(imageAlign.dom.classList.values.has('nf-handle-submenu'));
assert.equal(imageSize.items.filter(item=>/^(?:10|20|30|40|50|60|70|80|90)% Width/.test(item.title)).length,9);
assert(!imageSize.items.some(item=>/^25%|^75%/.test(item.title)));
imageSize.items.find(item=>item.title==='30% Width · 300px').click();
assert.equal(image.actions[0].changes.insert,'![[img.png|300]]');
imageAlign.items.find(item=>item.title==='Align center').click();
assert.equal(image.actions[1].changes.insert,'![[img.png|center]]');
const resized=open('![[img.png]]',1000);
const resizedSize=resized.root.items.find(item=>item.title==='Image size').submenu;
resized.view.contentDOM.clientWidth=600;
resizedSize.items.find(item=>item.title==='30% Width · 300px').click();
assert.equal(resized.actions[0].changes.insert,'![[img.png|180]]');

const narrow=open('![[img.png|10]]',20);
const narrowSize=narrow.root.items.find(item=>item.title==='Image size').submenu;
assert.equal(narrowSize.items.find(item=>item.title.startsWith('50% Width')).checked,true);
assert.equal(narrowSize.items.filter(item=>item.checked).length,1);
const unavailable=open('![[img.png]]',0);
const unavailableSize=unavailable.root.items.find(item=>item.title==='Image size').submenu;
assert(unavailableSize.items.slice(0,10).every(item=>item.disabled));
assert.equal(unavailableSize.items.at(-1).title,'Original');
assert.equal(unavailableSize.items.at(-1).disabled,false);

const adjacent='![[img.png]]\n<small class="nf-caption" data-nf-kind="image">caption</small>';
assert.equal(captionOwnedInSource(adjacent,1),true);
assert.equal(captionOwnedInSource(adjacent.replace('\n<small','\n\n<small'),2),false);
const priorImage={tagName:'IMG'};
const imageSection={tagName:'SECTION',matches:()=>false,querySelector:()=>priorImage};
const captionSection={previousElementSibling:imageSection};
const imageCaptionBlock={parentElement:captionSection,previousElementSibling:null,querySelector:()=>null};
assert.equal(captionOwnerIn(imageCaptionBlock,'image',captionSection),priorImage);
const rootCaption={tagName:'SMALL',previousElementSibling:imageSection,querySelector:()=>null};
assert.equal(captionOwnerIn(rootCaption,'image',rootCaption),priorImage);
const tabsText='```multitabs\ntab: Tab1\nHello\ntab: Tab2\nOther\n```\n<small class="nf-caption" data-nf-kind="code" data-nf-collapsed="true">caption</small>';
const tabs=open(tabsText);
assert(isMultitabsFence(tabs.state.doc,tabs.fences[0]));
assert.equal(codeCaptionMeta(tabs.state.doc,tabs.fences[0]).collapsed,false);
assert.equal(ownedBlockCaption(tabs.state.doc,7,tabs.fences).collapsed,false);
assert(tabs.root.items.some(item=>item.title==='Tabs'));
assert(!tabs.root.items.some(item=>typeof item.title==='string' && /^(Expand|Collapse) code block$/.test(item.title)));
assert(tabs.root.items.some(item=>item.title==='Edit caption'));
codeFoldClick(tabs.view,1,'caption',true); assert.equal(tabs.actions.length,0);
tabs.root.items.find(item=>item.title==='Edit caption').click();
assert.equal(tabs.actions.length,1);
const captionLine=tabs.state.doc.line(7);
assert.equal(tabs.actions[0].selection.anchor,captionLine.from + captionLine.text.indexOf('</small>'));

const unfinishedTabs=open('```multitabs\ntab: A\nx');
assert.equal(unfinishedTabs.root.items.find(item=>item.title==='Add caption').disabled,true);
const noCaptionTabs = open('```multitabs\ntab: A\nx\ntab: B\ny\n```');
noCaptionTabs.root.items.find(item=>item.title==='Add caption').click();
assert.equal(noCaptionTabs.actions[0].changes.insert, '\n<small class="nf-caption" data-nf-kind="code"></small>');
assert.equal(noCaptionTabs.actions[0].userEvent,'input.block-caption');
const quotedTabs=Text.of(['> ~~~multitabs','> tab: A','> x','> ~~~']);
assert(isMultitabsFence(quotedTabs,scanFences(quotedTabs)[0]));
const quotedCaption=Text.of(['> ~~~multitabs','> tab: A','> x','> ~~~','> <small class="nf-caption" data-nf-kind="code">Description</small>']);
const quotedFence=scanFences(quotedCaption)[0];
assert.equal(codeCaptionMeta(quotedCaption,quotedFence).caption,'Description');
assert.equal(ownedBlockCaption(quotedCaption,5,[quotedFence]).ownerLine,1);
assert.equal(getBlockRange(quotedCaption,1,[quotedFence]).endLine,5);

const ordinaryFence=Text.of(['```multitabs-extra','x','```']);
assert.equal(isMultitabsFence(ordinaryFence,scanFences(ordinaryFence)[0]),false);
const captionWidget = new VisualBlockCaptionWidget('code', 1, 'Caption', false, 'multitabs', 'image');
assert.equal(captionWidget.visualKind,'image');
assert.equal(captionWidget.kind,'code');
const code=open('```js\nexample\n```');
assert(code.root.items.some(item=>item.title==='Code block'));
const htmlEmbed = open('```html-embed\nhttps://example.com\n```');
assert(htmlEmbed.root.items.some(item=>item.title==='HTML'));
assert(!htmlEmbed.root.items.some(item=>item.title==='Code block'));
assert(!htmlEmbed.root.items.some(item=>/^(Expand|Collapse) code block$/.test(item.title)));
const collapsedHtmlEmbed = open('```html-embed\nhttps://example.com\n```\n<small class="nf-caption" data-nf-kind="code" data-nf-collapsed="true">caption</small>');
assert(!collapsedHtmlEmbed.root.items.some(item=>/^(Expand|Collapse) code block$/.test(item.title)));
const quotedHtmlEmbed = open('> ~~~html-embed\n> https://example.com\n> ~~~');
assert(quotedHtmlEmbed.root.items.some(item=>item.title==='HTML'));
assert(!quotedHtmlEmbed.root.items.some(item=>/^(Expand|Collapse) code block$/.test(item.title)));
const similarCode = open('```html-embed-extra\nexample\n```');
assert(similarCode.root.items.some(item=>item.title==='Code block'));
assert(code.root.items.some(item=>item.title==='Collapse code block'));
code.root.items.find(item=>item.title==='Collapse code block').click();
assert.equal(code.actions.length,1);
const columns=open('> [!nf-cols]\n> > [!nf-col]\n> > A\n>\n> > [!nf-col]\n> > B');
const columnWidths=columns.root.items.find(item=>item.title==='Column widths').submenu;
assert.equal(columnWidths.native,false);
assert(columnWidths.dom.classList.values.has('nf-handle-submenu'));
assert(columnWidths.items.some(item=>item.title==='Equal widths'));
const callout=open('> [!note|nf-red] Title\n> Body');
const typeMenu=callout.root.items.find(item=>item.title==='Callout type').submenu;
const colorMenu=callout.root.items.find(item=>item.title==='Callout color').submenu;
assert.equal(typeMenu.native,false);
assert.equal(colorMenu.native,false);
assert(typeMenu.dom.classList.values.has('nf-handle-submenu'));
assert(colorMenu.dom.classList.values.has('nf-handle-submenu'));
assert.deepEqual(typeMenu.items.map(item=>item.title),['Note','TL;DR','Info','Question','Warning','Danger','Example']);
typeMenu.items.find(item=>item.title==='TL;DR').click();
assert.equal(callout.actions[0].changes.insert,'> [!tl;dr|nf-red] Title');
const tldr=open('> [!tl;dr|nf-red] Title\n> Body');
assert.equal(tldr.root.items.find(item=>item.title==='Callout type').submenu.items.find(item=>item.title==='TL;DR').checked,true);
assert.equal(loaded.exports.parseCalloutHeader(tldr.state.doc.line(1).text).type,'tl;dr');
assert.equal(loaded.exports.calloutEditBlocks(tldr.state.doc,1,2,tldr.fences)[0].colorVar,'--nf-red-rgb');
const tldrColors=tldr.root.items.find(item=>item.title==='Callout color').submenu;
assert.equal(tldrColors.items.find(item=>item.title==='Red').checked,true);
tldrColors.items.find(item=>item.title==='Blue').click();
assert.equal(tldr.actions[0].changes.insert,'> [!tl;dr|nf-blue] Title');
tldrColors.items.find(item=>item.title==='Default').click();
assert.equal(tldr.actions[1].changes.insert,'> [!tl;dr] Title');
const legacy=open('> [!tip] Title\n> Body');
assert.equal(loaded.exports.parseCalloutHeader(legacy.state.doc.line(1).text).type,'tip');
const text=open('ordinary text');
assert(text.root.items.some(item=>typeof item.title==='object'));
console.log('Image percentages, menu actions, Tabs classification, captions and ordinary-code regression passed.');

// The handle exposes each new conversion in order and applies it to the source.
const turnMenu = (opened) => opened.root.items.find(item => typeof item.title === 'string' && item.title.startsWith('Turn into')).submenu;
const equationSource = open('x + y');
const conversionItems = turnMenu(equationSource).items;
const h3Index = conversionItems.findIndex(item => item.title === 'Heading 3');
assert.deepEqual(conversionItems.slice(h3Index, h3Index + 5).map(item => item.title),
  ['Heading 3', 'Heading 4', 'Heading 5', 'Heading 6', 'Block Equation']);
conversionItems.find(item => item.title === 'Block Equation').click();
assert.equal(equationSource.actions[0].changes.insert, '$$\nx + y\n$$');
assert.equal(equationSource.actions[0].selection.anchor, 3);
for (let level = 4; level <= 6; level++) {
  const target = open('sample');
  turnMenu(target).items.find(item => item.title === `Heading ${level}`).click();
  assert.equal(target.actions[0].changes.insert, `${'#'.repeat(level)} sample`);
  const current = open(`${'#'.repeat(level)} sample`);
  assert.equal(turnMenu(current).items.find(item => item.title === `Heading ${level}`).checked, true);
}
const existingEquation = open('$$\nx + y\n$$');
assert(!turnMenu(existingEquation).items.some(item => item.title === 'Block Equation'));

const {wrapBlockInto, batchWrapIntoChanges, pluginDefaultHotkeys} = loaded.exports;
const around = EditorState.create({doc:'before\nitem\nafter'});
const middleBlock = {startLine:2,endLine:2};
let change;
assert(wrapBlockInto({state:around,dispatch(spec){change=spec;}}, middleBlock, 'equation', []));
assert.equal(around.update(change).state.doc.toString(), 'before\n\n$$\nitem\n$$\n\nafter');
assert.equal(around.update(change).state.selection.main.head, 'before\n\n$$\n'.length);
const multi = EditorState.create({doc:'first\n\nsecond'});
const batch = batchWrapIntoChanges(multi.doc, [{startLine:1,endLine:1},{startLine:3,endLine:3}], 'equation', []);
assert.equal(batch.skipped, 0);
assert.equal(multi.update({changes:batch.changes}).state.doc.toString(), '$$\nfirst\n$$\n\n$$\nsecond\n$$');
const hotkeys = pluginDefaultHotkeys(true);
for (const id of ['turn-into-h4', 'turn-into-h5', 'turn-into-h6', 'wrap-into-equation']) {
  assert(!hotkeys.some(entry => entry.id === id));
}

// Faction options are gated, and write portable text and block background markers.
const defaultColors = open('example').root.items.find(item => item.title === 'Color').submenu;
assert(!defaultColors.items.some(item => item.title === 'CyberAcme'));
const factionText = open('example', 1000, true);
const factionMenu = factionText.root.items.find(item => item.title === 'Color').submenu;
const textItems = factionMenu.items.filter(item => item.section === 'nf-color-text');
const backgroundItems = factionMenu.items.filter(item => item.section === 'nf-color-background');
assert.equal(textItems.length, backgroundItems.length);
assert.equal(textItems.length + backgroundItems.length, factionMenu.items.length);
assert.equal(textItems[0].title, 'Text color');
assert.equal(backgroundItems[0].title, 'Background color');
for (const name of ['CyberAcme', 'NuCaloric', 'Traxus', 'MIDA', 'Arachne', 'Sekiguchi Genetics']) {
  assert(factionMenu.items.some(item => item.title === name));
  assert.equal(factionMenu.items.filter(item => item.title === name).length, 2);
}
const cyberItems = factionMenu.items.filter(item => item.title === 'CyberAcme');
assert.equal(cyberItems[0].icon, 'baseline');
assert.equal(cyberItems[0].dom.style.gridColumn, '1');
assert.equal(cyberItems[1].icon, 'square');
assert.equal(cyberItems[1].dom.style.gridColumn, '2');
assert(cyberItems.every(item => item.dom.classList.values.has('is-faction-start')));
cyberItems[0].click();
assert.equal(factionText.state.update(factionText.actions[0]).state.doc.toString(), '<span style="color:#C8FF00">example</span>');
const factionBackground = open('example', 1000, true);
factionBackground.root.items.find(item => item.title === 'Color').submenu.items.filter(item => item.title === 'Sekiguchi Genetics')[1].click();
const marked = factionBackground.state.update(factionBackground.actions[0]).state.doc.toString();
assert.equal(marked, 'example <span class="nf-blk-sekiguchi"></span>');
const reloaded = open(marked, 1000, true);
assert.equal(reloaded.root.items.find(item => item.title === 'Color').submenu.items.filter(item => item.title === 'Sekiguchi Genetics')[1].checked, true);
console.log('Faction block menu gating and color round trips passed.');
