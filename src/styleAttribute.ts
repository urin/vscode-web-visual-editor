import type { Token } from 'parse5';

export interface TextEdit {
  start: number;
  end: number;
  text: string;
}

// Text edit that sets the properties in the style attribute of a start tag, keeping the rest
// of the attribute as written. Returns null if nothing changes.
export function styleAttributeEdit(
  text: string, startTag: Token.LocationWithAttributes, properties: Record<string, string>
): TextEdit | null {
  const attribute = startTag.attrs?.style;
  if (!attribute) {
    const declarations = Object.entries(properties).map(([name, value]) => `${name}: ${value};`);
    return declarations.length === 0
      ? null
      : insertedAttribute(text, startTag, `style="${escape(declarations.join(' '), '"')}"`);
  }
  // Split the attribute into the name part (e.g. `style="`), the value and the closing quote
  const written = text.slice(attribute.startOffset, attribute.endOffset);
  // NOTE An attribute without a value (e.g. `<div style>`) has no `=`
  const [, head, quote, value] = written.match(/^([^=]*=\s*(["']?))([\s\S]*?)\2$/)
    ?? [written, `${written}="`, '"', ''];
  let updated = value;
  Object.entries(properties).forEach(([name, newValue]) => {
    updated = setDeclaration(updated, name, escape(newValue, quote || '"'));
  });
  if (updated === value) { return null; }
  // NOTE Quote an unquoted value since the declarations may contain whitespace now.
  // An unquoted value has no quotes to escape.
  const attributeText = quote || !/[\s"'=<>`]/.test(updated)
    ? head + updated + quote
    : `${head}"${updated}"`;
  return { start: attribute.startOffset, end: attribute.endOffset, text: attributeText };
}

function escape(value: string, quote: string) {
  return value.replace(/&/g, '&amp;').replace(quote === '"' ? /"/g : /'/g, quote === '"' ? '&quot;' : '&#39;');
}

// Set the value of the last declaration of the property in the declarations as written in an
// attribute value, or append a declaration if there is none
function setDeclaration(declarations: string, name: string, value: string) {
  const { parts, separators } = splitDeclarations(declarations);
  const join = () => parts.map((part, i) => part + (separators[i] ?? '')).join('');
  for (let i = parts.length - 1; i >= 0; i--) {
    const match = parts[i].match(/^(\s*([^:]*?)\s*:\s*)([\s\S]*?)(\s*(?:!\s*important)?\s*)$/i);
    if (match && match[2].toLowerCase() === name.toLowerCase()) {
      if (match[3] === value) { return declarations; }
      parts[i] = match[1] + value + match[4];
      return join();
    }
  }
  if (declarations.trim() === '') { return `${name}: ${value}`; }
  // Append after a semicolon, keeping whether the declarations end with one
  return parts.at(-1)!.trim() === ''
    ? `${declarations.trimEnd()} ${name}: ${value};`
    : `${declarations.trimEnd()}; ${name}: ${value}`;
}

const referencedCharacters: Record<string, string> = {
  '&quot;': '"', '&#34;': '"', '&#x22;': '"',
  '&apos;': '\'', '&#39;': '\'', '&#x27;': '\'',
  '&semi;': ';', '&#59;': ';', '&#x3b;': ';'
};

// Split declarations at semicolons except those in strings and parentheses, treating character
// references such as `&quot;` as the characters they refer to. Returns the declarations and the
// separators between them as written.
function splitDeclarations(declarations: string) {
  const parts: string[] = [];
  const separators: string[] = [];
  let start = 0;
  let quote = '';
  let depth = 0;
  for (let i = 0; i < declarations.length; i++) {
    const reference = declarations.slice(i).match(/^&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i)?.[0];
    const c = reference ? referencedCharacters[reference.toLowerCase()] ?? '' : declarations[i];
    const length = reference?.length ?? 1;
    if (quote) {
      if (c === quote) { quote = ''; }
    } else if (c === '"' || c === '\'') {
      quote = c;
    } else if (c === '(') {
      depth++;
    } else if (c === ')') {
      depth = Math.max(0, depth - 1);
    } else if (c === ';' && depth === 0) {
      parts.push(declarations.slice(start, i));
      separators.push(declarations.slice(i, i + length));
      start = i + length;
    }
    i += length - 1;
  }
  parts.push(declarations.slice(start));
  return { parts, separators };
}

// Text edit that inserts an attribute before `>` or `/>` of a start tag
function insertedAttribute(text: string, startTag: Token.LocationWithAttributes, attributeText: string) {
  // NOTE A slash can be the end of an unquoted attribute value (e.g. `<img src=foo/>`)
  let position = startTag.endOffset - 1;
  const attributesEnd = Math.max(
    startTag.startOffset, ...Object.values(startTag.attrs ?? {}).map(attr => attr.endOffset)
  );
  if (text[position - 1] === '/' && position - 1 >= attributesEnd) { position--; }
  return {
    start: position,
    end: position,
    text: /\s/.test(text[position - 1])
      ? attributeText + (text[position] === '/' ? ' ' : '')
      : ' ' + attributeText
  };
}
