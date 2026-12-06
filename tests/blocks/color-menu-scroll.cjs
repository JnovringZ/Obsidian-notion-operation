const assert = require('node:assert/strict');
const {loadTs} = require('../helpers/load-module.cjs');
const {installColorMenuPointerScroll} = loadTs('src/features/blocks/color-menu-scroll.ts');

const handlers = {};
const makeColumn = () => ({
  scrollTop: 60, scrollHeight: 600, clientHeight: 400,
  querySelector() { return {}; },
});
const left = makeColumn();
const right = makeColumn();
const root = {
  addEventListener(name, callback) { handlers[name] = callback; },
  contains(column) { return column === left || column === right; },
};
const event = (column, y, pointerType = 'mouse', buttons = 0) => ({
  clientY: y, pointerType, buttons, target: {closest() { return column; }},
});

installColorMenuPointerScroll(root);
handlers.pointerenter(event(left, 200));
handlers.pointermove(event(left, 199));
assert.equal(left.scrollTop, 60, 'half a scroll pixel is retained');
handlers.pointermove(event(left, 198));
assert.equal(left.scrollTop, 59, 'small movements accumulate without approaching an edge');
assert.equal(right.scrollTop, 60);
handlers.pointermove(event(left, 208));
assert.equal(left.scrollTop, 64, 'downward movement scrolls at half the pointer speed');
handlers.pointermove(event(left, 208));
assert.equal(left.scrollTop, 64, 'stationary mouse does not scroll');
handlers.pointermove(event(right, 180));
assert.equal(right.scrollTop, 60, 'switching columns does not jump');
handlers.pointermove(event(right, 178));
assert.equal(right.scrollTop, 59);
assert.equal(left.scrollTop, 64);
handlers.pointermove(event(right, 178, 'touch'));
handlers.pointermove(event(right, 177, 'mouse', 1));
assert.equal(right.scrollTop, 59, 'touch and dragging do not trigger mouse-follow scrolling');
handlers.pointerleave();
handlers.pointermove(event(left, 100));
assert.equal(left.scrollTop, 64, 're-entering without a prior position does not jump');
console.log('Color columns follow mouse movement independently without scrolling at rest.');
