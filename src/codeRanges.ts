import type { JSDOM } from 'jsdom';

export interface CodeRange {
  start: number;
  end: number;
}

// Code range of an element before an edit, and the one after it
export interface CodeRangeChange extends CodeRange {
  from: CodeRange;
}

// Elements in the source with their code ranges, in document order.
// Elements without a code range (e.g. implicit tbody) are skipped.
function sourceElements(dom: JSDOM) {
  return Array.from(dom.window.document.querySelectorAll('body *, body')).flatMap(el => {
    const location = dom.nodeLocation(el);
    return location
      ? [{ tagName: el.tagName, range: { start: location.startOffset, end: location.endOffset } }]
      : [];
  });
}

// Pair the code range of each element before an edit with the one after it.
// Returns undefined if the edit changed the elements, since they cannot be paired then.
// NOTE The WebView finds an element by its code range rather than by its index, since
// scripts of the page may insert elements that are not in the source.
export function codeRangeChanges(before: JSDOM, after: JSDOM): CodeRangeChange[] | undefined {
  const olds = sourceElements(before);
  const news = sourceElements(after);
  if (olds.length !== news.length || olds.some((old, i) => old.tagName !== news[i].tagName)) {
    return undefined;
  }
  return olds.map((old, i) => ({ from: old.range, ...news[i].range }));
}
