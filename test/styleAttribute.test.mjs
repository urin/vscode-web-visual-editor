import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { styleAttributeEdit } from '../src/styleAttribute.ts';

// Apply the edit to the start tag of the element that `selector` matches in `html`
function setStyle(html, properties, selector = 'body > *') {
  const dom = new JSDOM(html, { includeNodeLocations: true });
  const el = dom.window.document.querySelector(selector);
  const edit = styleAttributeEdit(html, dom.nodeLocation(el).startTag, properties);
  return edit === null ? html : html.slice(0, edit.start) + edit.text + html.slice(edit.end);
}

describe('styleAttributeEdit', () => {
  it('rewrites only the value of the property', () => {
    assert.equal(
      setStyle('<div style="color: #dfd; left: 1px; top: 2px">x</div>', { left: '21px' }),
      '<div style="color: #dfd; left: 21px; top: 2px">x</div>'
    );
  });
  it('appends a property not declared yet', () => {
    assert.equal(
      setStyle('<div style="color: red">x</div>', { top: '5px' }),
      '<div style="color: red; top: 5px">x</div>'
    );
    assert.equal(
      setStyle('<div style="color: red; ">x</div>', { top: '5px' }),
      '<div style="color: red; top: 5px;">x</div>'
    );
  });
  it('keeps the case of the attribute name and the quotes', () => {
    assert.equal(
      setStyle('<div STYLE=\'LEFT:1px\'>x</div>', { left: '2px' }),
      '<div STYLE=\'LEFT:2px\'>x</div>'
    );
  });
  it('keeps `!important`', () => {
    assert.equal(
      setStyle('<div style="left: 1px !important">x</div>', { left: '2px' }),
      '<div style="left: 2px !important">x</div>'
    );
  });
  it('rewrites the last of the declarations of the property', () => {
    assert.equal(
      setStyle('<div style="left: 1px; left: 3px">x</div>', { left: '2px' }),
      '<div style="left: 1px; left: 2px">x</div>'
    );
  });
  it('does not split declarations at semicolons in strings, URLs and character references', () => {
    assert.equal(
      setStyle(
        '<div style="background: url(a;b.png); font-family: &quot;A;B&quot;, \'C;D\'; left: 1px">x</div>',
        { left: '2px' }
      ),
      '<div style="background: url(a;b.png); font-family: &quot;A;B&quot;, \'C;D\'; left: 2px">x</div>'
    );
  });
  it('quotes an unquoted value to append a property', () => {
    assert.equal(setStyle('<div style=left:1px>x</div>', { left: '2px' }), '<div style=left:2px>x</div>');
    assert.equal(
      setStyle('<div style=left:1px>x</div>', { top: '2px' }),
      '<div style="left:1px; top: 2px">x</div>'
    );
  });
  it('keeps character references when quoting an unquoted value', () => {
    assert.equal(
      setStyle('<div style=font-family:a&amp;b;left:1px>x</div>', { top: '5px' }),
      '<div style="font-family:a&amp;b;left:1px; top: 5px">x</div>'
    );
  });
  it('splits declarations at character references for semicolons', () => {
    assert.equal(
      setStyle('<div style="left: 1px&#59; top: 2px&semi; color: red">x</div>', { left: '21px' }),
      '<div style="left: 21px&#59; top: 2px&semi; color: red">x</div>'
    );
  });
  it('appends a property after trailing whitespace', () => {
    assert.equal(
      setStyle('<div style="color: red ">x</div>', { top: '5px' }),
      '<div style="color: red; top: 5px">x</div>'
    );
  });
  it('fills a style attribute without a value', () => {
    assert.equal(setStyle('<div style>x</div>', { left: '1px' }), '<div style="left: 1px">x</div>');
  });
  it('returns no edit if nothing changes', () => {
    assert.equal(styleAttributeEditOf('<div style="left: 1px">x</div>', { left: '1px' }), null);
  });
  it('adds a style attribute to a self-closing tag', () => {
    assert.equal(
      setStyle('<svg><line x1="0"/></svg>', { left: '1px', top: '2px' }, 'line'),
      '<svg><line x1="0" style="left: 1px; top: 2px;"/></svg>'
    );
  });
  it('adds a style attribute before `/>` preceded by whitespace', () => {
    assert.equal(
      setStyle('<img src="a.png" />', { left: '1px' }),
      '<img src="a.png" style="left: 1px;" />'
    );
  });
  it('escapes quotes and ampersands', () => {
    assert.equal(
      setStyle('<div>x</div>', { 'font-family': '"A&B"' }),
      '<div style="font-family: &quot;A&amp;B&quot;;">x</div>'
    );
  });
  it('keeps an unquoted attribute value that ends with a slash', () => {
    assert.equal(setStyle('<img src=foo/>', { left: '1px' }), '<img src=foo/ style="left: 1px;">');
  });
});

function styleAttributeEditOf(html, properties) {
  const dom = new JSDOM(html, { includeNodeLocations: true });
  return styleAttributeEdit(html, dom.nodeLocation(dom.window.document.body.firstElementChild).startTag, properties);
}
