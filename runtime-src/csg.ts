// Parser for the text OpenSCAD writes with `--export-format=csg`: nested `name(args) { children }`.

export interface CsgNode {
  name: string;
  /** Named arguments by key; positional ones are keyed "0", "1", ... */
  args: Record<string, CsgValue>;
  children: CsgNode[];
}
export type CsgValue = number | string | boolean | null | CsgValue[];

export function parseCsg(text: string): CsgNode[] {
  let i = 0;
  const length = text.length;

  const fail = (what: string): never => {
    throw new Error(`CSG parse error at ${i}: expected ${what}, found "${text.slice(i, i + 20)}"`);
  };
  const skip = () => {
    while (i < length) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else if (c === 47 && text.charCodeAt(i + 1) === 47) while (i < length && text.charCodeAt(i) !== 10) i++;
      else break;
    }
  };
  const ident = /[A-Za-z_$][\w$]*/y;
  const number = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;

  function parseValue(): CsgValue {
    skip();
    const c = text[i];
    if (c === "[") {
      i++;
      const items: CsgValue[] = [];
      for (;;) {
        skip();
        if (text[i] === "]") {
          i++;
          return items;
        }
        items.push(parseValue());
        skip();
        if (text[i] === ",") i++;
        else if (text[i] === ":") i++; // ranges [a : b : c] are kept as plain lists
      }
    }
    if (c === '"') {
      i++;
      let out = "";
      while (i < length && text[i] !== '"') {
        if (text[i] === "\\") i++;
        out += text[i++];
      }
      i++;
      return out;
    }
    number.lastIndex = i;
    const n = number.exec(text);
    if (n) {
      i = number.lastIndex;
      return Number(n[0]);
    }
    ident.lastIndex = i;
    const word = ident.exec(text);
    if (!word) return fail("a value");
    i = ident.lastIndex;
    switch (word[0]) {
      case "true":
        return true;
      case "false":
        return false;
      case "inf":
        return Infinity;
      case "nan":
        return NaN;
      default:
        return null; // undef and anything unknown
    }
  }

  function parseNode(): CsgNode {
    skip();
    ident.lastIndex = i;
    const match = ident.exec(text);
    if (!match) return fail("a node name");
    i = ident.lastIndex;
    skip();
    if (text[i] !== "(") fail("(");
    i++;
    const args: Record<string, CsgValue> = {};
    let position = 0;
    for (;;) {
      skip();
      if (text[i] === ")") {
        i++;
        break;
      }
      const key = /^([A-Za-z_$][\w$]*)\s*=(?!=)/.exec(text.slice(i, i + 64));
      if (key) {
        i += key[0].length;
        args[key[1]!] = parseValue();
      } else {
        args[String(position++)] = parseValue();
      }
      skip();
      if (text[i] === ",") i++;
    }
    skip();
    let children: CsgNode[] = [];
    if (text[i] === "{") {
      i++;
      children = parseNodes();
      if (text[i] !== "}") fail("}");
      i++;
    } else if (text[i] === ";") {
      i++;
    } else fail("{ or ;");
    return { name: match[0], args, children };
  }

  function parseNodes(): CsgNode[] {
    const nodes: CsgNode[] = [];
    for (;;) {
      skip();
      if (i >= length || text[i] === "}") return nodes;
      nodes.push(parseNode());
    }
  }

  return parseNodes();
}
