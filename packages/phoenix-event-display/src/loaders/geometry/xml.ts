/**
 * A small, dependency-free XML reader for geometry files (GDML).
 *
 * GDML is plain XML: elements, attributes, comments and the odd text node.
 * Parsing it here instead of with the browser's DOMParser keeps the
 * geometry loaders usable in Jest (node), web workers and the browser alike,
 * and lets us keep comments - PIONEER's geometry builder writes the geometry
 * SHA1 and the ATAR box into trailing comments.
 */
export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  text: string;
}

export interface XmlDocument {
  root: XmlElement;
  comments: string[];
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(value: string): string {
  if (value.indexOf('&') < 0) {
    return value;
  }
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      return String.fromCodePoint(code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10));
    }
    return ENTITIES[code] ?? whole;
  });
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

/** Parses an XML string. Throws on unbalanced tags. */
export function parseXml(text: string): XmlDocument {
  const top: XmlElement = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlElement[] = [top];
  const comments: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      break;
    }
    if (lt > i) {
      const chunk = text.slice(i, lt);
      if (chunk.trim()) {
        stack[stack.length - 1].text += decode(chunk);
      }
    }
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      if (end < 0) {
        throw new Error('XML: unterminated comment');
      }
      comments.push(text.slice(lt + 4, end));
      i = end + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      stack[stack.length - 1].text += text.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    if (text[lt + 1] === '?' || text[lt + 1] === '!') {
      // <?xml ...?> declaration or <!DOCTYPE ...> (entity declarations are not expanded).
      const end = text[lt + 1] === '?' ? text.indexOf('?>', lt) + 2 : skipDoctype(text, lt);
      i = end;
      continue;
    }
    const gt = findTagEnd(text, lt);
    if (text[lt + 1] === '/') {
      const name = text.slice(lt + 2, gt).trim();
      const open = stack.pop();
      if (!open || open.name !== name) {
        throw new Error(`XML: </${name}> does not close <${open?.name}>`);
      }
      i = gt + 1;
      continue;
    }
    const selfClosing = text[gt - 1] === '/';
    const body = text.slice(lt + 1, selfClosing ? gt - 1 : gt);
    const nameEnd = body.search(/[\s/]|$/);
    const element: XmlElement = { name: body.slice(0, nameEnd), attrs: {}, children: [], text: '' };
    ATTR.lastIndex = nameEnd;
    let m: RegExpExecArray | null;
    while ((m = ATTR.exec(body))) {
      element.attrs[m[1]] = decode(m[3] ?? m[4] ?? '');
    }
    stack[stack.length - 1].children.push(element);
    if (!selfClosing) {
      stack.push(element);
    }
    i = gt + 1;
  }
  if (stack.length !== 1) {
    throw new Error(`XML: <${stack[stack.length - 1].name}> is never closed`);
  }
  const root = top.children[0];
  if (!root) {
    throw new Error('XML: no root element');
  }
  return { root, comments };
}

function findTagEnd(text: string, from: number): number {
  let quote = '';
  for (let j = from + 1; j < text.length; j++) {
    const c = text[j];
    if (quote) {
      if (c === quote) {
        quote = '';
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      return j;
    }
  }
  throw new Error('XML: unterminated tag');
}

function skipDoctype(text: string, from: number): number {
  let depth = 0;
  for (let j = from; j < text.length; j++) {
    if (text[j] === '[') depth++;
    else if (text[j] === ']') depth--;
    else if (text[j] === '>' && depth === 0) return j + 1;
  }
  return text.length;
}

/** Children of `element` with the given tag name. */
export function childrenNamed(element: XmlElement, name: string): XmlElement[] {
  return element.children.filter((child) => child.name === name);
}

/** First child of `element` with the given tag name. */
export function childNamed(element: XmlElement, name: string): XmlElement | undefined {
  return element.children.find((child) => child.name === name);
}
