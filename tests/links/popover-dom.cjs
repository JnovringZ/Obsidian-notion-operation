const assert = require("node:assert/strict");
const { loadTs } = require("../helpers/load-module.cjs");

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.listeners = new Map();
    this.attributes = new Map();
    this.style = {};
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.offsetWidth = 260;
    this.offsetHeight = 120;
    this.isConnected = true;
    this.classList = {
      add: (name) => { this.className += ` ${name}`; },
      contains: (name) => this.className.split(/\s+/).includes(name),
      toggle: (name, force) => {
        const active = force ?? !this.classList.contains(name);
        this.className = this.className.split(/\s+/).filter((item) => item && item !== name).join(" ");
        if (active) this.classList.add(name);
      },
    };
  }

  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(name, listener) {
    const handlers = this.listeners.get(name) ?? [];
    handlers.push(listener);
    this.listeners.set(name, handlers);
  }
  removeEventListener(name, listener) {
    this.listeners.set(name, (this.listeners.get(name) ?? []).filter((item) => item !== listener));
  }
  dispatch(name, event = {}) {
    for (const listener of this.listeners.get(name) ?? []) listener({
      key: "", keyCode: 0, isComposing: false, button: 0,
      preventDefault() {}, stopPropagation() {}, composedPath: () => [this],
      ...event,
    });
  }
  createDiv(options = {}) { return this.create("div", options); }
  createSpan(options = {}) { return this.create("span", options); }
  createEl(tagName, options = {}) { return this.create(tagName, options); }
  create(tagName, options) {
    const child = new FakeElement(tagName, this.ownerDocument);
    child.parent = this;
    if (options.cls) child.className = options.cls;
    if (options.text) child.textContent = options.text;
    if (options.type) child.type = options.type;
    for (const [name, value] of Object.entries(options.attr ?? {})) child.setAttribute(name, value);
    this.children.push(child);
    return child;
  }
  setText(text) { this.textContent = text; }
  toggleClass(name, force) { this.classList.toggle(name, force); }
  focus() { this.ownerDocument.activeElement = this; }
  select() { this.selected = true; }
  remove() {
    this.isConnected = false;
    const parent = this.parent;
    if (parent) parent.children = parent.children.filter((child) => child !== this);
  }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
}

class FakeDocument extends FakeElement {
  constructor() {
    super("document", null);
    this.ownerDocument = this;
    this.body = new FakeElement("body", this);
    this.defaultView = {
      innerWidth: 900,
      innerHeight: 700,
      navigator: {},
      addEventListener() {},
      removeEventListener() {},
    };
    this.activeElement = null;
  }
}

const { LinkPopover } = loadTs("src/features/links/ui/popover.ts", {
  obsidian: {
    AbstractInputSuggest: class {},
    prepareFuzzySearch: () => () => null,
    setIcon() {},
  },
});

const doc = new FakeDocument();
const saved = [];
const closed = [];
const popover = new LinkPopover({
  doc,
  anchor: { left: 300, right: 340, top: 80, bottom: 100 },
  text: "manual",
  dest: "",
  hasLink: false,
  onSave: (...args) => saved.push(args),
  onClose: (reason) => closed.push(reason),
});
popover.open();
assert.equal(popover.isOpen, true);
const card = doc.body.children[0];
assert.equal(card.attributes.get("aria-label"), "Link");
const inputs = card.children.filter((child) => child.tagName === "INPUT");
const [textInput, destInput] = inputs;
assert.equal(doc.activeElement, destInput);
assert.equal(card.style.left, "288px");
assert.equal(card.attributes.get("data-placement"), "below");

destInput.value = "https://example.com/page";
const footer = card.children.find((child) => child.className === "nf-link-pop-footer");
const actions = footer.children.find((child) => child.className === "nf-link-pop-actions");
const save = actions.children.find((child) => child.textContent === "Save");
save.dispatch("click");
assert.deepEqual(saved, [["manual", "https://example.com/page"]]);
assert.equal(popover.isOpen, false);
assert.deepEqual(closed, ["save"]);

const escaped = new LinkPopover({
  doc,
  anchor: { left: 20, right: 40, top: 650, bottom: 670 },
  text: "",
  dest: "",
  hasLink: false,
  onSave() { throw new Error("Escape must not save"); },
  onClose: (reason) => closed.push(reason),
});
escaped.open();
const escapedCard = doc.body.children[0];
assert.equal(escapedCard.attributes.get("data-placement"), "above");
escapedCard.dispatch("keydown", { key: "Escape" });
assert.equal(escaped.isOpen, false);
assert.deepEqual(closed, ["save", "escape"]);

console.log("Link popover DOM creation, anchoring, save, and Escape lifecycle passed.");
