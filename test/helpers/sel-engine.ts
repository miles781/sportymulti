// test/helpers/sel-engine.ts — selector engine ported from legacy dom.js
// (parseSel/attrMatch/matchComplex/matchPart/matchGroup/parseOne), typed.
// Supports the subset the shim uses: tag, tag#id, [attr], [attr=val],
// [attr*=val i], :not(...), :nth-of-type is NOT needed (emulated elements
// are matched by identity when the shim path is unique) — but kept in
// matchers via children order where practical.

export function parseSel(sel: string): string[] {
  return sel.split(',').map((s) => s.trim()).filter(Boolean);
}

export function attrMatch(el: { attrs: Record<string, string>; tagName: string }, clause: string): boolean {
  let body = clause;
  if (/\s+i\]$/.test(body)) body = body.replace(/\s+i\]$/, ']');
  const m = body.match(/^\[([a-zA-Z-]+)(?:([\*\^$]?=)(".*?"|'.*?'|[^\]]*))?\]$/);
  if (!m) return false;
  const attr = m[1]!.toLowerCase();
  const op = m[2] || '';
  let val = m[3];
  if (val !== undefined) val = val.replace(/^['"]|['"]$/g, '');
  // the shim always uses the i flag; lowercase compare
  const actual = el.attrs[attr] !== undefined ? String(el.attrs[attr])
    : attr === 'id' ? (el.attrs.id ?? '')
    : attr === 'type' ? (el.attrs.type ?? (el.tagName === 'INPUT' ? 'text' : ''))
    : '';
  if (attr === 'maxlength') {
    const ml = el.attrs.maxlength !== undefined ? String(el.attrs.maxlength) : '';
    if (op === '=') return ml === val;
    return ml !== '';
  }
  if (op === '') return actual !== '' && actual !== undefined;
  if (op === '=') return actual.toLowerCase() === val!.toLowerCase();
  if (op === '*=') return actual.toLowerCase().includes(val!.toLowerCase());
  return false;
}

interface Part { tag: string; id: string; clauses: { type: 'attr' | 'not'; raw?: string; inner?: string }[] }
type SelEl = {
  tagName: string;
  id?: string;
  attrs: Record<string, string>;
  parentElement: SelEl | null;
  children: SelEl[];
};

export function matchComplex(el: SelEl, parts: Part[]): boolean {
  const last = parts[parts.length - 1]!;
  if (!matchPart(el, last)) return false;
  if (parts.length === 1) return true;
  let node = el.parentElement;
  for (let i = parts.length - 2; i >= 0; i--) {
    let found = false;
    while (node) {
      if (matchPart(node, parts[i]!)) { found = true; break; }
      node = node.parentElement;
    }
    if (!found) return false;
    node = node.parentElement;
  }
  return true;
}

export function matchPart(el: SelEl, part: Part): boolean {
  if (part.tag && part.tag !== '*' && el.tagName.toLowerCase() !== part.tag) return false;
  if (part.id && (el.attrs.id ?? '') !== part.id) return false;
  for (const c of part.clauses) {
    if (c.type === 'attr') { if (!attrMatch(el as never, c.raw!)) return false; }
    else if (c.type === 'not') { if (matchGroup(el, c.inner!)) return false; }
  }
  return true;
}

export function matchGroup(el: SelEl, sel: string): boolean {
  return parseSel(sel).some((one) => matchComplex(el, parseOne(one)));
}

export function parseOne(sel: string): Part[] {
  const tokens: { part: string }[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i]!;
    if (c === '[') depth++;
    else if (c === ']') depth = Math.max(0, depth - 1);
    if (depth === 0 && (c === ' ' || c === '>')) {
      if (cur) tokens.push({ part: cur });
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur) tokens.push({ part: cur });
  return tokens.map((tok) => {
    const part: Part = { tag: '*', id: '', clauses: [] };
    let rest = tok.part;
    const tagM = rest.match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
    if (tagM) { part.tag = tagM[1]!.toLowerCase(); rest = rest.slice(tagM[1]!.length); }
    const idM = rest.match(/^#([A-Za-z][\w-]*)/);
    if (idM) { part.id = idM[1]!; rest = rest.slice(idM[0].length); }
    let idx = 0;
    while (idx < rest.length) {
      if (rest[idx] === '[') {
        const end = rest.indexOf(']', idx);
        if (end < 0) break;
        part.clauses.push({ type: 'attr', raw: rest.slice(idx, end + 1) });
        idx = end + 1;
      } else if (rest.startsWith(':not(', idx)) {
        const depthEnd = findBalanced(rest, idx + 5);
        part.clauses.push({ type: 'not', inner: rest.slice(idx + 5, depthEnd) });
        idx = depthEnd + 1;
      } else {
        idx++;
      }
    }
    return part;
  });
}

function findBalanced(s: string, start: number): number {
  let depth = 1;
  for (let i = start; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') { depth--; if (depth === 0) return i; }
  }
  return s.length;
}
