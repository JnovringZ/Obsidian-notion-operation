const assert = require("node:assert/strict");
const { EditorState, Text } = require("@codemirror/state");
const { loadTs } = require("../helpers/load-module.cjs");
const { createLinkPopoverEditor } = loadTs(
  "src/features/links/popover-editor.ts",
  { obsidian: { AbstractInputSuggest: class {} } },
  ["@codemirror/state", "@codemirror/view"]
);

class FakePopover {
  static instances = [];
  constructor(options) {
    this.options = options;
    this.isOpen = false;
    FakePopover.instances.push(this);
  }
  open() { this.isOpen = true; }
  close(reason) {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.options.onClose?.(reason ?? "cancel");
  }
}

function makeView(docText, anchor, head = anchor) {
  const doc = Text.of([docText]);
  const state = EditorState.create({ doc, selection: { anchor, head } });
  const effects = [];
  const view = {
    state,
    dom: {
      ownerDocument: {
        defaultView: { setTimeout(callback) { callback(); return 1; } },
        body: {},
        activeElement: null,
      },
      isConnected: true,
      closest() { return null; },
    },
    coordsAtPos(pos) { return { left: pos, top: 10, bottom: 20 }; },
    dispatch(spec) { effects.push(spec); },
    focus() {},
  };
  return { view, effects };
}

const tintOwners = new WeakMap();
const escapeViews = new WeakSet();
const toolbarHandles = new WeakMap();
let finishCount = 0;
const plugin = {
  app: {
    metadataCache: { getFirstLinkpathDest() { return {}; } },
    vault: { getConfig() { return false; } },
    workspace: { openLinkText() {} },
  },
  operations: {
    capture() {
      return { isCurrent: () => true, finish() { finishCount++; } };
    },
  },
};

const helper = createLinkPopoverEditor({
  sourcePathForEditorView: () => "folder/note.md",
  isTableRow: () => false,
  RE_HTTP_URL: /^https?:\/\//i,
  tintOwnerByView: tintOwners,
  reshowToolbarAfterEscape: escapeViews,
  toolbarHandles,
  LinkPopover: FakePopover,
});

const source = "Read [guide](https://old.example)";
const selectedFrom = source.indexOf("guide");
const { view, effects } = makeView(source, selectedFrom, selectedFrom + 5);
helper.openLinkPopover(view, plugin);
const popover = FakePopover.instances[0];
assert.equal(popover.isOpen, true);
assert.equal(popover.options.text, "guide");
assert.equal(popover.options.dest, "https://old.example");
assert(effects.some((effect) => effect.effects));

popover.options.onSave("manual", "https://new.example");
assert.equal(effects.at(-1).changes.insert, "[manual](https://new.example)");
assert.equal(effects.at(-1).userEvent, "input");
popover.options.onClose("save");
assert.equal(finishCount, 1);

const escapeCase = makeView("selected text", 0, 13);
let toolbarShown = 0;
toolbarHandles.set(escapeCase.view, { show() { toolbarShown++; } });
helper.openLinkPopover(escapeCase.view, plugin);
const escapePopover = FakePopover.instances[1];
escapePopover.options.onClose("escape");
assert.equal(toolbarShown, 1);

console.log("Link popover anchoring, save coordination, tint, and close lifecycle passed.");
