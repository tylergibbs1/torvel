/**
 * A small XML reader and writer for XMILE files: elements, attributes, text, CDATA,
 * comments, processing instructions and the five predefined entities plus numeric
 * character references. No DTDs or external entities, so a file cannot make the
 * reader fetch anything or expand without bound.
 */

export interface XmlElement {
  /** Local name, namespace prefix dropped. */
  readonly name: string;
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: readonly XmlElement[];
  /** Concatenated text directly inside this element. */
  readonly text: string;
}

export class XmlError extends Error {
  override readonly name = "XmlError";
}

const ENTITIES: Readonly<Record<string, string>> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, ref: string) => {
    if (ref.startsWith("#x")) return String.fromCodePoint(Number.parseInt(ref.slice(2), 16));
    if (ref.startsWith("#")) return String.fromCodePoint(Number.parseInt(ref.slice(1), 10));
    const v = ENTITIES[ref];
    if (v === undefined) throw new XmlError(`unknown entity ${whole}`);
    return v;
  });
}

const localName = (qname: string) => qname.slice(qname.indexOf(":") + 1);

/** Parses a document and returns its root element. */
export function parseXml(src: string): XmlElement {
  let i = 0;
  const fail = (what: string): never => {
    const line = src.slice(0, i).split("\n").length;
    throw new XmlError(`${what} (line ${line})`);
  };
  const skipMisc = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i] as string)) i++;
      if (src.startsWith("<?", i)) {
        const end = src.indexOf("?>", i);
        if (end < 0) fail("unclosed <?");
        i = end + 2;
      } else if (src.startsWith("<!--", i)) {
        const end = src.indexOf("-->", i);
        if (end < 0) fail("unclosed comment");
        i = end + 3;
      } else if (src.startsWith("<!DOCTYPE", i) || src.startsWith("<!ENTITY", i)) {
        fail("DTDs are not supported");
      } else return;
    }
  };
  const element = (): XmlElement => {
    const open = /^<([A-Za-z_][\w.:-]*)/.exec(src.slice(i, i + 200));
    if (!open) return fail("expected an element");
    const name = localName(open[1] as string);
    i += open[0].length;
    const attrs: Record<string, string> = {};
    for (;;) {
      while (/\s/.test(src[i] ?? "")) i++;
      if (src.startsWith("/>", i)) {
        i += 2;
        return { name, attrs, children: [], text: "" };
      }
      if (src[i] === ">") {
        i++;
        break;
      }
      const attr = /^([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/.exec(src.slice(i, i + 4096));
      if (!attr) return fail(`bad attribute in <${name}>`);
      attrs[localName(attr[1] as string)] = decode(attr[3] ?? attr[4] ?? "");
      i += attr[0].length;
    }
    const children: XmlElement[] = [];
    let text = "";
    for (;;) {
      if (i >= src.length) return fail(`<${name}> is never closed`);
      if (src.startsWith("</", i)) {
        const close = /^<\/([A-Za-z_][\w.:-]*)\s*>/.exec(src.slice(i, i + 200));
        if (!close || localName(close[1] as string) !== name) return fail(`expected </${name}>`);
        i += close[0].length;
        return { name, attrs, children, text };
      }
      if (src.startsWith("<![CDATA[", i)) {
        const end = src.indexOf("]]>", i);
        if (end < 0) return fail("unclosed CDATA");
        text += src.slice(i + 9, end);
        i = end + 3;
      } else if (src.startsWith("<!--", i) || src.startsWith("<?", i)) {
        skipMisc();
      } else if (src[i] === "<") {
        children.push(element());
      } else {
        const end = src.indexOf("<", i);
        text += decode(src.slice(i, end < 0 ? src.length : end));
        i = end < 0 ? src.length : end;
      }
    }
  };
  skipMisc();
  const root = element();
  skipMisc();
  if (i < src.length) fail("text after the root element");
  return root;
}

export function child(e: XmlElement, name: string): XmlElement | undefined {
  return e.children.find((c) => c.name === name);
}

export function childrenNamed(e: XmlElement, name: string): XmlElement[] {
  return e.children.filter((c) => c.name === name);
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
