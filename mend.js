// The second pass: repairs misread words, and lines up a model's cleaner reading with the
// words on the page, so highlights and page pictures stay in step. Pure functions.
// Extra word flag: 32 = small raised number (a footnote mark). w[6] keeps the first reading when a word was changed.
(function (root) {
const Core = typeof module !== 'undefined' ? require('./core.js') : root.Core;
const SMALL = new Set('of the in to and a is that it for with as on by at from his he was which be this are or an not have'.split(' '));
const PAIRS = [['rn', 'm'], ['m', 'rn'], ['cl', 'd'], ['li', 'h'], ['ii', 'u'], ['ii', 'n'], ['vv', 'w'], ['1', 'l'], ['1', 'i'], ['0', 'o'], ['5', 's'], ['@', 'a'], ['e', 'c'], ['c', 'e'], ['h', 'b'], ['b', 'h'], ['|', 'l'], ['|', 'i'], ['!', 'l'], ['!', 'i'], [']', 'l'], ['£', 'f'], ['8', 'g'], ['6', 'b'], ['tl', 'd'], ['nn', 'm'], ['u', 'n'], ['n', 'u'], ['f', 't'], ['t', 'f'], ['l', 'i'], ['i', 'l'], ['¢', 'c'], ['€', 'e'], ['$', 's'], ['np', 'd'], ['\\', 'l'], ['»', ''], ['¬', '']];
const BRIT = [[/our/, 'or'], [/is(e|ed|es|ing|ation|ations|er|ers)$/, 'iz$1'], [/ys(e|ed|es|ing)$/, 'yz$1'], [/tre(s|d)?$/, 'ter$1'], [/ll(ed|ing|er|ers)$/, 'l$1'], [/ae/, 'e'], [/oe/, 'e'], [/ence$/, 'ense'], [/ogue(s)?$/, 'og$1'], [/lment(s?)$/, 'llment$1'], [/ement(s?)$/, 'ment$1']];
const TWO = { t0: 'to', '0f': 'of', '1t': 'it', '1n': 'in', '1s': 'is', '0n': 'on', '0r': 'or', s0: 'so', n0: 'no', d0: 'do', '1f': 'if', '1T': 'It', '1I': 'II', lI: 'II', tbe: 'the', tlie: 'the', tne: 'the', aud: 'and', arid: 'and', bis: 'his', witli: 'with', wliich: 'which', wbich: 'which' };
const ROMAN = /^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i;
const cut = t => { const m = t.match(/^([^\p{L}\p{N}]*)([\s\S]*?)([^\p{L}\p{N}]*)$/u); return [m[1], m[2], m[3]]; };
const letters = s => s.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '');

class Mender {
  constructor(words) { this.dict = words instanceof Set ? words : new Set(words); this.vocab = new Map(); this.bad = new Set(); }
  learn(pages) { this.vocab = new Map(); for (const p of pages) if (p && p.w) for (const w of p.w) { const k = cut(w[0])[1].toLowerCase(); if (k) this.vocab.set(k, (this.vocab.get(k) || 0) + 1); }
    // a misreading made over and over isn't a word: “tbe” next to thousands of “the”
    this.bad = new Set(); for (const [k, n] of [...this.vocab]) if (n >= 2 && k.length > 2 && !this.inDict(k)) { const L = this.swapOnce(k); if (L.length && L[0][1] >= n * 6) this.bad.add(k); } }
  seen(k) { return this.vocab.get(k) || 0; }
  inDict(c) { const l = c.toLowerCase(); if (this.dict.has(c) || this.dict.has(l) || this.dict.has(l[0].toUpperCase() + l.slice(1))) return true; if (l.length < 5) return false; // British spellings
    for (const [a, b] of BRIT) if (a.test(l) && this.dict.has(l.replace(a, b))) return true; return false; }
  known(c, often = 3) { if (!c || /^\d+(st|nd|rd|th|s)?$/i.test(c) || /^[\d.,:\/–-]+$/.test(c) || ROMAN.test(c) || c.length === 1) return true; if (this.bad.has(c.toLowerCase())) return false; if (this.inDict(c) || this.seen(c.toLowerCase()) >= often) return true;
    const p = c.split(/[-–—\/.,…]|[’']/).filter(Boolean); return p.length > 1 && p.every(x => x.length < 3 || this.inDict(x) || this.seen(x.toLowerCase()) >= often); }
  odd(w) { const [a, c, z] = cut(w[0]); if (/[^\p{L}\p{N}\s.,;:!?'"“”‘’()\[\]—–\-…*&$%\/°§†‡•]/u.test(w[0])) return true; if (!c) return !/^([—–\-*•…&.]|[“”"'‘’.,;:!?()\[\]]{1,3})$/.test(w[0]); if (/\p{Ll}\p{Lu}/u.test(c) && !/^(Mc|Mac|De|Di|La|Le|Van)\p{Lu}/u.test(c)) return true; if (/\p{L}\d|\d\p{L}{3,}/u.test(c) && !/^\d+(st|nd|rd|th|s)$/i.test(c)) return !(/^\p{L}+[.,;:!?”’)]*\d{1,3}$/u.test(w[0])); return !this.known(c) && !/^\p{Lu}/u.test(c); }
  // share of words that look wrong, for one page
  mess(p) { if (!p || !p.w || p.w.length < 25) return 0; let n = 0; const ends = new Set((p.l || []).map(l => l[1] - 1)); for (let i = 0; i < p.w.length; i++) { const w = p.w[i]; if (w[5] & 32) continue; if (ends.has(i) && i + 1 < p.w.length && /\p{L}[-\u00ad]$/u.test(w[0])) { const a = cut(w[0])[1], b = cut(p.w[i + 1][0])[1]; if (!this.known(a + b) && !(this.known(a) && this.known(b)) && !/^\p{Lu}/u.test(a)) n++; i++; continue; } if (this.odd(w)) n++; } return n / p.w.length; }

  swapOnce(c) { // one or two typical misreadings away from a real word
    const low = c.toLowerCase(), out = new Map(), tryit = (s, d) => { for (const [a, b] of PAIRS) { let k = -1; while ((k = s.indexOf(a, k + 1)) >= 0) { const x = s.slice(0, k) + b + s.slice(k + a.length); if (x.length < 3 || x === low) continue; if (/^\p{L}+$/u.test(x) && this.inDict(x)) out.set(x, Math.max(out.get(x) || 0, this.seen(x) + (d ? 0 : .5))); else if (d < 1) tryit(x, d + 1); } } }; tryit(low, /[^\p{L}]/u.test(low) ? 0 : 1); return [...out].sort((a, b) => b[1] - a[1]); }
  like(c, model) { const up = (model.match(/\p{Lu}/gu) || []).length, lo = (model.match(/\p{Ll}/gu) || []).length; if (up > 2 && up > lo) return c.toUpperCase(); return /^\p{Lu}{2,}/u.test(model) && !/\p{Ll}/u.test(model) ? c.toUpperCase() : /^\p{Lu}/u.test(model) ? c[0].toUpperCase() + c.slice(1) : c; }

  // Quick repairs that need no model. Returns the new page, a map from old word places to new ones, and how many changed.
  quick(p, joined, scan = true) {
    if (p.fb) return null; this.scan = scan;
    const W = p.w, out = [], ends = new Set((p.l || []).map(l => l[1] - 1)); let n = 0; const put = (t, a, b, f = 0) => { out.push({ t, a, b, f }); }, fnCount = (p.b || []).filter(b => b.t === 'fn').length;
    for (let i = 0; i < W.length; i++) {
      const w = W[i]; let t = w[0]; this.tail = i > 0 && ends.has(i - 1) && /-$/.test(W[i - 1][0]); // second half of a word split by a line end
      if (w[5] & 32) { put(t, i, i + 1, 32); continue; }
      if (scan && this.tail && out.length && !(w[5] & 32)) { const last = out[out.length - 1], [a0, c0, z0] = cut(last.t), [a1, c1, z1] = cut(t); if (/^-$/.test(z0) && !a1 && /^[\p{L}\d]+$/u.test(c0 + c1) && /^[\p{Ll}\d]/u.test(c1) && (c0 + c1).length > 5 && !this.known(c0 + c1, 2) && !(this.known(c0) && this.known(c1))) { const L = this.swapOnce(c0 + c1); if (L.length && (!L[1] || L[0][1] >= Math.max(2, L[1][1] * 3))) { const g = L[0][0], q = c0.toLowerCase(), e = c1.toLowerCase(); if (g.startsWith(q)) { put(g.slice(q.length) + z1, i, i + 1); n++; continue; } if (g.endsWith(e)) { last.t = a0 + this.like(g.slice(0, -e.length), c0) + '-'; n++; } } } }
      if (scan && /^[“"‘']?[|\]!][’']?(m|ve|ll|d)?$/.test(t) && !(/^[!\]]/.test(t)) && W[i + 1] && !ends.has(i) && /^\p{Ll}/u.test(W[i + 1][0])) { put(t.replace(/[|\]!]/, 'I'), i, i + 1); n++; continue; } // “| have” is “I have”
      // T H E  H E R O  ->  THE HERO, using the gaps
      if (/^\p{L}$/u.test(t)) { let j = i; while (j < W.length && /^\p{L}[.,:]?$/u.test(W[j][0]) && !(j > i && ends.has(j - 1))) j++; if (j - i >= 4 && new Set(W.slice(i, j).map(x => x[0].toLowerCase())).size > 2) { const gaps = []; for (let k = i; k < j - 1; k++) gaps.push(W[k + 1][1] - W[k][1] - W[k][3]); const mid = Core.med(gaps); let s = i; for (let k = i; k < j; k++) if (k === j - 1 || gaps[k - i] > mid * 1.8 + 20) { put(W.slice(s, k + 1).map(x => x[0]).join(''), s, k + 1); s = k + 1; } n += 1; i = j - 1; continue; } }
      const lead = t.match(/^(.*?)([.·•_…]\s?){4,}/); if (lead || /^[.ceo…_«»0·\-—~=]{7,}$/i.test(t)) { const x = lead ? lead[1] : ''; n++; if (x) put(x, i, i + 1); else if (!out.length || out[out.length - 1].t !== '…') put('…', i, i + 1); continue; }
      if (scan && w[5] & 8 && !/[\p{L}\p{N}]/u.test(t) && !/^[—–\-*•&.,;:!?“”"’']$/.test(t)) { n++; continue; } // specks
      let x = t.replace(/^[‘'"“`]*["“][‘'"“`]*/, '“').replace(/^[‘'`]{2,}/, '“').replace(/[’'"”`]*["”][’'"”`]+(?=[.,;:!?]*$)|[’'"”`]+["”](?=[.,;:!?]*$)/, '”').replace(/(\p{L}[.,;!?]?)[’']{2,}$/u, '$1”');
      // a raised footnote number stuck to the end of a word
      const sup = x.match(/^(.*?\p{L}{2,}[.,;:!?)]?[”"’')]*)([\d°®©™¢§%!*?\/]{1,3})$/u), tail = sup && sup[2];
      if (scan && tail && (/^\d{1,3}$/.test(tail) ? /[.,;:!?”"’')]$/.test(sup[1]) || fnCount : /[°®©™¢§%]/.test(tail) || /\d/.test(tail))) { const g = cut(sup[1]); put(this.word(w, sup[1], i, ends) ?? sup[1], i, i + 1); const num = tail.replace(/\?/g, '2').replace(/!/g, '1').replace(/°/g, '0'); put(/^\d{1,3}$/.test(num) ? num : '*', i, i + 1, 32); n++; continue; }
      const y = this.word(w, x, i, ends); if (y !== undefined) x = y;
      const [a, c, z] = cut(x);
      // to gether -> together
      const nx = W[i + 1]; if (scan && nx && !z && !ends.has(i) && c.length > 1 && !(nx[5] & 32)) { const d = cut(nx[0]); if (!d[0] && d[1].length > 1 && /^\p{Ll}+$/u.test(d[1]) && (!this.known(c, 4) || !this.known(d[1], 4)) && this.inDict(c + d[1]) && (c + d[1]).length > 4) { put(a + c + d[1] + d[2], i, i + 2); n++; i++; continue; } }
      // ofthe -> of the, only in books that do this a lot
      if (joined && c.length > 4 && /^\p{L}+$/u.test(c) && !this.known(c, 3)) { const s = this.split(c); if (s) { put(a + s[0], i, i + 1); put(s[1] + z, i, i + 1); n++; continue; } }
      if (x !== t) n++; put(x, i, i + 1);
    }
    if (!n) return null;
    // the notes at the foot of the page say what the raised numbers should have been
    const marks = out.filter(o => o.f & 32), notes = (p.b || []).filter(b => b.t === 'fn').map(b => +(W[b.s][0].match(/^\D{0,2}(\d{1,3})/) || [])[1]).filter(Boolean); if (marks.length && marks.length === notes.length && notes.every((x, k) => !k || x > notes[k - 1])) marks.forEach((o, k) => { o.t = String(notes[k]); });
    const r = this.retoken(p, out);
    return { ...r, n };
  }
  word(w, x, i, ends) { const [a, c, z] = cut(x); if (this.scan && !this.tail && TWO[c] && (/\d/.test(c) || !this.dict.has(c) || this.seen(TWO[c]) > this.seen(c) * 200 && w[5] & 8)) return a + TWO[c] + z; if (!c || c.length < 3 || ends.has(i) && /-$/.test(z) || this.tail || !this.scan || (c.match(/\d/g) || []).length > 1) return; const weird = /[^\p{L}’'\-]/u.test(c), mixed = /\p{Ll}\p{Lu}/u.test(c) || /^\p{Lu}{2,}\p{Ll}+$/u.test(c);
    if (mixed && !weird && this.inDict(c.toLowerCase())) { const up = (c.match(/\p{Lu}/gu) || []).length; return a + (up > 1 && up >= c.length / 2 ? c.toUpperCase() : /^\p{Lu}/u.test(c) ? c[0] + c.slice(1).toLowerCase() : c.toLowerCase()) + z; }
    if (this.scan && /^[XVIl1|]{2,}$/.test(c) && /[XV]|I.*I/.test(c) && /[l1|]/.test(c)) return a + c.replace(/[l1|]/g, 'I') + z; const own = c.match(/^(.{3,})([’']s)$/u); if (own) { const x2 = this.word(w, own[1], i, ends); return x2 === undefined ? undefined : a + x2 + own[2] + z; }
    if (this.known(c, 2) && !weird || /^[\d.,:;\/–\-]+(ff?|[a-eDRn]|s|st|nd|rd|th)?$/u.test(c) || /[-–—\/]/.test(c)) return; if (!(w[5] & 8) && !weird && !mixed && /^\p{Lu}/u.test(c)) return; const L = this.swapOnce(c); if (!L.length) return; const [best, f] = L[0], next = L[1]; if (c.length < 5 && !/\d/.test(c) && f < 6) return; if (f >= 2 && (!next || f >= next[1] * 3) || !next && c.length > 4 && (w[5] & 8 || weird) || !next && c.length > 6 && !mixed && this.seen(c.toLowerCase()) < 2 && /^\p{Ll}/u.test(c)) return a + this.like(best, c) + z; }
  split(c) { const l = c.toLowerCase(); let best = null, top = 0; for (let k = 1; k < l.length; k++) { const a = l.slice(0, k), b = l.slice(k), A = SMALL.has(a), B = SMALL.has(b); if (!(A && (B || b.length > 2 && this.inDict(b)) || B && a.length > 2 && this.inDict(a))) continue; const s = Math.min(this.seen(a), 50) + Math.min(this.seen(b), 50) + (A && B ? 40 : 0); if (s > top) { top = s; best = [c.slice(0, k), c.slice(k)]; } } return top > 3 ? best : null; }
  sticky(pages) { let n = 0, all = 0; for (const p of pages) if (p && p.w) for (const w of p.w) { all++; const c = cut(w[0])[1]; if (c.length > 4 && /^\p{L}+$/u.test(c) && !this.known(c, 3) && this.split(c)) n++; } return n > 12 && n / all > .004; }

  // Build a page from new words. Each knows which old words it came from: [a, b)
  retoken(p, toks) {
    const W = p.w, line = new Int32Array(W.length).fill(-1); (p.l || []).forEach((l, k) => { for (let i = l[0]; i < l[1]; i++) line[i] = k; }); const w = [], of = [], map = new Int32Array(W.length + 1).fill(-1);
    for (let i = 0; i < toks.length; i++) { const t = toks[i]; if (t.b > t.a) { const mates = []; for (let j = i; j < toks.length && toks[j].a === t.a && toks[j].b === t.b; j++) mates.push(toks[j]); const row = W.slice(t.a, t.b).filter((_, k) => line[t.a + k] === line[t.a]), x0 = Math.min(...row.map(q => q[1])), x1 = Math.max(...row.map(q => q[1] + q[3])), y0 = Math.min(...row.map(q => q[2])), y1 = Math.max(...row.map(q => q[2] + q[4])), len = mates.reduce((s, m) => s + m.t.length, 0) || 1; let at = x0; const was = W.slice(t.a, t.b).map(q => q[6] ?? q[0]).join(' '), f0 = W[t.a][5];
        for (const m of mates) { const wd = Math.round((x1 - x0) * m.t.length / len), old = W[t.a], ch = mates.length > 1 || t.b - t.a > 1 || m.t !== old[0], r = [m.t, at, y0, wd, y1 - y0, (f0 & 3) | (m.f || 0) | (ch ? 0 : f0 & 28)]; if (ch ? was !== m.t : old[6] !== undefined) r[6] = was; for (let k = t.a; k < t.b; k++) if (map[k] < 0) map[k] = w.length; w.push(r); of.push(line[t.a]); at += wd; } i += mates.length - 1; }
      else { const q = w[w.length - 1]; w.push([t.t, q ? q[1] + q[3] : 0, q ? q[2] : 0, 40, q ? q[4] : 150, t.f || 0, '']); of.push(of.length ? of[of.length - 1] : 0); } }
    let nx = Math.max(0, w.length - 1); for (let k = W.length; k >= 0; k--) { if (map[k] < 0) map[k] = nx; else nx = map[k]; }
    const l = []; for (let i = 0; i < w.length; i++) { const s = i; while (i + 1 < w.length && of[i + 1] === of[s]) i++; const o = (p.l || [])[of[s]], z = Core.lineOf(w, s, i + 1); if (o) { z[2] = o[2]; z[3] = o[3]; z[4] = o[4]; z[5] = o[5]; z[6] = o[6]; } l.push(z); }
    const q = { ...p, w, l }; delete q.fb; return { page: q, map: Array.from(map) };
  }

  // Line up two readings of the same words. Returns pairs [oldFrom, oldTo, newFrom, newTo, likeness]
  align(A, B) {
    const n = A.length, m = B.length, a = A.map(letters), b = B.map(letters), G = -.42, memo = new Map(); const like = (x, y) => { if (x === y) return x ? 1 : .55; if (!x || !y) return 0; const L = Math.max(x.length, y.length); if (Math.abs(x.length - y.length) > Math.max(2, L * .5)) return 0; const k = x + '|' + y; let v = memo.get(k); if (v === undefined) { v = 1 - lev(x, y) / L; memo.set(k, v); } return v < .4 ? 0 : v; }; const val = s => s ? s * 2 - .6 : -2;
    const S = new Float32Array((n + 1) * (m + 1)), T = new Uint8Array((n + 1) * (m + 1)), w = m + 1; for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { if (!i && !j) continue; let best = -1e9, t = 0; const at = i * w + j, go = (v, k) => { if (v > best) { best = v; t = k; } }; if (i) go(S[at - w] + G, 2); if (j) go(S[at - 1] + G, 3);
      if (i && j) { go(S[at - w - 1] + val(like(a[i - 1], b[j - 1])), 1); if (i > 1) { const s = like(a[i - 2] + a[i - 1], b[j - 1]); if (s > .8) go(S[at - 2 * w - 1] + val(s) * 1.4, 4); } if (j > 1) { const s = like(a[i - 1], b[j - 2] + b[j - 1]); if (s > .8) go(S[at - w - 2] + val(s) * 1.4, 5); } } S[at] = best; T[at] = t; }
    const out = []; let i = n, j = m; while (i || j) { const t = T[i * w + j]; if (t === 1) { out.push([i - 1, i, j - 1, j, like(a[i - 1], b[j - 1])]); i--; j--; } else if (t === 2) { out.push([i - 1, i, j, j, 0]); i--; } else if (t === 3) { out.push([i, i, j - 1, j, 0]); j--; } else if (t === 4) { out.push([i - 2, i, j - 1, j, 1]); i -= 2; j--; } else { out.push([i - 1, i, j - 2, j, 1]); i--; j -= 2; } } return out.reverse();
  }
  // Take a model's reading of one page: [{ type, text, continues }]. Trust it only as far as it matches what is really there.
  weigh(p, blocks, force) {
    const kinds = { heading: 'h', paragraph: 'p', quote: 'q', verse: 'v', list: 'li', footnote: 'fn', caption: 'p', header: '', page_number: '', footer: '' }, B = [], marks = [];
    for (const k of blocks) { const T = kinds[k.type] ?? 'p', rows = T === 'v' ? String(k.text).split(/\n+/) : [String(k.text)]; rows.forEach((r, n) => { const t = r.replace(/\*\*?|__/g, '').split(/\s+/).filter(Boolean); if (!t.length) return; marks.push({ t: T, s: B.length, e: B.length + t.length, c: k.continues && !n ? 1 : 0 }); B.push(...t); }); }
    const hid = new Uint8Array(p.w.length).fill((p.b || []).length ? 1 : 0); for (const k of p.b || []) hid.fill(0, k.s, k.e); // running titles, page numbers and words inside pictures
    const old = p.w.map(w => w[0]), ok = p.w.map((w, i) => !hid[i] && !(w[5] & 8) && this.known(cut(w[0])[1], 2) && !this.odd(w)), pairs = this.align(old, B), toks = []; let same = 0, fixed = 0, kept = 0, add = 0, drop = 0, runA = 0, runD = 0, worstA = 0, worstD = 0; const from = new Int32Array(B.length + 1).fill(-1);
    for (const [a, b, c, d, s] of pairs) {
      if (b === a) { runA++; add++; worstA = Math.max(worstA, runA); if (force || runA) { for (let j = c; j < d; j++) { from[j] = toks.length; toks.push({ t: B[j], a, b, f: 0, extra: 1 }); } } continue; } runA = 0;
      if (d === c) { if (ok[a] && letters(old[a]).length > 1) { runD++; worstD = Math.max(worstD, runD); drop++; } if (hid[a] || p.w[a][5] & 32 || !force && ok[a] && letters(old[a]).length > 1) toks.push({ t: old[a], a, b, f: p.w[a][5] & 32, hid: hid[a] }); continue; } runD = 0;
      if (b - a === 1 && d - c === 1) { const o = old[a], x = B[c], eq = letters(o) === letters(x); let t = x; if (eq) same++; else if (!force && ok[a] && letters(o).length > 2) { t = o; kept++; same++; } else fixed++; from[c] = toks.length; toks.push({ t, a, b, f: p.w[a][5] & 32 }); }
      else { fixed++; for (let j = c; j < d; j++) { from[j] = toks.length; toks.push({ t: B[j], a, b, f: 0 }); } } }
    // a few stray extra words are fine; a run of them is the model making things up
    const real = p.w.filter((w, i) => ok[i]).length || 1, seen = pairs.filter(x => x[4] > .4).length, good = force || seen >= Math.max(B.length, real) * .78 && worstA < 7 && worstD < 9 && add < B.length * .09 + 4 && drop < real * .1 + 4; const r = this.retoken(p, toks), b = [], grow = (k, to) => { while (k.e < to && !toks[k.e].hid) k.e++; }; let last = 0;
    for (const k of marks) { let s = -1, e = -1; for (let j = k.s; j < k.e; j++) if (from[j] >= 0) { if (s < 0) s = from[j]; e = from[j]; } if (s < 0) continue; const n = { t: k.t, s: Math.max(last, s), e: e + 1, c: k.c }; if (n.e <= n.s) continue; if (b.length && last) grow(b[b.length - 1], n.s); b.push(n); last = n.e; }
    if (b.length) grow(b[b.length - 1], toks.length); r.page.fb = b.filter(x => x.t).map(x => x.c ? x : { t: x.t, s: x.s, e: x.e }); return { ...r, ok: !!good, stats: { same, fixed, kept, add, drop, worstA, worstD, cover: +(seen / Math.max(B.length, real)).toFixed(2) } };
  }
  // Where each old word went, from two readings of the same page
  track(A, B) { const map = new Int32Array(A.length + 1).fill(-1); for (const [a, b, c, d] of this.align(A, B)) for (let k = a; k < b; k++) map[k] = Math.min(c, Math.max(0, B.length - 1)); let nx = Math.max(0, B.length - 1); for (let k = A.length; k >= 0; k--) map[k] < 0 ? map[k] = nx : nx = map[k]; return Array.from(map); }
  // How much a page needs help: odd words, paragraphs broken mid-sentence, headings that aren't
  rough(p) { if (!p.w || p.w.length < 25 || p.pg) return 0; let n = this.mess(p) * 100, unsure = p.w.filter(w => w[5] & 8).length / p.w.length; const B = (p.b || []).filter(b => b.t !== 'img' && b.t !== 'fn' && b.e > b.s); B.forEach((b, i) => { const q = B[i - 1], a = p.w[b.s][0]; if (b.t === 'h' && (b.e - b.s > 14 || /^\p{Ll}/u.test(a))) n += .9; if (q && q.t !== 'h' && b.t !== 'h' && !b.c && /^\p{Ll}/u.test(a) && !/[.!?:;”"’')]$/.test(p.w[q.e - 1][0])) n += .9; if (b.e - b.s < 3 && b.t === 'p') n += .4; }); return n + Math.max(0, unsure - .03) * 20; }
  // Change words by hand: words s..e-1 become the given text
  splice(p, s, e, text) { const t = text.split(/\s+/).filter(Boolean), toks = p.w.map((w, i) => ({ t: w[0], a: i, b: i + 1, f: w[5] & 32 })), one = t.length === e - s; const add = one ? t.map((x, k) => ({ t: x, a: s + k, b: s + k + 1, f: 0 })) : t.map(x => ({ t: x, a: s, b: e, f: 0 })); const r = this.retoken(p, [...toks.slice(0, s), ...add, ...toks.slice(e)]), at = i => i >= p.w.length ? r.page.w.length : r.map[i], b = p.fb || p.b || []; r.page.fb = b.map(k => ({ ...k, s: at(k.s), e: k.e === k.s ? at(k.s) : at(k.e) })).filter(k => k.t === 'img' || k.t === 'pg' || k.e > k.s); return r; }
}
function lev(a, b) { const n = b.length; let p = Array.from({ length: n + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let d = p[0]; p[0] = i; for (let j = 1; j <= n; j++) { const t = p[j]; p[j] = Math.min(p[j] + 1, p[j - 1] + 1, d + (a[i - 1] === b[j - 1] ? 0 : 1)); d = t; } } return p[n]; }
if (typeof module !== 'undefined') module.exports = { Mender, cut, letters }; else { root.Mender = Mender; root.MendCut = cut; root.MendLetters = letters; }
})(typeof self !== 'undefined' ? self : this);
