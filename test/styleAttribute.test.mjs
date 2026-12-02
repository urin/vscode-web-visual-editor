import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { styleAttributeEdit } from '../src/styleAttribute.ts';

// Apply the edit to the start tag of the element that `selector` matches in `html`
function setStyle(html, style, selector = 'body > *') {
  const dom = new JSDOM(html, { includeNodeLocations: true });
  const el = dom.window.document.querySelector(selector);
  const edit = styleAttributeEdit(html, dom.nodeLocation(el).startTag, style);
  return edit === null ? html : html.slice(0, edit.start) + edit.text + html.slice(edit.end);
}

describe('styleAttributeEdit', () => {
  it('replaces an existing style attribute', () => {
    assert.equal(
      setStyle('<div id=a STYLE=\'left: 1px\'>x</div>', 'left: 2px;'),
      '<div id=a style="left: 2px;">x</div>'
    );
  });
  it('removes the style attribute with the whitespace before it', () => {
    assert.equal(setStyle('<div id="a"\n  style="left: 1px">x</div>', null), '<div id="a">x</div>');
  });
  it('adds a style attribute to a self-closing tag', () => {
    assert.equal(
      setStyle('<svg><line x1="0"/></svg>', 'left: 1px;', 'line'),
      '<svg><line x1="0" style="left: 1px;"/></svg>'
    );
  });
  it('adds a style attribute before `/>` preceded by whitespace', () => {
    assert.equal(setStyle('<img src="a.png" />', 'left: 1px;'), '<img src="a.png" style="left: 1px;" />');
  });
  it('escapes quotes and ampersands', () => {
    assert.equal(
      setStyle('<div>x</div>', 'font-family: "A&B";'),
      '<div style="font-family: &quot;A&amp;B&quot;;">x</div>'
    );
  });
  it('keeps an unquoted attribute value that ends with a slash', () => {
    assert.equal(setStyle('<img src=foo/>', 'left: 1px;'), '<img src=foo/ style="left: 1px;">');
  });
});
