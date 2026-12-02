import type { Token } from 'parse5';

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

// Text edit that sets the style attribute of a start tag, or removes it if `style` is null.
// Returns null if nothing changes.
export function styleAttributeEdit(
  text: string, startTag: Token.LocationWithAttributes, style: string | null
): TextEdit | null {
  const attribute = startTag.attrs?.style;
  const escaped = style?.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  if (attribute) {
    if (escaped === undefined) {
      // Remove the attribute together with the whitespace before it
      let start = attribute.startOffset;
      while (start > startTag.startOffset && /\s/.test(text[start - 1])) { start--; }
      return { start, end: attribute.endOffset, text: '' };
    }
    return { start: attribute.startOffset, end: attribute.endOffset, text: `style="${escaped}"` };
  }
  if (escaped === undefined) { return null; }
  // Insert before `>` or `/>`
  // NOTE A slash can be the end of an unquoted attribute value (e.g. `<img src=foo/>`)
  let position = startTag.endOffset - 1;
  const attributesEnd = Math.max(
    startTag.startOffset, ...Object.values(startTag.attrs ?? {}).map(attr => attr.endOffset)
  );
  if (text[position - 1] === '/' && position - 1 >= attributesEnd) { position--; }
  const attributeText = `style="${escaped}"`;
  return {
    start: position,
    end: position,
    text: /\s/.test(text[position - 1])
      ? attributeText + (text[position] === '/' ? ' ' : '')
      : ' ' + attributeText
  };
}
