// Text engine: pure functions, no page access. Turns words with positions into
// paragraphs, headings and footnotes, and handles citations and merging.
// A page is { w:[[text,x,y,w,h,flags]], l:[[s,e,x0,y0,x1,y1,h]], im:[{x,y,w,h,src}], b:[blocks] }
// Positions run 0..10000 across the page. Word flags: 1 bold, 2 italic, 4 joins the next word, 8 unsure, 16 drop my end hyphen.
// A block is { t:'p'|'h'|'fn'|'li'|'img', s, e, c } where c = 1 means it carries on from the page before.
(function (root) {
const N = 10000;
const med = a => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); return b[b.length >> 1]; };

function lineOf(words, s, e) {
  let x0 = N, y0 = N, x1 = 0, y1 = 0; const hs = [];
  for (let i = s; i < e; i++) { const w = words[i]; x0 = Math.min(x0, w[1]); y0 = Math.min(y0, w[2]); x1 = Math.max(x1, w[1] + w[3]); y1 = Math.max(y1, w[2] + w[4]); hs.push(w[4]); }
  return [s, e, x0, y0, x1, y1, med(hs)];
}

// Tesseract's table of words -> page
function fromTsv(tsv) {
  const words = [], lines = []; let W = 1, H = 1, key = null, s = 0;
  const close = () => { if (words.length > s) lines.push(lineOf(words, s, words.length)); s = words.length; };
  for (const row of tsv.split('\n').slice(1)) {
    const c = row.split('\t'); if (c.length < 12) continue;
    if (c[0] === '1') { W = +c[8]; H = +c[9]; continue; }
    if (c[0] !== '5') continue;
    const t = c.slice(11).join('\t').trim(); if (!t) continue;
    const conf = +c[10]; if (conf < 25 && !/[A-Za-z0-9\u00c0-\uffff]/.test(t)) continue;
    const k = c[2] + '.' + c[3] + '.' + c[4]; if (k !== key) { close(); key = k; }
    words.push([t, Math.round(c[6] / W * N), Math.round(c[7] / H * N), Math.round(c[8] / W * N), Math.round(c[9] / H * N), conf < 60 ? 8 : 0]);
  }
  close();
  // a line's real text height: whole line box, steadier than single words
  for (const l of lines) l[6] = l[5] - l[3];
  return { w: words, l: lines, im: [], ocr: 1 };
}

// Tables of ticks and numbers read badly as text: find them so the app can keep a picture instead
function tables(p) {
  const out = [], tiny = l => { const w = p.w.slice(l[0], l[1]).map(x => x[0].length); return w.filter(n => n <= 2).length / w.length >= .6; };
  for (let i = 0; i < p.l.length; i++) { if (!tiny(p.l[i])) continue; let j = i, miss = 0, n = 0; for (let k = i; k < p.l.length && miss < 2; k++) if (tiny(p.l[k])) { j = k; miss = 0; n++; } else miss++;
    if (n >= 4) { let a = i; while (a > 0 && i - a < 5 && p.l[a - 1][4] - p.l[a - 1][2] < 7000 && !/[.!?]$/.test(lineText(p, p.l[a - 1]))) a--; const g = p.l.slice(a, j + 1); const y0 = Math.min(...g.map(l => l[3])) - 60, y1 = Math.max(...g.map(l => l[5])) + 60, x0 = Math.min(...g.map(l => l[2])) - 100, x1 = Math.max(...g.map(l => l[4])) + 100; out.push({ x: Math.max(0, x0), y: Math.max(0, y0), w: Math.min(N, x1) - Math.max(0, x0), h: Math.min(N, y1) - Math.max(0, y0) }); }
    i = j; }
  return out;
}
// Did recognition mostly fail here (a picture, a blank with show-through)?
const unreadable = p => p.w.length < 8 || p.w.filter(w => w[5] & 8).length / p.w.length > .3;

