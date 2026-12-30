// The reading screen. Both views share one idea: every word is a <span data-w="page.word">,
// so a highlight made in resized text shows on the page picture, and the other way round.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const $ = s => document.querySelector(s);
const pic = s => /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]*$/.test(s || '') ? s : '';
const Reader = {
  m: null, c: null, pos: { p: 0, i: 0 }, mode: 'text', col: 0, cols: 1, ch: -1, sel: null, cache: new Map(), urls: new Map(),
  label(m, p) { return m.kind === 'talk' ? m.at?.[p] === undefined ? '' : Talk.clock(m.at[p]) : m.cite === 'print' ? (p + 1 - m.offset > 0 ? String(p + 1 - m.offset) : '') : m.cite === 'pdf' ? String(p + 1) : ''; },
  pl(m, p) { const l = this.label(m, p); return l && m.kind !== 'talk' ? 'p. ' + l : l; }, // "p. 12", or "12:34" in a talk
  chapterOf(c, p) { let t = ''; for (const x of c?.toc || []) if (x.p <= p) t = x.t; return t; },
  async open(id, at) {
    if (!Worm.stepping) Worm.left();
    const m = Store.books.find(b => b.id === id); if (!m) return;
    if (m.away) return App.toast('This book isn’t on this device. Add its book pack or file again.');
    this.close(true); $('#reader').hidden = false; document.body.style.overflow = 'hidden'; this.say('Opening…');
    try { const c = await Store.getContent(id); if (!c) throw Error('This book’s text is missing. Remove it and add it again.'); this.m = m; this.c = c; } catch (e) { this.say(e.message); return; }
    this.tok = {}; this.src = null; this.pending = 0; this.settle(); this.chunk(); Trail.open(m, this.c);
    const S = Store.settings, unread = m.kind === 'pdf' && this.c.pages.filter(p => p.n).length > this.c.pages.length * .5;
    this.mode = m.kind !== 'pdf' || !m.src ? 'text' : unread ? 'page' : S.mode[id] || 'text';
    $('#r-title').textContent = m.title; $('#m-page').hidden = $('#m-text').hidden = m.kind !== 'pdf' || !m.src; Voice.open(m, this.c, at); Quiz.button(); Aloud.open(m); $('#r-slide').max = this.c.pages.length - 1;
    this.pos = at || S.pos[id] || { p: 0, i: 0 }; this.pos = { p: Math.min(this.pos.p, this.c.pages.length - 1), i: this.pos.i || 0 }; this.say(''); $('#stage').focus({ preventScroll: true }); await this.show(); Worm.look(); Side.opened(); Lamps.reading(true);
    if (unread && Store.ocr) App.toast('Showing pages for now. Text view opens up as recognition finishes.');
  },
  close(quiet) { if (this.pdf) { this.pdf.then(d => d?.destroy?.()).catch(() => {}); } this.pdf = null; for (const u of this.urls.values()) URL.revokeObjectURL(u); this.urls.clear(); this.cache.clear(); Voice.shut(); Aloud.shut(); this.m = this.c = null; this.ch = -1; $('#flow').replaceChildren(); $('#sheet').replaceChildren(); this.pick(null); Side.leave(); $('#chapend').hidden = true; if (!quiet) { Worm.left(); Lamps.reading(false); $('#reader').hidden = true; document.body.style.overflow = ''; Store.flush(); App.draw(); if (!App.resId) App.surface(); } },
  say(t) { const e = $('#stage-msg'); e.hidden = !t; e.textContent = t; },
  // quiet: the book is being cleaned up behind the scenes, so only redraw if this part changed
  refresh(id, c, quiet) { Worm.cache?.delete(id); if (this.m?.id !== id) return; this.c = c; this.settle(); const r = this.chunks?.[this.ch]; this.chunk(); if (quiet) { if (this.sel || this.moving) { this.pending = 1; return; } if (this.mode === 'page') { this.pending = 1; return; } const n = this.chunks[this.ch]; if (r && n && r[0] === n[0] && r[1] === n[1] && this.html(...n) === this.shown) return; } this.ch = -1; this.show(); },
  // highlights made before a book was cleaned up still find their words
  settle() { this.at = new Map(); for (const h of Store.hl) if (h.book === this.m.id && !h.deleted) { const a = Core.anchor(this.c.pages, h); if (a) this.at.set(h.id, a); } },
  footnote(p, n) { const g = this.c.pages[p], b = (g.b || []).find(b => b.t === 'fn' && (g.w[b.s][0].match(/\d+/) || [])[0] === n); if (!b) return App.toast('That note isn’t at the foot of this page. It may be at the back of the book'); App.dialog(`<h2>Note ${esc(n)}</h2><p class="said big">${esc(Core.wordsText(g.w, b.s, b.e).trim())}</p><div class="end"><button class="main" data-x>Close</button></div>`); },
  chunk() { // a few pages at a time keeps resizing instant
    const P = this.c.pages; this.chunks = []; if (this.m.kind === 'epub') { this.chunks = P.map((_, i) => [i, i + 1]); return; }
    for (let s = 0, i = 1; i <= P.length; i++) { const f = P[i] && (P[i].b || []).find(b => b.t !== 'fn'); if (i === P.length || (i - s >= 8 && !(f && f.c)) || i - s > 24) { this.chunks.push([s, i]); s = i; } } },
  marks(p) { const o = [], body = Math.max(-1, ...(this.c.pages[p].b || []).filter(b => b.t !== 'fn').map(b => b.e - 1)); for (const h of Store.hl) { if (h.book !== this.m.id || h.deleted || h.fig) continue; const x = this.at.get(h.id) || h; if (x.p0 <= p && x.p1 >= p) o.push([x.p0 < p ? 0 : x.w0, x.p1 > p ? body : x.w1, h.color, h.id]); } return o; },
  cls(M, i, f) { let c = 'w' + (f & 1 ? ' b' : '') + (f & 2 ? ' i' : '') + (f & 8 ? ' u' : '') + (f & 32 ? ' n' : ''); for (const m of M) if (i >= m[0] && i <= m[1]) return c + ` on k${+m[2]}" data-h="${esc(m[3])}`; return c; },

  html(a, b) {
    let out = '', open = '', notes = ''; const talk = this.m.kind === 'talk', P = this.c.pages, L = p => { const l = this.label(this.m, p); return this.m.kind === 'epub' ? '' : `<i class="pm" data-p="${p}" data-l="${esc(l || '·')}"></i>`; };
    const starts = new Set(Chapters.list(this.c).map(x => x.p0)); let want = false;
    const shut = () => { if (open) { out += open + (open.startsWith('<h3') ? '</h3>' : '</p>'); open = ''; } out += notes; notes = ''; };
    for (let p = a; p < b; p++) { const g = P[p], M = this.marks(p); let mark = L(p);
      const words = (s, e) => { const G = Glossary.marks(g.w, s, e); let o = ''; for (let i = s; i < e; i++) { const w = g.w[i], f = w[5]; o += `<span class="${this.cls(M, i, f)}"${G.has(i) ? ` data-g="${esc(G.get(i))}"` : ''} data-w="${p}.${i}">${esc(f & 16 ? w[0].slice(0, -1) : w[0])}${f & 4 ? '' : ' '}</span>`; } return o; };
      if (!g.n && g.pg === 1 && g.im?.[0]?.whole) { shut(); out += Figs.html(p, 0, g.im[0], '', mark); continue; } if (g.n || g.pg === 1) { shut(); out += `<figure data-p="${p}">${mark}<img data-page="${p}" alt="Picture of page ${p + 1}"></figure>`; continue; }
      if (g.pg === 3) { if (p === a || P[p - 1].pg !== 3) { let e = p; while (P[e + 1]?.pg === 3) e++; shut(); out += `<p class="first" data-p="${p}">${mark}<em>Pages ${p + 1} to ${e + 1} of this file are missing. They only hold a “page unavailable” message.</em></p>`; } continue; }
      if (starts.has(p) && this.m.kind === 'epub') want = true; let heads = 0; if (talk && starts.has(p) && this.c.toc.length > 1) { shut(); out += Orn.html() + `<h3 class="tk">${esc(this.chapterOf(this.c, p))}${mark}</h3>`; mark = ''; want = true; }
      for (const k of g.b || []) {
        if (k.t === 'img') { const s = pic(g.im[k.k]?.src); if (s) { shut(); out += Figs.html(p, k.k, g.im[k.k], s); } continue; }
        const t = words(k.s, k.e);
        if (k.t === 'fn') { notes += `<p class="fn">${t}</p>`; if (!open) shut(); continue; }
        if (k.c && open && !open.startsWith('<h3')) { open += mark + t; mark = ''; continue; }
        shut(); if (k.t === 'h' && starts.has(p) && !heads++) { want = true; out += Orn.html(); } const cap = want && k.t === 'p' && !k.c && k.e - k.s > 12 && /^["“‘']?\p{L}/u.test(g.w[k.s][0]); if (cap) want = false; const at = cap && mark ? t.indexOf('</span>') + 7 : 0; open = (k.t === 'h' ? '<h3>' : `<p class="${k.t === 'li' ? 'li' : k.t === 'q' || k.t === 'v' ? k.t : k.c ? 'first' : cap ? 'cap' : ''}">`) + (at ? t.slice(0, at) + mark + t.slice(at) : mark + t); mark = '';
      } }
    shut(); return (a === 0 && Store.local ? Gist.top(this.m) : '') + out;
  },
  size() { const S = Store.settings, st = $('#stage'), f = $('#flow'), W = st.clientWidth, H = st.clientHeight, pad = W < 620 ? 18 : 36, two = S.cols === '2' || S.cols === 'auto' && W > S.width * 1.75 && W > 1100, n = two ? 2 : 1, gap = two ? 64 : 40;
    const w = Math.min(W - pad * 2, S.width * n + gap * (n - 1)); this.stride = w + gap; f.className = `${S.just ? 'just ' : ''}cap-${S.caps || 'none'}`; const mk = Skin.marks(); f.style.cssText = `--rf:${Type.css(S.font)};--hf:${Type.css(S.head || S.font)};--rb:${(S.bold || 0) * .045}em;--pg:${S.para || 0}em;--pi:${S.flush ? 0 : 1.4}em;--i1:${Tint.under(mk[0].color, '#000000', '#ffffff')};--i2:${Tint.under(mk[2].color, '#000000', '#ffffff')};--i3:${mk[1].color};--i4:${mk[3].color};--rs:${S.size}px;--rl:${S.line};--fh:${H - pad * 2 - 40}px;width:${w}px;height:${H - pad * 2}px;left:${(W - w) / 2}px;top:${pad}px;column-count:${n};column-gap:${gap}px;clip-path:none`; },
  async show() { // draw this.pos in the current mode
    if (!this.m || !$('#stage').clientWidth) return; const T = this.mode === 'text'; $('#m-text').setAttribute('aria-pressed', T); $('#m-page').setAttribute('aria-pressed', !T); $('#flow').hidden = !T; $('#sheet').hidden = T; $('#stage').classList.toggle('scroll', !T);
    if (T) { $('#stage').scrollTo(0, 0); this.size(); const ch = this.chunks.findIndex(c => this.pos.p >= c[0] && this.pos.p < c[1]); if (ch !== this.ch) this.fill(ch); this.measure(); if (!this.pos.p && !this.pos.i && !this.pos.end) this.turn(0); /* the summary comes before the first word */ else this.place(this.pos); } else await this.sheet(this.pos.p);
    this.foot(); },
  fill(ch) { this.ch = ch; const [a, b] = this.chunks[ch], f = $('#flow'); f.innerHTML = (this.shown = this.html(a, b)) || `<p class="first"><em>${this.m.kind === 'talk' ? this.m.src === 'yt' ? 'The words will be here once this talk has them.' : 'I haven’t listened to this yet. The words will appear here as I go.' : 'This page is blank.'}</em></p>`;
    for (const im of f.querySelectorAll('img')) { if (im.dataset.page) this.pageUrl(+im.dataset.page).then(u => { if (u) im.src = u; }); im.onload = () => { if (this.ch === ch && this.mode === 'text') { this.measure(); this.place(this.pos); this.foot(); } }; } },
  measure() { this.cols = Math.max(1, Math.round(($('#flow').scrollWidth + 1) / this.stride + .49)); let last = $('#flow').lastElementChild; while (last?.matches('.wh')) last = last.previousElementSibling; if (last) { const r = [...last.getClientRects()].pop(), f = $('#flow').getBoundingClientRect(); if (r) this.cols = Math.max(1, Math.floor((r.left - f.left + 2) / this.stride) + 1); } },
  colOf(el) { const r = el.getClientRects()[0] || el.getBoundingClientRect(); return Math.max(0, Math.floor((r.left - $('#flow').getBoundingClientRect().left + 2) / this.stride)); },
  place(pos) { const f = $('#flow'), el = f.querySelector(`[data-w="${pos.p}.${pos.i}"]`) || f.querySelector(`[data-p="${pos.p}"]`) || f.querySelector(`[data-w^="${pos.p}."]`); this.turn(pos.end ? this.cols - 1 : el ? this.colOf(el) : 0); },
  turn(n) { this.col = Math.min(this.cols - 1, Math.max(0, n)); const f = $('#flow'), x = this.col * this.stride; f.style.transform = `translateX(${-x}px)`; f.style.clipPath = `inset(-40px ${-x - 6}px -40px ${x - 28}px)`; },
  first() { // first word on screen
    const a = $('#flow').querySelectorAll('.w,figure[data-p]'); let lo = 0, hi = a.length - 1; if (hi < 0) return; while (lo < hi) { const mid = (lo + hi) >> 1; if (this.colOf(a[mid]) < this.col) lo = mid + 1; else hi = mid; } const e = a[lo], d = e.dataset.w; this.pos = d ? { p: +d.split('.')[0], i: +d.split('.')[1] } : { p: +e.dataset.p, i: 0 }; },
  async go(d) {
    if (!this.m || this.moving) return; Voice.strayed(); Aloud.strayed(); this.pick(null); getSelection().removeAllRanges(); this.moving = true; const from = { ...this.pos };
    try {
      if (this.pending) { this.pending = 0; this.ch = -1; await this.show(); }
      if (this.mode === 'text') {
        if (this.col + d >= 0 && this.col + d < this.cols) { this.turn(this.col + d); this.first(); }
        else { const n = this.ch + d; if (n < 0 || n >= this.chunks.length) return d > 0 ? (Trail.step(from, null), App.toast('That’s the end of the book')) : App.toast('This is the first page'); this.fill(n); this.measure(); this.turn(d > 0 ? 0 : this.cols - 1); this.first(); }
      } else { const n = this.pos.p + d; if (n < 0 || n >= this.c.pages.length) return d > 0 ? (Trail.step(from, null), App.toast('That’s the end of the book')) : App.toast('This is the first page'); this.pos = { p: n, i: 0 }; await this.sheet(n); $('#stage').scrollTop = d > 0 ? 0 : 1e6; }
      this.foot(); Worm.turned(); if (d > 0) Trail.step(from, this.pos); Lamps.moved();
    } finally { this.moving = false; } },
  // the voice has moved past what's on screen
  follow(p, i) { if (this.moving || this.mode !== 'text') return; const from = { ...this.pos }, ch = this.chunks.findIndex(c => p >= c[0] && p < c[1]); this.moving = true; try { if (ch !== this.ch) { this.fill(ch); this.measure(); } this.place({ p, i }); this.first(); this.foot(); if (this.pos.p > from.p || this.pos.p === from.p && this.pos.i > from.i) { Trail.step(from, this.pos); Worm.turned(); } Lamps.moved(); } finally { this.moving = false; } },
  async jump(p, i = 0) { this.pos = { p: Math.min(Math.max(0, p), this.c.pages.length - 1), i }; await this.show(); $('#stage').scrollTop = 0; if (Voice.m) Voice.seek(Talk.time(this.c, this.pos.p, this.pos.i)); else if (Aloud.on && Aloud.playing) Aloud.seek(this.pos.p, this.pos.i); Lamps.moved(); },
  foot() { const m = this.m, p = this.pos.p, n = this.c.pages.length, l = this.label(m, p); $('#r-slide').value = p; $('#r-where').textContent = (m.kind === 'talk' ? '' : l ? `p. ${l} · ` : m.kind === 'epub' ? `Part ${p + 1} · ` : '') + Math.round((this.mode === 'text' ? (p + (this.col + 1) / this.cols * (m.kind === 'epub' ? 1 : 0)) / n : (p + 1) / n) * 100) + '%'; Store.settings.pos[m.id] = { p, i: this.pos.i }; Store.settings.mode[m.id] = this.mode; m.read = Date.now(); Store.settings.last = m.id; Store.saveSettings(); Worm.shown(); Voice.paint(); Aloud.paint(); },

  // ---- page pictures ----
  source() { return this.pdf ||= (async () => { const b = await Store.getSource(this.m.id, this.m.src); if (!b) throw Error('The page pictures aren’t on this device.'); return this.m.src === 'zip' ? JSZip.loadAsync(b) : Books.openPdf(b); })(); },
  async image(p, h) { const m = this.m, key = p + ':' + h; if (this.cache.has(key)) return this.cache.get(key); const job = (async () => { const d = await this.source(); if (m.src === 'zip') { const f = d.file(`pages/${p}.jpg`); if (!f) return null; const im = new Image(); im.src = URL.createObjectURL(new Blob([await f.async('arraybuffer')], { type: 'image/jpeg' })); await im.decode(); this.urls.set(im.src, im.src); return im; } return Books.paint(await d.getPage(p + 1), h, undefined, 'display'); })(); this.cache.set(key, job); job.catch(() => this.cache.delete(key)); if (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value); return job; },
  async pageUrl(p) { if (!this.m?.src || this.m.kind === 'epub') return ''; if (this.urls.has(p)) return this.urls.get(p); try { const g = await this.image(p, 1300); if (!g) return ''; if (g.src) return g.src; const u = URL.createObjectURL(await Books.jpeg(g, .8)); this.urls.set(p, u); return u; } catch { return ''; } },
  box(p, g) { // the part of the page worth showing, as fractions
    const q = this.c.pages[p], N = Core.N; let b = q.l?.length ? [Math.min(...q.l.map(l => l[2])) / N, Math.min(...q.l.map(l => l[3])) / N, Math.max(...q.l.map(l => l[4])) / N, Math.max(...q.l.map(l => l[5])) / N] : null;
    for (const i of q.im || []) if (i.w) { const k = [i.x / N, i.y / N, (i.x + i.w) / N, (i.y + i.h) / N]; b = b ? [Math.min(b[0], k[0]), Math.min(b[1], k[1]), Math.max(b[2], k[2]), Math.max(b[3], k[3])] : k; }
    b ||= q.box || Books.ink(g).box; if (!b || p === 0 || (b[2] - b[0]) * (b[3] - b[1]) < .04) return [0, 0, 1, 1];
    const o = .018; return [Math.max(0, b[0] - o), Math.max(0, b[1] - o), Math.min(1, b[2] + o), Math.min(1, b[3] + o)]; },
  async sheet(p) {
    const tok = this.tok = {}, S = Store.settings, st = $('#stage'), el = $('#sheet'), W = st.clientWidth, H = st.clientHeight, m = this.m;
    try {
      const small = await this.image(p, 1300); if (tok !== this.tok || this.m !== m) return; if (!small) { el.replaceChildren(); return this.say('This page is missing from the file.'); } this.say('');
      const iw = small.naturalWidth || small.width, ih = small.naturalHeight || small.height, r = iw / ih, b = S.trim === false ? [0, 0, 1, 1] : this.box(p, small), bw = (b[2] - b[0]) * r, bh = b[3] - b[1], fit = S.fit || (W < 700 ? 'width' : 'page');
      const wide = Math.min(W - (W < 620 ? 8 : 40), 1100) / bw, full = Math.max(.01, Math.min((H - 24) / bh, (W - 24) / bw)), ph = (fit === 'width' ? wide : full) * S.zoom, pw = ph * r, sw = bw * ph, sh = bh * ph;
      el.style.width = sw + 'px'; el.style.height = sh + 'px'; el.style.marginTop = Math.max(8, (H - sh) / 2) + 'px'; el.style.marginBottom = '8px'; el.className = S.tone === 'plain' ? '' : S.tone;
      const inner = document.createElement('div'); inner.className = 'inner'; inner.style.cssText = `width:${pw}px;height:${ph}px;left:${-b[0] * pw}px;top:${-b[1] * ph}px`;
      const copy = g => { if (g.src) { const i = new Image(); i.src = g.src; i.alt = ''; return i; } const c = document.createElement('canvas'); c.width = g.width; c.height = g.height; c.getContext('2d').drawImage(g, 0, 0); return c; };
      inner.append(copy(small)); inner.insertAdjacentHTML('beforeend', this.layer(p, pw, ph)); el.replaceChildren(inner); st.scrollLeft = (el.offsetWidth - W) / 2;
      const want = Math.min(3600, Math.ceil(ph * Math.min(devicePixelRatio || 1, 2) / 200) * 200); if (want > 1300 && m.src === 'pdf') { const g = await this.image(p, want); if (tok === this.tok && g) inner.firstChild.replaceWith(copy(g)); }
      if (tok === this.tok && p + 1 < this.c.pages.length) this.image(p + 1, 1300).catch(() => {});
    } catch (e) { if (tok === this.tok) this.say(e.message); }
  },
  layer(p, pw, ph) { const q = this.c.pages[p], M = this.marks(p), N = Core.N; let o = ''; for (const l of q.l || []) for (let i = l[0]; i < l[1]; i++) { const w = q.w[i], nx = i + 1 < l[1] ? q.w[i + 1] : null, wd = (nx && nx[1] > w[1] ? nx[1] - w[1] : w[3]) / N * pw, top = (l[3] - 15) / N * ph, h = (l[5] - l[3] + 30) / N * ph, fs = h * .82; o += `<span class="${this.cls(M, i, 0)}" data-w="${p}.${i}" style="left:${(w[1] / N * pw).toFixed(1)}px;top:${top.toFixed(1)}px;width:${wd.toFixed(1)}px;height:${h.toFixed(1)}px;font-size:${fs.toFixed(1)}px">${esc(w[0])} </span>`; } return o; },

  // ---- choosing words ----
  read() { const s = getSelection(); if (!this.m || !s.rangeCount || s.isCollapsed) return null; const r = s.getRangeAt(0), box = this.mode === 'text' ? $('#flow') : $('#sheet'); if (!box.contains(r.startContainer) && !box.contains(r.endContainer)) return null;
    const near = n => (n.nodeType === 3 ? n.parentElement : n).closest?.('.w'); let a = near(r.startContainer), z = near(r.endContainer); const all = [...box.querySelectorAll('.w')];
    if (a && r.startContainer.nodeType === 3 && r.startOffset >= a.textContent.trimEnd().length) a = all[all.indexOf(a) + 1]; if (z && r.endOffset === 0) z = all[all.indexOf(z) - 1];
    a ||= all.find(e => r.intersectsNode(e)); z ||= all.filter(e => r.intersectsNode(e)).pop(); if (!a || !z) return null;
    let [p0, w0] = a.dataset.w.split('.').map(Number), [p1, w1] = z.dataset.w.split('.').map(Number); if (p1 < p0 || p1 === p0 && w1 < w0) return null; const text = Core.rangeText(this.c.pages, p0, w0, p1, w1); return text ? { p0, w0, p1, w1, text, rect: r.getBoundingClientRect() } : null; },
  pick(s) { const k = $('#pick'); this.sel = s; if (!s) { k.hidden = true; return; } k.innerHTML = App.colors.map((c, i) => `<button class="k${i + 1}" data-c="${i + 1}">${esc(c)}</button>`).join('') + '<button data-c="note">Add a note</button>' + (Store.local && s.text.split(/\s+/).length < 7 ? '<button data-c="gloss">Glossary</button>' : '') + (Voice.m && Sampler.can(this.m) ? '<button data-c="sample">Sample</button>' : '') + (Store.local ? '<button data-c="worm">Wormhole</button><button data-c="study">Study</button><button data-c="fix">Fix</button>' : ''); k.hidden = false; const b = k.getBoundingClientRect(); k.style.left = Math.max(8, Math.min(innerWidth - b.width - 8, s.rect.left + s.rect.width / 2 - b.width / 2)) + 'px'; const t = s.rect.top - b.height - 10; k.style.top = (t > 60 ? t : Math.min(innerHeight - b.height - 64, s.rect.bottom + 10)) + 'px'; },
  mark(color, note) { const s = this.sel; if (!s) return; const now = Date.now(), h = { id: now.toString(36) + Math.random().toString(36).slice(2, 8), book: this.m.id, p0: s.p0, w0: s.w0, p1: s.p1, w1: s.w1, text: s.text, color, note: '', tags: [], chapter: this.chapterOf(this.c, s.p0), created: now, updated: now, hist: [], ...(this.m.kind === 'talk' && this.c.pages[s.p0].tm ? Talk.stamp(this.c, s) : {}) };
    App.saveHl([h]); getSelection().removeAllRanges(); this.pick(null); this.repaint(); if (note) App.editHl(h.id); else if (Store.local) Quests.marked(h); },
  redraw() { if (this.m) { this.ch = -1; this.show(); } },
  async openAt(id, p, i) { await this.open(id, { p, i }); setTimeout(() => document.querySelector(`#reader [data-w="${p}.${i}"]`)?.classList.add('found'), 350); },
  repaint() { if (!this.m) return; const M = new Map(); for (const e of document.querySelectorAll('#reader .w')) { const [p, i] = e.dataset.w.split('.').map(Number); if (!M.has(p)) M.set(p, this.marks(p)); const hit = M.get(p).find(m => i >= m[0] && i <= m[1]); e.classList.remove('on', 'k1', 'k2', 'k3', 'k4'); delete e.dataset.h; if (hit) { e.classList.add('on', 'k' + hit[2]); e.dataset.h = hit[3]; } } },

  wire() {
    const st = $('#stage'); $('#r-back').onclick = () => this.close(); $('#r-prev').onclick = () => this.go(-1); $('#r-next').onclick = () => this.go(1);
    $('#m-text').onclick = () => { if (this.c.pages[this.pos.p].n && !Store.ocr) App.toast('This page is a picture. Recognize its text on a computer first to resize it.'); this.mode = 'text'; this.show(); }; $('#m-page').onclick = () => { const k = this.mode === 'text' && [...$('#flow').querySelectorAll('.pm')].find(e => { const r = e.getBoundingClientRect(), v = $('#stage').getBoundingClientRect(); return r.left >= v.left && r.left < v.left + v.width / Math.max(1, +$('#flow').style.columnCount) && r.top < v.top + v.height * .5; }); if (k) this.pos = { p: +k.dataset.p, i: 0 }; this.mode = 'page'; this.show(); };
    $('#r-size').onclick = () => App.sizeDialog(); $('#r-toc').onclick = () => App.tocDialog(); $('#r-slide').onchange = e => this.jump(+e.target.value);
    $('#r-slide').oninput = e => { const l = this.label(this.m, +e.target.value); $('#r-where').textContent = l ? this.pl(this.m, +e.target.value) : this.chapterOf(this.c, +e.target.value).slice(0, 24) || 'Part ' + (+e.target.value + 1); };
    // Wheel: scroll if there is more to see, then turn the page at the edge
    let lastTurn = 0, lastScroll = 0, lastWheel = 0, sum = 0;
    st.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); App.bigger(e.deltaY < 0 ? 1 : -1); return; }
      const now = performance.now(), dy = e.deltaMode ? e.deltaY * 32 : e.deltaY, d = Math.sign(dy); if (!d) return;
      if (this.mode === 'page') { const room = d > 0 ? st.scrollHeight - st.clientHeight - st.scrollTop > 2 : st.scrollTop > 2; if (room) { lastScroll = now; sum = 0; return; } }
      e.preventDefault(); const gap = now - lastWheel; lastWheel = now; if (now - lastScroll < 220 && Math.abs(dy) < 60) { lastScroll = now; return; } // don't let a trackpad glide overshoot
      if (now - lastScroll < 160) return; if (Math.abs(dy) < 50 && gap < 70 && now - lastTurn < 900) return; if (gap > 250 || Math.sign(sum) !== d) sum = 0; sum += dy; if (Math.abs(sum) < 40 || now - lastTurn < 180) return; sum = 0; lastTurn = now; this.go(d); }, { passive: false });
    $('#flow').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-fig]')) { e.preventDefault(); e.stopPropagation(); Figs.tap(e); } }); addEventListener('keydown', e => { if ($('#reader').hidden || $('#dlg').open || Side.wide || /^(SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.matches('#side input') || (e.key === ' ' && e.target.closest('button')) || e.altKey || e.metaKey) return; const K = e.key;
      if (this.sel && /^[1-4]$/.test(K)) { this.mark(+K); return e.preventDefault(); } if (e.shiftKey && /^Arrow/.test(K)) return; // stretch a selection instead
      if (e.ctrlKey) { if (K === '=' || K === '+' || K === '-') { e.preventDefault(); App.bigger(K === '-' ? -1 : 1); } else if (K === 'f') { e.preventDefault(); App.tocDialog(true); } return; }
      if (Voice.m && (K === ' ' || K === 'j' || K === 'l')) { K === ' ' ? Voice.toggle() : Voice.skip(K === 'j' ? -10 : 10); return e.preventDefault(); }
      if (Voice.m && !e.repeat && Sampler.key(K.toLowerCase())) return e.preventDefault();
      if (Aloud.on && (K === ' ' || K === 'j' || K === 'l')) { K === ' ' ? Aloud.toggle() : Aloud.hop(K === 'j' ? -1 : 1); return e.preventDefault(); }
      if (K === 'ArrowRight' || K === 'PageDown') this.go(1); else if (K === 'ArrowLeft' || K === 'PageUp') this.go(-1);
      else if (K === 'ArrowDown' || K === 'ArrowUp' || K === ' ') { const d = K === 'ArrowUp' || e.shiftKey ? -1 : 1, room = this.mode === 'page' && (d > 0 ? st.scrollHeight - st.clientHeight - st.scrollTop > 2 : st.scrollTop > 2); if (room) st.scrollBy({ top: d * (K === ' ' ? st.clientHeight * .85 : 90) }); else this.go(d); }
      else if (K === 'Home') this.jump(0); else if (K === 'End') this.jump(this.c.pages.length - 1); else if (K === '+' || K === '=') App.bigger(1); else if (K === '-') App.bigger(-1); else if (K === 'Escape') this.sel ? (getSelection().removeAllRanges(), this.pick(null)) : this.close(); else return; e.preventDefault(); });
    let t; document.addEventListener('selectionchange', () => { if ($('#reader').hidden) return; clearTimeout(t); t = setTimeout(() => { if (!this.down) this.pick(this.read()); }, 220); });
    // Touch: swipe or tap an edge to turn. Mouse: click an edge margin.
    let x0, y0, t0, had; st.addEventListener('pointerdown', e => { this.down = e.pointerType === 'mouse'; x0 = e.clientX; y0 = e.clientY; t0 = Date.now(); had = !getSelection().isCollapsed; });
    addEventListener('pointerup', () => { if (this.down) { this.down = false; setTimeout(() => { if (!$('#reader').hidden) this.pick(this.read()); }, 10); } });
    let tx, ty, tt; st.addEventListener('touchstart', e => { tx = e.touches.length === 1 ? e.touches[0].clientX : null; ty = e.touches[0].clientY; tt = Date.now(); }, { passive: true });
    st.addEventListener('touchend', e => { if (tx === null || !getSelection().isCollapsed) return; const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.8 && Date.now() - tt < 700 && (this.mode === 'text' || st.scrollWidth <= st.clientWidth + 4)) { this.swiped = Date.now(); this.go(dx < 0 ? 1 : -1); } }, { passive: true });
    st.addEventListener('click', e => { const wh = e.target.closest('.wh'); if (wh) return Worm.tap(wh); if (had || !getSelection().isCollapsed || Date.now() - (this.swiped || 0) < 500 || Date.now() - t0 > 450 || Math.hypot(e.clientX - x0, e.clientY - y0) > 10) return; if (Figs.tap(e)) return; const w = e.target.closest('.w.on'); if (w) return App.editHl(w.dataset.h); const nn = e.target.closest('#flow .w.n'); if (nn) return this.footnote(+nn.dataset.w.split('.')[0], nn.textContent.trim()); const gl = e.target.closest('.w[data-g]'); if (gl) return Glossary.card(gl.dataset.g); const tw = Voice.m && e.target.closest('#flow .w'); if (tw) { const [p, i] = tw.dataset.w.split('.').map(Number); return Voice.seek(Talk.time(this.c, p, Talk.line(this.c.pages[p], i)[0]), true); } const lw = Aloud.on && e.target.closest('#flow .w,#sheet .w'); if (lw) { const [p, i] = lw.dataset.w.split('.').map(Number); return Aloud.seek(p, i); } const f = e.clientX / innerWidth; if (e.target.closest('.w') && f > .15 && f < .85) return; if (f < .22) this.go(-1); else if (f > .78) this.go(1); });
    $('#pick').onpointerdown = e => e.preventDefault(); $('#pick').onclick = e => { const c = e.target.dataset.c; if (c === 'gloss') Glossary.fromReader(this.sel); else if (c === 'fix') Polish.fix(this.sel); else if (c === 'study') Study.take(this.sel); else if (c === 'worm') Worm.from(this.sel); else if (c === 'sample') { const s = this.sel, t = Talk.stamp(this.c, s); getSelection().removeAllRanges(); this.pick(null); Sampler.from(this.m, t.at, t.to, s.text); } else if (c) this.mark(c === 'note' ? 1 : +c, c === 'note'); };
    let rs; new ResizeObserver(() => { clearTimeout(rs); rs = setTimeout(() => { if (this.m && !$('#reader').hidden) this.show(); }, 120); }).observe(st);
  },
};
