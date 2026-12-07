import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';

const source = readFileSync(new URL('../webview/webview.js', import.meta.url), 'utf8');

// Load webview.js into a DOM whose layout is given by `rects` ({ id: [x, y, width, height] }),
// since JSDOM does not lay out elements
async function setup(bodyHtml, rects) {
  const dom = new JSDOM(`<!DOCTYPE html><body>${bodyHtml}</body>`, {
    url: 'https://wve.test/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const { window } = dom;
  // Wait for DOMContentLoaded to pass so that the initialization of webview.js does not run
  await new Promise(resolve => window.addEventListener('load', resolve));
  // Give code ranges to the elements in the source as the extension does, except for those
  // marked with `data-script`, which stand for elements inserted by scripts of the page
  window.document.querySelectorAll('body, body *:not([data-script], [data-script] *)').forEach((el, i) => {
    el.dataset.wveCodeStart = 100000 + i * 10;
    el.dataset.wveCodeEnd = 100000 + i * 10 + 5;
  });
  const messages = [];
  window.acquireVsCodeApi = () => ({ postMessage: message => messages.push(message) });
  window.wve = { codeId: 'test', config: { enableMovingElements: true } };
  rects = { 'wve-selector': [0, 0, 100, 100], ...rects };
  const rectOf = el => new window.DOMRect(...(rects[el.id] ?? [0, 0, 0, 0]));
  const isPointIn = (el, x, y) => {
    const rect = rectOf(el);
    return rect.left <= x && x <= rect.right && rect.top <= y && y <= rect.bottom;
  };
  window.Element.prototype.getBoundingClientRect = function () { return rectOf(this); };
  // Hit-test user elements, emulating `[wve-selected] * { pointer-events: none; }` of style.css
  window.document.elementFromPoint = (x, y) => Array.from(
    window.document.querySelectorAll('body *:not([id^=wve-], [id^=wve-] *)')
  ).findLast(el => isPointIn(el, x, y) && !el.parentElement.closest('[wve-selected]'))
    ?? window.document.body;
  // Compute styles from inline ones
  window.Element.prototype.computedStyleMap = function () {
    return new Map([
      ['position', { value: this.style.position || 'static' }],
      ...['left', 'right', 'top', 'bottom'].map(prop => {
        const value = parseFloat(this.style[prop]);
        return [prop, Number.isNaN(value) ? { value: 'auto' } : { value, unit: 'px' }];
      })
    ]);
  };
  window.eval(`${source}\nwindow.WebVisualEditor = WebVisualEditor;`);
  const app = new window.WebVisualEditor();
  app.initSelector();
  app.initToolbar();
  window.document.querySelectorAll('[data-movable]').forEach(el => {
    el.setAttribute('wve-movable', '');
    el.dataset.wvePropX = 'left';
    el.dataset.wvePropY = 'top';
    app.movables.push(el);
  });
  const $ = id => window.document.getElementById(id);
  // Press at `from`, move to `to` by way of `via` and release there
  const drag = (from, to, { ctrlKey = false, via = [] } = {}) => {
    const target = window.document.elementFromPoint(...from);
    app.onMouseDown({ target, clientX: from[0], clientY: from[1], ctrlKey });
    [...via, to].forEach(([clientX, clientY]) => {
      app.onPointerMove({ target, clientX, clientY, ctrlKey });
    });
    app.onMouseUp({ target, clientX: to[0], clientY: to[1], ctrlKey });
  };
  const click = (at, options) => drag(at, at, options);
  const sent = type => messages.filter(message => message.type === type);
  const selectedIds = () => [...app.selected].map(el => el.id);
  return { app, $, drag, click, sent, selectedIds };
}

const page = `
  <div id="box" data-movable style="left: 10px; top: 10px">
    <p id="text">text</p>
  </div>`;
const layout = { box: [10, 10, 200, 100], text: [20, 20, 100, 20] };

describe('selection by click', () => {
  it('selects the movable ancestor of a clicked element', async () => {
    const { selectedIds, click } = await setup(page, layout);
    click([30, 30]);
    assert.deepEqual(selectedIds(), ['box']);
  });
  it('selects the clicked element inside the selected movable one by clicking it again', async () => {
    const { selectedIds, click } = await setup(page, layout);
    click([30, 30]);
    click([30, 30]);
    assert.deepEqual(selectedIds(), ['text']);
  });
  it('keeps the selection when clicking the selected movable element outside its children', async () => {
    const { selectedIds, click } = await setup(page, layout);
    click([30, 30]);
    click([150, 80]);
    assert.deepEqual(selectedIds(), ['box']);
  });
  it('does not select an element over the selected movable one by clicking it', async () => {
    const { app, $, selectedIds, click } = await setup(
      `${page}<div id="cover"></div>`, { ...layout, cover: [140, 70, 50, 30] }
    );
    click([30, 30]);
    click([150, 80]);
    assert.deepEqual(selectedIds(), ['box']);
    assert.equal($('cover').hasAttribute('wve-selected'), false);
  });
});

describe('moving by drag', () => {
  it('moves the selected element', async () => {
    const { $, click, drag, sent } = await setup(page, layout);
    click([30, 30]);
    drag([30, 30], [40, 35]);
    assert.equal($('box').style.left, '20px');
    assert.deepEqual(
      sent('edit').map(message => ({ ...message.data[0].operations.at(-1).properties })),
      [{ left: '20px', top: '15px' }]
    );
  });
  it('sends only the moved properties', async () => {
    const { click, drag, sent } = await setup(page, layout);
    click([30, 30]);
    drag([30, 30], [30, 40]);
    assert.deepEqual(
      sent('edit').map(message => ({ ...message.data[0].operations.at(-1).properties })),
      [{ top: '20px' }]
    );
  });
  it('carries the earlier moved properties to the last operation', async () => {
    const { app, $, click, sent } = await setup(page, layout);
    click([30, 30]);
    app.beginStyleEdit();
    $('box').style.left = '30px';
    app.finishStyleEdit('move');
    app.beginStyleEdit();
    $('box').style.top = '30px';
    app.finishStyleEdit('move');
    app.emitCodeEdits();
    assert.deepEqual(
      sent('edit').map(message => ({ ...message.data[0].operations.at(-1).properties })),
      [{ left: '30px', top: '30px' }]
    );
  });
  it('ignores a slight movement while clicking', async () => {
    const { $, click, drag, sent } = await setup(page, layout);
    click([150, 80]);
    drag([150, 80], [152, 81]);
    assert.equal($('box').style.left, '10px');
    assert.equal(sent('edit').length, 0);
  });
  it('cancels a drag dropped back near the start', async () => {
    const { $, selectedIds, click, drag, sent } = await setup(page, layout);
    click([30, 30]);
    drag([30, 30], [32, 30], { via: [[130, 30]] });
    assert.deepEqual(selectedIds(), ['box']);
    assert.equal($('box').style.left, '10px');
    assert.equal(sent('edit').length, 0);
  });
});

describe('registering movable elements', () => {
  it('keeps fractional positions until moved', async () => {
    const { app, $, click, drag } = await setup(
      '<div id="card" style="position: absolute; left: 10.5px; top: 20.25px"></div>',
      { card: [10, 20, 50, 50] }
    );
    app.registerMovableIfApplicable($('card'));
    assert.equal($('card').getAttribute('style'), 'position: absolute; left: 10.5px; top: 20.25px');
    click([30, 30]);
    drag([30, 30], [40, 30]);
    assert.equal($('card').style.left, '21px');
  });
});

describe('duplicating by drag with Control', () => {
  it('duplicates the dragged element', async () => {
    const { $, click, drag, sent } = await setup(page, layout);
    click([150, 80]);
    drag([150, 80], [160, 80], { ctrlKey: true });
    assert.equal($('box').style.left, '10px');
    assert.deepEqual(
      sent('duplicate').map(message => ({ ...message.data[0].properties })),
      [{ left: '20px' }]
    );
  });
  it('toggles the selection instead of duplicating on a slight movement', async () => {
    const { app, $, click, drag, sent } = await setup(page, layout);
    click([150, 80]);
    drag([150, 80], [151, 82], { ctrlKey: true });
    assert.equal($('box').style.left, '10px');
    assert.equal(sent('duplicate').length, 0);
    assert.equal(app.selected.size, 0);
  });
  it('cancels a drag dropped back near the start', async () => {
    const { $, selectedIds, click, drag, sent } = await setup(page, layout);
    click([150, 80]);
    drag([150, 80], [152, 80], { ctrlKey: true, via: [[250, 80]] });
    assert.deepEqual(selectedIds(), ['box']);
    assert.equal($('box').style.left, '10px');
    assert.equal(sent('duplicate').length, 0);
  });
});

describe('selection in the editor', () => {
  it('replaces the selection in the WebView', async () => {
    const { app, $, selectedIds, click } = await setup(
      `${page}<p id="other">other</p>`, { ...layout, other: [10, 200, 100, 20] }
    );
    $('other').dataset.wveCodeStart = '100';
    $('other').dataset.wveCodeEnd = '120';
    click([30, 30]);
    app.selectByEditor([{ start: 105, end: 105 }]);
    assert.deepEqual(selectedIds(), ['other']);
  });
});

describe('align buttons', () => {
  const cards = [1, 2, 3].map(n => `<div id="card${n}" data-movable style="left: 0px; top: 0px"></div>`).join('');
  const cardLayout = { card1: [0, 0, 20, 20], card2: [50, 0, 20, 20], card3: [100, 0, 20, 20] };
  const enabled = $ => ['align-horizontal-left', 'align-horizontal-justify']
    .filter(id => !$(id).matches(':disabled'));
  it('enables the buttons to justify elements only with three elements or more', async () => {
    const { $, click } = await setup(cards, cardLayout);
    click([10, 10]);
    assert.deepEqual(enabled($), []);
    click([60, 10], { ctrlKey: true });
    assert.deepEqual(enabled($), ['align-horizontal-left']);
    click([110, 10], { ctrlKey: true });
    assert.deepEqual(enabled($), ['align-horizontal-left', 'align-horizontal-justify']);
    click([110, 10], { ctrlKey: true });
    assert.deepEqual(enabled($), ['align-horizontal-left']);
  });
});

describe('elements inserted by scripts', () => {
  const host = `${page}<div id="host"><span id="injected" data-script>i</span></div>`;
  const hostLayout = { ...layout, host: [300, 300, 100, 100], injected: [310, 310, 20, 20] };
  it('selects the element in the source that contains the clicked one', async () => {
    const { selectedIds, click } = await setup(host, hostLayout);
    click([315, 315]);
    assert.deepEqual(selectedIds(), ['host']);
  });
  it('does not select them by a selection rectangle', async () => {
    // The rectangle is inside the host, which is therefore not selected either
    const { selectedIds, drag } = await setup(host, { ...hostLayout, 'wve-selector': [305, 305, 10, 10] });
    drag([305, 305], [315, 315]);
    assert.deepEqual(selectedIds(), []);
  });
});

describe('code ranges after an edit', () => {
  const ranges = '<p id="a"></p><span id="injected" data-script></span><p id="b"></p>';
  const rangeOf = el => [+el.dataset.wveCodeStart, +el.dataset.wveCodeEnd];
  it('updates the code range of each element found by its range before the edit', async () => {
    const { app, $ } = await setup(ranges, {});
    const [a, b] = [rangeOf($('a')), rangeOf($('b'))];
    // The range of `b` moves to that of `a`, and that of `a` moves further
    app.applyCodeRanges([
      { from: { start: a[0], end: a[1] }, start: 1, end: 2 },
      { from: { start: b[0], end: b[1] }, start: a[0], end: a[1] }
    ]);
    assert.deepEqual(rangeOf($('a')), [1, 2]);
    assert.deepEqual(rangeOf($('b')), a);
    assert.equal($('injected').hasAttribute('data-wve-code-start'), false);
  });
});