// pdf.js text items -> page
function fromPdf(items, vt, W, H) {
  const words = [], lines = []; let s = 0, base = null, lastX = 0, open = false;
  const close = () => { if (words.length > s) lines.push(lineOf(words, s, words.length)); s = words.length; open = false; };
  for (const it of items) {
    const m = it.transform, a = vt[0] * m[0] + vt[2] * m[1], b = vt[1] * m[0] + vt[3] * m[1];
    if (it.str && it.str.trim() && Math.abs(b) < Math.abs(a) * .3 + .01) {
      const fh = Math.hypot(vt[0] * m[2] + vt[2] * m[3], vt[1] * m[2] + vt[3] * m[3]);
      const x = vt[0] * m[4] + vt[2] * m[5] + vt[4], y = vt[1] * m[4] + vt[3] * m[5] + vt[5];
      if (base !== null && (Math.abs(y - base) > fh * .6 || x < lastX - fh * 1.5)) close();
      if (base === null || Math.abs(y - base) > fh * .25 || !words.length || s === words.length) base = y;
      const total = it.width * Math.abs(vt[0]) || fh * it.str.length * .5, cw = total / it.str.length;
      let pos = 0;
      for (const part of it.str.split(/(\s+)/)) {
        if (!part) continue;
        if (/^\s+$/.test(part)) { open = false; pos += part.length; continue; }
        const px = x + pos * cw, pw = part.length * cw; pos += part.length;
        const last = words[words.length - 1];
        if (last && words.length > s && /^\d{1,3}$/.test(part) && Math.round(fh / H * N) < last[4] * .8 && y < base - fh * .12 && /[\p{L}.,;:!?”"’')]$/u.test(last[0])) { words.push([part, Math.round(px / W * N), Math.round((y - fh * .8) / H * N), Math.round(pw / W * N), Math.round(fh / H * N), 32]); lastX = px + pw; open = false; continue; } // a raised footnote number
        if (open && last && words.length > s && px - lastX < fh * .18) { last[0] += part; last[3] = Math.round(px / W * N + pw / W * N - last[1]); }
        else words.push([part, Math.round(px / W * N), Math.round((y - fh * .8) / H * N), Math.round(pw / W * N), Math.round(fh / H * N), 0]);
        lastX = px + pw; open = true;
      }
    } else if (it.str) open = false;
    if (it.hasEOL) { close(); base = null; }
  }
  close();
  return { w: words, l: lines, im: [] };
}

const lineText = (p, l) => p.w.slice(l[0], l[1]).filter(w => !(w[5] & 32)).map(w => w[0]).join(' ');
const norm = s => s.toLowerCase().replace(/[^a-z]/g, '');
function alike(a, b) { // share of two-letter pairs in common
  if (a.length < 4 || b.length < 4) return a === b && a ? 1 : 0;
  const m = new Map(); for (let i = 0; i < a.length - 1; i++) { const k = a.substr(i, 2); m.set(k, (m.get(k) || 0) + 1); }
  let n = 0; for (let i = 0; i < b.length - 1; i++) { const k = b.substr(i, 2), c = m.get(k); if (c) { n++; m.set(k, c - 1); } }
  return 2 * n / (a.length + b.length - 2);
}
const edgeNums = t => { const o = []; let m; if (m = t.match(/^[^\w]*(\d{1,4})(?=\D|$)/)) o.push(+m[1]); if (m = t.match(/(?:^|\D)(\d{1,4})[^\w]*$/)) o.push(+m[1]); return o; };

// Works out headers, printed page numbers, paragraphs, headings and footnotes for the whole book.
function layout(pages) {
  const N_ = pages.length, has = p => p && p.l && p.l.length;
  const edges = pages.map(p => has(p) ? [p.l[0], p.l[p.l.length - 1]] : null);
  const votes = new Map();
  edges.forEach((e, i) => { if (!e) return; const seen = new Set();
    for (const l of e) if (l[1] - l[0] < 14) for (const n of edgeNums(lineText(pages[i], l))) seen.add(i + 1 - n);
    for (const d of seen) votes.set(d, (votes.get(d) || 0) + 1); });
  let offset = null, best = 0; for (const [d, c] of votes) if (c > best) { best = c; offset = d; }
  if (best < Math.max(4, edges.filter(Boolean).length * .25)) offset = null;
  const top = pages.map(p => has(p) ? norm(lineText(p, p.l[0])) : ''), bot = pages.map(p => has(p) ? norm(lineText(p, p.l[p.l.length - 1])) : '');
  const repeats = (arr, i) => { let n = 0; if (arr[i].length < 4) return false; for (let d = 1; d <= 6; d++) { if (arr[i - d] && alike(arr[i], arr[i - d]) > .7) n++; if (arr[i + d] && alike(arr[i], arr[i + d]) > .7) n++; } return n >= 1; };
  const isEdge = (i, l, arr) => { const p = pages[i], t = lineText(p, l); if (l[1] - l[0] > 14) return false;
    if (/^[^\w]*(\d{1,4}|[ivxlc]{1,7})[^\w]*$/i.test(t)) return true;
    if (offset !== null && edgeNums(t).includes(i + 1 - offset)) return true;
    return repeats(arr, i); };
  const bodyH = med(pages.filter(has).flatMap(p => p.l.filter(l => l[1] - l[0] > 5).map(l => l[6]))) || 200;
  const vocab = new Set(), hyph = new Set();
  for (const p of pages) if (has(p)) for (const l of p.l) for (let i = l[0]; i < l[1]; i++) { const t = p.w[i][0].toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''); if (i === l[1] - 1 && /-$/.test(p.w[i][0])) continue; vocab.add(t); if (t.includes('-')) hyph.add(t); }
  const joinHyphen = (a, b) => { const A = a[0], B = b[0]; if (!/\p{L}[-\u00ad]$/u.test(A) || !/^\p{Ll}/u.test(B)) return;
    const l = A.slice(0, -1).toLowerCase().replace(/^[^\p{L}]+/u, ''), r = B.toLowerCase().replace(/[^\p{L}-]+.*$/u, '');
    a[5] |= 4; if (vocab.has(l + r) || !hyph.has(l + '-' + r)) a[5] |= 16; };
  let prev = null;
  for (let i = 0; i < N_; i++) {
    const p = pages[i]; if (!p) continue; p.b = [];
    if (p.pg) { p.b = p.pg === 2 ? [] : [{ t: 'pg', s: 0, e: 0 }]; if (p.pg !== 2) prev = null; continue; } // whole-page picture, or blank
    if (has(p)) {
      for (const w of p.w) w[5] &= ~20;
      for (let k = 1; k < p.w.length; k++) if (p.w[k][5] & 32) p.w[k - 1][5] |= 4; // raised numbers sit against their word
      if (p.fb) { // shaped by the second pass or by hand: keep it as it is
        p.b = p.fb.map(b => ({ ...b })); const f = p.b.find(b => b.t !== 'fn' && b.t !== 'img'), z = p.b.filter(b => b.t !== 'fn' && b.t !== 'img').pop(); if (f && f.c) { if (prev && f.e > f.s) joinHyphen(prev.w, p.w[f.s]); else delete f.c; }
        if (!p.fb.some(b => b.t === 'img')) for (const [k, m] of (p.im || []).entries()) { let at = p.b.findIndex(b => b.t === 'fn' || p.w[b.s] && p.w[b.s][2] > m.y + m.h * .3); if (at < 0) at = p.b.length; p.b.splice(at, 0, { t: 'img', k, s: 0, e: 0 }); }
        prev = z && z.t !== 'h' && z.e > z.s ? { w: p.w[z.e - 1], full: true } : null; continue; }
      let L = p.l.slice();
      if (L.length && isEdge(i, L[0], top)) L.shift();
      else for (let k = 1; k < 3 && k < L.length - 3; k++) if (L[k][1] - L[k][0] < 12 && offset !== null && edgeNums(lineText(p, L[k])).includes(i + 1 - offset) && L.slice(0, k).every(l => l[1] - l[0] < 5)) { L.splice(0, k + 1); break; }
      if (L.length && isEdge(i, L[L.length - 1], bot)) L.pop();
      const inPic = l => (p.im || []).some(m => { const cx = (l[2] + l[4]) / 2, cy = (l[3] + l[5]) / 2; return cx > m.x && cx < m.x + m.w && cy > m.y && cy < m.y + m.h; });
      L = L.filter(l => !inPic(l));
      const wide = Math.max(0, ...L.map(l => l[4] - l[2])), full = L.filter(l => l[4] - l[2] > wide * .75);
      const left = med(full.map(l => l[2])), right = med(full.map(l => l[4])), cw = Math.max(1, right - left);
      const pitches = []; for (let k = 1; k < L.length; k++) { const d = L[k][5] - L[k - 1][5]; if (d > 0) pitches.push(d); }
      const pitch = med(pitches) || bodyH * 1.4;
      // footnotes: small lines at the foot of the page
      let fn = L.length;
      for (let k = Math.max(1, Math.floor(L.length * .3)); k < L.length; k++) if (/^[^\w]*(\d{1,3}|\*|†)\.?\s?[\p{Lu}“]/u.test(lineText(p, L[k])) && L[k][6] < bodyH * .97 && med(L.slice(k).map(l => l[6])) < bodyH * .9) { fn = k; break; }
      // on scans the small print isn't always measurably smaller: go by what notes look like
      if (fn === L.length && p.ocr && L.length > 6) { const note = k => /^[^\w]*(\d{1,3}|\*|†)\.?\s?[\p{Lu}“]/u.test(lineText(p, L[k])) && /\b(1[5-9]|20)\d\d\b|\bpp?\. ?\d|\bibid|op\. ?cit|\btrans\.|\bvols?\. ?\d|\bpress\b/i.test(L.slice(k, k + 3).map(l => lineText(p, l)).join(' ')), first = L.findIndex((_, k) => note(k)); if (first >= L.length * .5 && L.length - first < 14) fn = first; }
      let cur = null;
      L.forEach((l, k) => {
        const q = L[k - 1], nx = L[k + 1], t = lineText(p, l), n = l[1] - l[0];
        const gap = q ? l[5] - q[5] : 0, foot = k >= fn;
        const ind = l[2] - left, big = l[6] > bodyH * 1.22 && !p.ocr || l[6] > bodyH * 1.5;
        const cen = ind > cw * .08 && right - l[4] > cw * .08 && Math.abs(ind - (right - l[4])) < cw * .12;
        const spaceBefore = !q || gap > pitch * 1.4;
        const spaceAfter = nx && nx[5] - l[5] > pitch * 1.25;
        const shortish = l[4] - l[2] < cw * .72 && n <= 12 && !/[.,;:]$/.test(t) && /^[\W\d]*\p{Lu}/u.test(t);
        const contH = cur && cur.t === 'h' && q && gap < Math.max(pitch * 1.5, big ? l[6] * 1.7 : 0) && !(!big && l[4] - l[2] > cw * .8) && (big === cur.big) && (big || (Math.abs(l[2] - q[2]) < cw * .15 || cen) && n <= 12 && !/[.,;]$/.test(t) && l[4] - l[2] < cw * .72) && cur.n < 3;
        // a second heading line may follow before the gap does
        const twoLine = nx && L[k + 2] && nx[4] - nx[2] < cw * .72 && nx[1] - nx[0] <= 10 && !/[.,;:]$/.test(lineText(p, nx)) && Math.abs(nx[2] - l[2]) < cw * .15 && L[k + 2][5] - nx[5] > pitch * 1.3;
        const head = !foot && (contH || (big && n < 18) || (shortish && spaceBefore && (spaceAfter || twoLine || cen && nx && lineText(p, nx).length < t.length * 1.6 && nx[4] - nx[2] < cw * .72) && L.length > 3));
        const li = /^(\(?\d{1,2}[.)]|[•·▪◦])/.test(t) && !foot && !head;
        let fresh = !cur;
        if (cur) {
          if (foot) fresh = cur.t !== 'fn' || /^\W*(\d{1,3}|\*|†)\D/.test(t) && ind > -cw * .05 && l[2] >= q[2] - 5;
          else if (head) fresh = !contH;
          else if (cur.t === 'h' || cur.t === 'fn') fresh = true;
          else {
            const qind = q[2] - left, end = /[.!?:”"’')\]]$/.test(lineText(p, q));
            fresh = li || gap > pitch * 1.45 || (l[2] - q[2] > cw * .018 && ind > cw * .018 && cur.t !== 'li') || (q[4] < right - cw * .12 && end && /^[^\p{L}]*\p{Lu}/u.test(t) && Math.abs(qind) < cw * .3)
              || (cur.t === 'li' && ind < cw * .01 && q[2] - left > cw * .03);
          }
        }
        if (fresh) { if (cur) p.b.push(cur); cur = { t: foot ? 'fn' : head ? 'h' : li ? 'li' : 'p', s: l[0], e: l[1], big, n: 1, y: l[3], ind: ind > cw * .018 }; }
        else { if (q) joinHyphen(p.w[q[1] - 1], p.w[l[0]]); cur.e = l[1]; cur.n++; }
      });
      if (cur) p.b.push(cur);
      const lastL = L[Math.min(fn, L.length) - 1], body = p.b.filter(b => b.t !== 'fn');
      // does this page's first paragraph carry on from the last one?
      const f = body[0];
      if (prev && f && f.t === 'p') { const term = /[.!?”"’)]$/.test(prev.w[0]); if (!term || (prev.full && !f.ind)) { f.c = 1; joinHyphen(prev.w, p.w[f.s]); } }
      const z = body[body.length - 1];
      prev = z && z.t !== 'h' ? { w: p.w[z.e - 1], full: lastL && lastL[4] > right - cw * .06 } : null;
      if (z && z.t === 'img') prev = null;
    }
    for (const [k, m] of (p.im || []).entries()) { let at = p.b.findIndex(b => b.t === 'fn' || b.y > m.y + m.h * .3); if (at < 0) at = p.b.length; p.b.splice(at, 0, { t: 'img', k, s: 0, e: 0, y: m.y }); }
    if ((p.im || []).length && prev && p.b.length && p.b[p.b.length - 1].t === 'img') prev = null;
    // "Chapter Il" is a roman numeral misread
    if (p.ocr) for (const b of p.b) if (b.t === 'h' && /^(chapter|part|book)$/i.test(p.w[b.s][0]) && b.s + 1 < b.e) { const w = p.w[b.s + 1], m = w[0].match(/^([|Il1]{1,3}|[VX][|Il1]{1,3})([:.]?)$/); if (m) w[0] = m[1].replace(/[|l1]/g, 'I') + m[2]; }
    for (const b of p.b) { delete b.big; delete b.n; delete b.y; delete b.ind; }
  }
  return { offset };
}

// Plain text of a run of words, hyphens mended
function wordsText(w, s, e) { let o = ''; for (let i = s; i < e; i++) { const x = w[i], f = x[5]; if (f & 32) { if (!(f & 4)) o += ' '; continue; } o += f & 16 ? x[0].slice(0, -1) : x[0]; if (!(f & 4)) o += ' '; } return o; }
// Find a highlight's words again when the text around it has been repaired since it was made
function anchor(pages, h) {
  const key = t => t.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}]/gu, ''), flat = t => key(t || ''), T = [], want = (h.text || '').split(/\s+/).map(key).filter(Boolean); if (!want.length) return null;
  if (pages[h.p0] && pages[h.p1] && flat(rangeText(pages, h.p0, h.w0, h.p1, h.w1)) === flat(h.text)) return null; // already right
  let cur = null; for (let p = Math.max(0, h.p0 - 1); p <= Math.min(pages.length - 1, h.p1 + 1); p++) for (const b of (pages[p] && pages[p].b) || []) { if (b.t === 'img' || b.t === 'pg') continue; for (let i = b.s; i < b.e; i++) { const x = pages[p].w[i], f = x[5]; cur ||= { k: '', p, i }; if (!(f & 32)) cur.k += key(f & 16 ? x[0].slice(0, -1) : x[0]); cur.q = p; cur.j = i; if (!(f & 4)) { if (cur.k) T.push(cur); cur = null; } } }
  let best = null, top = 0; for (let s = 0; s < T.length; s++) { if (T[s].k !== want[0] && !(want[1] && T[s + 1] && T[s + 1].k === want[1])) continue; let j = s, hit = 0, end = s; for (let i = 0; i < want.length && j < T.length; i++) { const d = [0, 1, 2].find(d => T[j + d] && T[j + d].k === want[i]); if (d === undefined) { j++; continue; } j += d; end = j++; hit++; }
    const v = hit / want.length - Math.abs(T[s].p - h.p0) * .02 - (T[s].p === h.p0 ? Math.abs(T[s].i - h.w0) * 1e-5 : 0); if (v > top) { top = v; best = { p0: T[s].p, w0: T[s].i, p1: T[end].q, w1: T[end].j }; } }
  return top >= (want.length < 4 ? .95 : .66) ? best : null;
}
function rangeText(pages, p0, w0, p1, w1) {
  let out = '', startType = null;
  for (let p = p0; p <= p1; p++) for (const b of (pages[p] && pages[p].b) || []) {
    if (b.t === 'img' || b.t === 'pg') continue; const s = p === p0 ? Math.max(b.s, w0) : b.s, e = p === p1 ? Math.min(b.e, w1 + 1) : b.e; if (e <= s) continue;
    if (b.t === 'fn' && startType && startType !== 'fn') continue; // skip footnotes a selection runs over
    startType = startType || b.t;
    if (out && !b.c) out = out.trimEnd() + '\n\n'; out += wordsText(pages[p].w, s, e);
  }
  return out.trim();
}

// ---------- citations. Text between * * is italic. ----------
const people = a => (a || '').split(';').map(s => s.trim()).filter(Boolean).map(s => { const [l, ...f] = s.split(','); return { last: l.trim(), first: f.join(',').trim() }; });
const initials = f => f.split(/[\s.]+/).filter(Boolean).map(x => x.split('-').map(y => y[0].toUpperCase() + '.').join('-')).join(' ');
const and = (a, w, ser) => a.length < 2 ? a[0] || '' : a.length === 2 ? a[0] + (ser ? ', ' : ' ') + w + ' ' + a[1] : a.slice(0, -1).join(', ') + ', ' + w + ' ' + a[a.length - 1];
const dot = s => !s ? '' : /[.?!]\*?$/.test(s) ? s : s + '.';
function where(loc) { return loc.time ? { apa: loc.time, plain: loc.time } : loc.page ? { apa: (/[-–]/.test(loc.page) ? 'pp. ' : 'p. ') + loc.page, plain: String(loc.page) } : loc.chapter ? { apa: loc.chapter.replace(/^\d+\.\s+/, '') + ' section', plain: '“' + loc.chapter + '”' } : { apa: '', plain: '' }; }
// A recording or a video: what it is goes in brackets, and it's cited by the clock
function citeTalk(m, style, { A, names, short, w, Y }) {
  const form = m.src === 'yt' ? 'Video' : 'Audio recording', t = m.title || 'Untitled', url = m.url || '', fin = a => a.filter(Boolean).join(' '), inv = A.length ? (A[0].first ? A[0].last + ', ' + A[0].first : A[0].last) : '';
  if (style === 'mla') return { full: fin([A.length > 2 ? dot(inv + ', et al') : A.length ? dot(and([inv, ...names.slice(1)], 'and', 1)) : '', '“' + dot(t) + '”', dot([m.publisher && '*' + m.publisher + '*', Y, url.replace(/^https?:\/\//, '')].filter(Boolean).join(', '))]), inText: '(' + fin([short, w.plain]) + ')' };
  if (style === 'chicago') return { full: fin([A.length ? dot(and([inv, ...names.slice(1)], 'and', 1)) : '', '“' + dot(t) + '”', dot([m.publisher, Y || 'n.d.'].filter(Boolean).join(', ')), form + '.', url && dot(url)]), inText: fin([and(names, 'and') + (names.length ? ',' : ''), '“' + t + ',”', (Y || 'n.d.') + (w.plain ? ',' : ''), form.toLowerCase() + (w.plain ? ', at ' + w.plain : '') + '.']).replace(/(\d{4}|n\.d\.),? (video|audio)/, '$1, $2') };
  const n = and(A.map(a => a.first ? a.last + ', ' + initials(a.first) : a.last), '&', 1), y = '(' + (Y || 'n.d.') + ').', T = '*' + t + '* [' + form + '].';
  return { full: fin(n ? [dot(n), y, T, dot(m.publisher), url] : [T, y, dot(m.publisher), url]), inText: '(' + [short, Y || 'n.d.', w.apa].filter(Boolean).join(', ') + ')' };
}
function cite(m, style, loc = {}) {
  const A = people(m.author), T = '*' + (m.title || 'Untitled') + '*', w = where(loc), Y = m.year || '';
  const names = A.map(a => a.first ? a.first + ' ' + a.last : a.last), short = A.length > 2 ? A[0].last + ' et al.' : and(A.map(a => a.last), style === 'apa' ? '&' : 'and');
  const st = '“' + (m.title || 'Untitled').split(':')[0] + '”';
  if (m.kind === 'talk') return citeTalk(m, style, { A, names, short: short || st, w, Y });
  if (style === 'mla') { const n = A.length > 2 ? (A[0].first ? A[0].last + ', ' + A[0].first : A[0].last) + ', et al' : A.length ? and([A[0].first ? A[0].last + ', ' + A[0].first : A[0].last, ...names.slice(1)], 'and', 1) : '';
    return { full: [dot(n), dot(T), dot([m.publisher, Y].filter(Boolean).join(', '))].filter(Boolean).join(' '), inText: '(' + [short || st, w.plain].filter(Boolean).join(loc.page ? ' ' : ', ') + ')' }; }
  if (style === 'chicago') { const n = A.length ? and([A[0].first ? A[0].last + ', ' + A[0].first : A[0].last, ...names.slice(1)], 'and', 1) : '';
    return { full: [dot(n), dot(T), dot([m.publisher, Y || 'n.d.'].filter(Boolean).join(', '))].filter(Boolean).join(' '), inText: [and(names, 'and'), T].filter(Boolean).join(', ') + ' (' + [m.publisher, Y || 'n.d.'].filter(Boolean).join(', ') + ')' + (w.plain ? ', ' + w.plain : '') + '.' }; }
  const n = and(A.map(a => a.first ? a.last + ', ' + initials(a.first) : a.last), '&', 1), y = '(' + (Y || 'n.d.') + ')';
  return { full: (n ? [dot(n), y + '.', dot(T)] : [T, y + '.']).concat(dot(m.publisher)).filter(Boolean).join(' '), inText: '(' + [short || st, Y || 'n.d.', w.apa].filter(Boolean).join(', ') + ')' };
}
// Tidy the author a file claims to have
function tidyAuthor(a) { a = (a || '').replace(/\.?\s*\b(cn|aut|author)\b\.?\s*$/i, '').replace(/,?\s*\(?\b1[5-9]\d\d\b\s*-?\s*(\d{4})?\)?-?\s*$/, '').trim().replace(/[,;]$/, '');
  return a.split(/\s*(?:;|&| and )\s*/).filter(Boolean).map(s => { if (s.includes(',')) return s; const p = s.split(/\s+/); return p.length < 2 || /^(ram|swami|sri|baba|lama|thich|pema)$/i.test(p[0]) ? s : p[p.length - 1] + ', ' + p.slice(0, -1).join(' '); }).join('; '); }

// ---------- merging highlights from another device ----------
const SAME = ['text', 'color', 'note', 'deleted'];
const equal = (a, b) => SAME.every(k => (a[k] || '') === (b[k] || '')) && (a.tags || []).join() === (b.tags || []).join();
function merge(mine, theirs) {
  const by = new Map(mine.map(h => [h.id, h])), spot = h => [h.book, h.p0, h.w0, h.p1, h.w1].join(':'), at = new Map(mine.filter(h => !h.deleted).map(h => [spot(h), h]));
  const add = [], update = [], same = [], conflicts = [];
  for (const t of theirs) { const m = by.get(t.id);
    if (!m) { const d = !t.deleted && at.get(spot(t)); if (d) (equal(d, t) || (!t.note && !(t.tags || []).length) ? same : conflicts).push(d === t ? t : equal(d, t) || (!t.note && !(t.tags || []).length) ? t : { mine: d, theirs: { ...t, id: d.id } }); else if (t.deleted) same.push(t); else add.push(t); continue; }
    if (m.updated === t.updated || equal(m, t)) same.push(t);
    else if ((t.hist || []).includes(m.updated)) update.push(t);
    else if ((m.hist || []).includes(t.updated)) same.push(t);
    else conflicts.push({ mine: m, theirs: t }); }
  return { add, update, same, conflicts };
}
// Headings found on scans: keep the ones that look like titles, not stray lines
const titled = t => { const w = t.split(/\s+/).map(x => x.replace(/[^\p{L}]/gu, '')).filter(x => x.length > 3); return w.length > 0 && w.filter(x => /^\p{Lu}/u.test(x)).length / w.length >= .6 && !/\b(the|of|a|and|that|in|to)$/i.test(t.trim()); };
const API = { titled, N, med, tables, unreadable, fromTsv, fromPdf, lineOf, lineText, layout, wordsText, rangeText, anchor, cite, tidyAuthor, merge, equal, alike };
if (typeof module !== 'undefined') module.exports = API; else root.Core = API;
})(typeof self !== 'undefined' ? self : this);
