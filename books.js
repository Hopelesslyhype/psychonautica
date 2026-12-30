// Bringing books in: PDF, EPUB and book packs; text recognition; making packs.
const Books = {
  jobs: new Map(), // id -> { label, done, total, stop }
  async pdfjs() { if (!this.lib) { this.lib = await import('./vendor/pdf.min.mjs'); this.lib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', location.href).href; } return this.lib; },
  async openPdf(blob) {
    const L = await this.pdfjs(), at = d => new URL('vendor/' + d + '/', location.href).href;
    return L.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), wasmUrl: at('wasm'), cMapUrl: at('cmaps'), cMapPacked: true, standardFontDataUrl: at('standard_fonts'), verbosity: 0, isEvalSupported: false }).promise;
  },
  async paint(page, height, canvas = document.createElement('canvas'), intent = 'print') { // "print" keeps going when the tab is hidden
    const v = page.getViewport({ scale: 1 }), s = Math.min(height / v.height, 4200 / v.width), vp = page.getViewport({ scale: s });
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    await page.render({ canvasContext: canvas.getContext('2d', { alpha: false }), canvas, viewport: vp, intent, annotationMode: 0 }).promise; return canvas;
  },
  jpeg(c, q = .8) { return new Promise(r => c.toBlob(r, 'image/jpeg', q)); },
  crop(c, b, max = 1000) { const N = Core.N, x = b.x / N * c.width, y = b.y / N * c.height, w = Math.max(1, b.w / N * c.width), h = Math.max(1, b.h / N * c.height), k = Math.min(1, max / w), o = document.createElement('canvas'); o.width = Math.max(1, w * k); o.height = Math.max(1, h * k); o.getContext('2d').drawImage(c, x, y, w, h, 0, 0, o.width, o.height); return o.toDataURL('image/jpeg', .8); },
  gray(c, w, h) { const o = document.createElement('canvas'); o.width = w; o.height = h; const g = o.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data, a = new Float32Array(w * h); for (let i = 0; i < a.length; i++) a[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3; return a; },
  // where the ink is, for trimming margins when there are no words to go by
  ink(c) { const w = 120, h = 170, a = this.gray(c, w, h), m = Core.med([...a].filter((_, i) => i % 7 === 0)); let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) if (a[y * w + x] < m - 38) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { share: n / (w * h), box: n > 20 ? [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h] : null }; },
  async idOf(blob) { const n = 524288, parts = new Blob([String(blob.size), blob.slice(0, n), blob.slice(Math.max(0, blob.size - n))]); const h = await crypto.subtle.digest('SHA-256', await parts.arrayBuffer()); return [...new Uint8Array(h)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join(''); },
  nameTitle(n) { return n.replace(/\.(pdf|epub)$/i, '').replace(/^_?OceanofPDF\.com_/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim(); },
  job(id, label, done, total, text) { this.jobs.set(id, { ...this.jobs.get(id), label, done, total, text }); App.drawJob(id); },

  async add(files, folder) {
    if (Store.local && files.length === 1 && /^psychonautica.*\.zip$/i.test(files[0].name)) return Keep.update(files[0]);
    const list = [...files].filter(f => /\.(pdf|epub|zip|json)$/i.test(f.name) || Store.local && !folder && Talk.ext.test(f.name)), out = { added: [], known: 0, bad: [] };
    for (const [i, f] of list.entries()) {
      App.notice(`Adding ${i + 1} of ${list.length}: ${f.name}`);
      try {
        if (/\.json$/i.test(f.name)) { await App.importHighlights(f); continue; }
        if (/\.zip$/i.test(f.name)) { out.added.push(await this.addPack(f)); continue; }
        const id = await this.idOf(f), had = Store.books.find(b => b.id === id); if (had && !had.away) { out.known++; continue; }
        if (!had && Store.local) { const { meta } = await Store.api('library/restore', { id }).catch(() => ({})); if (meta) { Store.books.push(meta); out.added.push(meta); App.draw(); continue; } } // removed earlier: it comes back as it was
        const m = Talk.ext.test(f.name) ? await Talk.addAudio(f, id) : /\.epub$/i.test(f.name) ? await this.addEpub(f, id) : await this.addPdf(f, id);
        if (had) { for (const k of ['title', 'author', 'year', 'publisher', 'offset', 'cite', 'ok']) if (had[k] !== undefined) m[k] = had[k]; await Store.putMeta(m); }
        out.added.push(m); App.draw();
      } catch (e) { console.error(e); out.bad.push(f.name + ': ' + (e.name === 'PasswordException' ? 'it needs a password' : e.message)); }
    }
    App.notice(''); App.added(out); this.pump();
  },

  async addPdf(file, id) {
    const pdf = await this.openPdf(file), info = (await pdf.getMetadata().catch(() => ({ info: {} }))).info || {}, n = pdf.numPages, pages = [];
    const printed = /print to pdf/i.test(info.Producer || ''); let title = (info.Title || '').trim();
    if (!title || /\.(pdf|docx?|indd)$/i.test(title) || /^(microsoft word|untitled)/i.test(title)) title = this.nameTitle(title && !/^(microsoft word|untitled)/i.test(title) ? title : file.name);
    const m = { id, kind: 'pdf', src: 'pdf', title, author: printed ? '' : Core.tidyAuthor(info.Author), year: '', publisher: '', n, added: Date.now(), cite: 'pdf', offset: 0, file: file.name };
    const cover = await this.paint(await pdf.getPage(1), 420); m.cover = cover.toDataURL('image/jpeg', .75);
    let scans = 0, layer = 0;
    for (let i = 1; i <= n; i++) {
      if (i % 10 === 1) App.notice(`Reading ${title}: page ${i} of ${n}`);
      const p = await pdf.getPage(i), v = p.getViewport({ scale: 1 }), t = await p.getTextContent(), pg = Core.fromPdf(t.items, v.transform, v.width, v.height);
      pg.r = +(v.width / v.height).toFixed(4);
      if (pg.w.length < 4) { pg.n = 1; pg.w = []; pg.l = []; }
      if (scans < 3) { const boxes = await this.pictures(p, v); if (boxes.full && pg.n) scans++; else scans = 0; if (boxes.full && !pg.n) layer++; if (boxes.length && !(boxes.full && !pg.n)) { const c = await this.paint(p, 1500); pg.im = boxes.map(b => ({ ...b, src: this.crop(c, b) })); } }
      p.cleanup(); pages.push(pg);
    }
    await this.missing(pdf, pages, m);
    // a scan that came with someone else’s hidden text: check whether we can read it better
    m.scan = layer > n * .5 || pages.filter(p => p.n).length > n * .5 ? 1 : 0; if (Store.local && Store.ocr && layer > n * .5) { m.tried = 1; App.notice(`${title} is a scan with text already in it. Checking how good that text is…`); if (await Polish.trial(pdf, pages).catch(() => false)) m.redo = 1; }
    const c = { pages, toc: await this.outline(pdf) };
    this.finish(m, c);
    if (/calibre/i.test((info.Producer || '') + (info.Creator || '')) && c.offset === null) m.cite = 'chapter';
    await Store.putSource(id, 'pdf', file); await Store.putContent(id, c); await Store.putMeta(m); pdf.destroy(); return m;
  },
  finish(m, c) { // page layout, numbering, contents, what is still unread
    const r = Core.layout(c.pages); c.offset = r.offset; if (r.offset !== null && !m.ok) { m.cite = 'print'; m.offset = r.offset; }
    m.todo = c.pages.filter(p => p.n).length; m.lost = c.pages.filter(p => p.pg === 3).length;
    if (!c.toc.length || c.auto) { const h = c.pages.flatMap((p, i) => (p.b || []).filter(b => b.t === 'h' && !p.w.slice(b.s, b.e).some(w => w[5] & 8)).map(b => ({ t: Core.wordsText(p.w, b.s, b.e).trim(), p: i }))).filter(x => /[a-z]{3}/i.test(x.t) && Core.titled(x.t)), big = h.filter(x => /^(chapter|part|introduction|preface|foreword|prologue|epilogue|conclusion|appendix|notes|index|bibliography)\b/i.test(x.t)); c.auto = 1; c.toc = (h.length <= 120 ? h : big.length > 2 ? big : h.slice(0, 200)); }
  },
  async pictures(p, v) { // boxes of placed images
    const O = (await this.pdfjs()).OPS, L = await p.getOperatorList(), st = [], out = []; let t = v.transform, U = (await this.pdfjs()).Util;
    L.fnArray.forEach((f, i) => { const a = L.argsArray[i];
      if (f === O.save) st.push(t); else if (f === O.restore) t = st.pop() || t; else if (f === O.transform) t = U.transform(t, a);
      else if (f === O.paintFormXObjectBegin) { st.push(t); if (a && a[0]) t = U.transform(t, a[0]); } else if (f === O.paintFormXObjectEnd) t = st.pop() || t;
      else if (f === O.paintImageXObject || f === O.paintInlineImageXObject) { const X = [t[4], t[4] + t[0], t[4] + t[2], t[4] + t[0] + t[2]], Y = [t[5], t[5] + t[1], t[5] + t[3], t[5] + t[1] + t[3]], N = Core.N;
        const x0 = Math.max(0, Math.min(...X) / v.width), x1 = Math.min(1, Math.max(...X) / v.width), y0 = Math.max(0, Math.min(...Y) / v.height), y1 = Math.min(1, Math.max(...Y) / v.height);
        out.push({ x: Math.round(x0 * N), y: Math.round(y0 * N), w: Math.round((x1 - x0) * N), h: Math.round((y1 - y0) * N) }); } });
    const area = b => b.w * b.h / 1e8, keep = out.filter(b => area(b) > .008 && area(b) < .75 && b.w > 500 && b.h > 300); const top = keep.slice(0, 12); top.full = out.some(b => area(b) >= .75); return top;
  },
  // "Page unavailable" cards look exactly the same on page after page
  async missing(pdf, pages, m) {
    if (pages.filter(p => p.n).length < 20) return;
    const W = 60, H = 90, thumb = async i => { const p = await pdf.getPage(i + 1), a = this.gray(await this.paint(p, 360), W, H); p.cleanup(); return a; };
    const same = (a, b) => { let d = 0; for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]); return d / a.length < 2; }, spread = a => { const u = a.reduce((x, y) => x + y) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - u) ** 2, 0) / a.length); };
    const got = []; for (let k = 1; k <= 14; k++) got.push(await thumb(Math.floor(pages.length * k / 15)));
    const ref = got.find(a => spread(a) > 14 && got.filter(b => same(a, b)).length >= 5); if (!ref) return;
    for (let i = 0; i < pages.length; i++) { if (i % 10 === 0) App.notice(`Checking ${m.title} for missing pages: ${i + 1} of ${pages.length}`); if (same(ref, await thumb(i))) { pages[i].pg = 3; delete pages[i].n; } }
  },
  async outline(pdf) {
    const out = [], walk = async (items, d) => { for (const it of items || []) { try { const dest = typeof it.dest === 'string' ? await pdf.getDestination(it.dest) : it.dest; if (dest) out.push({ t: it.title.trim(), p: typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]), d }); } catch { } if (d < 2) await walk(it.items, d + 1); } };
    await walk(await pdf.getOutline().catch(() => []), 0); return out;
  },

  async addEpub(file, id) {
    const zip = await JSZip.loadAsync(file), dom = (s, t) => new DOMParser().parseFromString(t === 'text/html' ? s.replace(/<(title|script|style|div|p|span|a|i|b|em|strong|td|li|h[1-6])(\s[^<>]*)?\/>/gi, '<$1$2></$1>') : s, t), text = async p => { const f = zip.file(p) || zip.file(decodeURIComponent(p)); if (!f) throw Error('part of the book is missing'); return f.async('string'); };
    if (zip.file('META-INF/encryption.xml') && /content\.opf|\.x?html/i.test(await text('META-INF/encryption.xml'))) throw Error('it is copy-protected, so it can’t be opened here');
    const root = dom(await text('META-INF/container.xml'), 'text/xml').querySelector('rootfile').getAttribute('full-path'), opf = dom(await text(root), 'text/xml');
    const join = (base, h) => { const o = base.split('/').slice(0, -1); for (const s of h.split('#')[0].split('/')) s === '..' ? o.pop() : s !== '.' && o.push(s); return o.join('/'); }, tag = n => [...opf.getElementsByTagName('*')].filter(e => e.localName === n), dc = n => tag(n)[0]?.textContent.trim() || '';
    const items = new Map(tag('item').map(e => [e.getAttribute('id'), { p: join(root, e.getAttribute('href')), type: e.getAttribute('media-type'), props: e.getAttribute('properties') || '' }]));
    const picture = async (p, max, q) => { const f = zip.file(p) || zip.file(decodeURIComponent(p)); if (!f) return null; try { const ext = p.split('.').pop().toLowerCase(), b = new Blob([await f.async('arraybuffer')], { type: ext === 'svg' ? 'image/svg+xml' : 'image/' + ext.replace('jpg', 'jpeg') }), im = new Image(); im.src = URL.createObjectURL(b); await im.decode(); const k = Math.min(1, max / (im.naturalWidth || max)), c = document.createElement('canvas'); c.width = Math.max(1, im.naturalWidth * k); c.height = Math.max(1, im.naturalHeight * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(im.src); return c.toDataURL('image/jpeg', q); } catch { return null; } };
    const names = tag('creator').filter(e => !/^(trl|ill|edt)$/.test(e.getAttribute('opf:role') || '')).map(e => e.getAttribute('opf:file-as') || e.textContent).map(Core.tidyAuthor).filter(Boolean);
    const m = { id, kind: 'epub', src: 'epub', title: dc('title') || this.nameTitle(file.name), author: names.join('; '), year: (dc('date').match(/\d{4}/) || [''])[0], publisher: dc('publisher'), added: Date.now(), cite: 'chapter', offset: 0, file: file.name, todo: 0 };
    const spine = tag('itemref').map(e => items.get(e.getAttribute('idref'))).filter(Boolean), pages = [], where = new Map();
    for (const it of spine) {
      const d = dom(await text(it.p), 'text/html'), pg = { w: [], b: [], im: [] }; where.set(it.p, pages.length);
      const B = 'P,DIV,H1,H2,H3,H4,H5,H6,LI,BLOCKQUOTE,SECTION,ARTICLE,UL,OL,TR,TABLE,DT,DD,DL,FIGURE,FIGCAPTION,ASIDE,PRE,BODY,HR,HEADER,FOOTER'.split(','); let cur = null, glue = false;
      const shut = () => { if (cur && pg.w.length > cur.s) { cur.e = pg.w.length; pg.b.push(cur); } cur = null; glue = false; };
      const walk = async (el, f, t) => { for (const n of el.childNodes) {
        if (n.nodeType === 3) { const s = n.textContent; for (const part of s.split(/(\s+)/)) { if (!part) continue; if (/^\s+$/.test(part)) { glue = false; continue; } if (!cur) cur = { t, s: pg.w.length, e: 0 }; if (glue) pg.w[pg.w.length - 1][5] |= 4; pg.w.push([part, 0, 0, 0, 0, f]); glue = true; } }
        else if (n.nodeType === 1) { const T = n.tagName.toUpperCase(); if (/^(SCRIPT|STYLE|HEAD|TITLE)$/.test(T)) continue;
          if (T === 'IMG' || T === 'IMAGE') { const h = n.getAttribute('src') || n.getAttribute('xlink:href') || n.getAttribute('href'), src = h && !/^(data|https?):/.test(h) && await picture(join(it.p, h), 900, .8); if (src) { shut(); pg.b.push({ t: 'img', k: pg.im.length, s: 0, e: 0 }); pg.im.push({ src }); } continue; }
          if (T === 'BR') { shut(); continue; } const block = B.includes(T); if (block) shut();
          await walk(n, f | (/^(B|STRONG)$/.test(T) ? 1 : 0) | (/^(I|EM|CITE)$/.test(T) ? 2 : 0), /^H[1-6]$/.test(T) ? 'h' : T === 'LI' ? 'li' : t); if (block) shut(); } } };
      await walk(d.body, 0, 'p'); shut(); if (pg.b.length) pages.push(pg); else where.delete(it.p);
    }
    if (!pages.length) throw Error('no text was found in it');
    const toc = [], nav = [...items.values()].find(i => /\bnav\b/.test(i.props)), ncx = [...items.values()].find(i => /ncx/.test(i.type || ''));
    const link = (base, h, t, d) => { const p = where.get(join(base, h)) ?? where.get(decodeURIComponent(join(base, h))); if (p !== undefined && t.trim()) toc.push({ t: t.trim().replace(/\s+/g, ' '), p, d }); };
    try { if (nav) { const d = dom(await text(nav.p), 'text/html'); for (const a of (d.querySelector('nav[epub\\:type=toc]') || d.querySelector('nav') || d).querySelectorAll('a[href]')) link(nav.p, a.getAttribute('href'), a.textContent, 0); } else if (ncx) for (const e of dom(await text(ncx.p), 'text/xml').getElementsByTagName('navPoint')) link(ncx.p, e.getElementsByTagName('content')[0].getAttribute('src'), e.getElementsByTagName('text')[0].textContent, 0); } catch { }
    const cov = [...items.values()].find(i => /cover-image/.test(i.props)) || items.get(tag('meta').find(e => e.getAttribute('name') === 'cover')?.getAttribute('content')); if (cov) m.cover = await picture(cov.p, 280, .75);
    m.n = pages.length; await Store.putSource(id, 'epub', file); await Store.putContent(id, { pages, toc, offset: null }); await Store.putMeta(m); return m;
  },

  // ---- text recognition, one book at a time ----
  pump() { if (this.busy || !Store.local) return; const o = Store.ocr && Store.books.find(b => b.todo && !b.hold && b.src === 'pdf' && !b.away), m = o || Polish.next(); if (!m) return Again.wrap(); this.busy = true; (o ? this.recognise(m) : Polish.run(m)).catch(e => { console.error(e); if ((m.mended || 0) < Polish.VER && !m.redo && !m.todo) m.mended = Polish.VER; else m.hold = 1; Store.putMeta(m).catch(() => {}); App.toast(`${m.title}: ${e.message}`); }).finally(() => { this.busy = false; this.jobs.delete(m.id); App.nudge(); Worm.nudge(); this.pump(); }); },
  async readPage(pdf, i, old) {
    const p = await pdf.getPage(i + 1), cv = await this.paint(p, 2600), ask = async c => { const r = await fetch('/api/ocr', { method: 'POST', headers: { 'X-Marginalia': '1' }, body: await this.jpeg(c, .92) }); if (!r.ok) throw Error((await r.json()).error); return Core.fromTsv(await r.text()); }, shaky = q => q.w.filter(w => w[5] & 8).length / Math.max(1, q.w.length);
    let pg = await ask(cv); const s = shaky(pg); if (pg.w.length > 20 && s > .035 && s < .6) { const f = await this.paint(p, 3400); this.flatten(f); const two = await ask(f); f.width = 1; if (two.w.length > pg.w.length * .85 && shaky(two) < s * .85) pg = two; } // faded or unevenly lit: even it out and look again
    pg.r = old.r; pg.im = old.im || [];
    if (Core.unreadable(pg)) { const k = this.ink(cv); if (!(pg.im.length && pg.w.length)) pg.pg = k.share < .004 ? 2 : 1; if (pg.pg) { pg.w = []; pg.l = []; } if (k.box) pg.box = k.box; }
    else for (const b of Core.tables(pg)) if (!pg.im.some(x => Math.abs(x.y - b.y) < 200 && Math.abs(x.h - b.h) < 400)) pg.im.push({ ...b, src: this.crop(cv, b, 1400) });
    if (/temporarily unavailable|limited preview|not part of this book preview/i.test(pg.w.map(w => w[0]).join(' '))) { pg.pg = 3; pg.w = []; pg.l = []; } cv.width = 1; p.cleanup(); return pg; },
  flatten(c) { // even out shadows and yellowing: divide by the blurred page behind the ink
    const W = c.width, H = c.height, g = c.getContext('2d', { willReadFrequently: true }), k = 28, w = Math.max(2, Math.round(W / k)), h = Math.max(2, Math.round(H / k)), d = g.getImageData(0, 0, W, H), px = d.data, bg = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = []; for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) { const o = (Math.min(H - 1, Math.floor((y + (j + .5) / 5) * H / h)) * W + Math.min(W - 1, Math.floor((x + (i + .5) / 5) * W / w))) * 4; v.push(px[o] * .3 + px[o + 1] * .59 + px[o + 2] * .11); } v.sort((a, b) => a - b); bg[y * w + x] = Math.max(60, v[19]); }
    for (let y = 0; y < H; y++) { const fy = Math.min(h - 1.001, Math.max(0, (y + .5) * h / H - .5)), y0 = fy | 0, ty = fy - y0; for (let x = 0; x < W; x++) { const fx = Math.min(w - 1.001, Math.max(0, (x + .5) * w / W - .5)), x0 = fx | 0, tx = fx - x0, a = y0 * w + x0, b = (bg[a] * (1 - tx) + bg[a + 1] * tx) * (1 - ty) + (bg[a + w] * (1 - tx) + bg[a + w + 1] * tx) * ty, o = (y * W + x) * 4, v = (px[o] * .3 + px[o + 1] * .59 + px[o + 2] * .11) / b; px[o] = px[o + 1] = px[o + 2] = Math.max(0, Math.min(255, (v - .28) / .62 * 255)); } } g.putImageData(d, 0, 0); return c; },
  async recognise(m) {
    const c = await Store.getContent(m.id), pdf = await this.openPdf(await Store.getSource(m.id, 'pdf')), todo = c.pages.map((p, i) => p.n ? i : -1).filter(i => i >= 0), total = todo.length; let done = 0;
    this.job(m.id, 'Recognizing text', 0, total);
    const save = async () => { this.finish(m, c); await Store.putContent(m.id, c); await Store.putMeta(m); Reader.refresh(m.id, c); };
    const work = async () => { while (todo.length && !m.hold && Store.books.includes(m)) { const i = todo.shift(), pg = await this.readPage(pdf, i, c.pages[i]); pg.rr = Polish.VER;
      c.pages[i] = pg; this.job(m.id, 'Recognizing text', ++done, total); if (done % 20 === 0) await save(); } };
    try { await Promise.all(Array.from({ length: Store.workers }, work)); } finally { if (Store.books.includes(m)) await save(); pdf.destroy(); }
    if (!m.todo) App.toast(`${m.title} is ready to resize and highlight`);
  },

  // ---- book packs: a slimmer copy for the phone ----
  async makePack(m, pics) {
    const c = await Store.getContent(m.id), zip = new JSZip(), meta = { ...m }; for (const k of ['hold', 'redo', 'proof', 'first', 'rough', 'odd', 'fixes', 'hints', 'why', 'ears', 'vec']) delete meta[k];
    if (pics && m.kind === 'pdf') { const blob = await Store.getSource(m.id, m.src);
      if (m.src === 'zip') { const z = await JSZip.loadAsync(blob); for (const f of z.file(/^pages\//)) zip.file(f.name, await f.async('uint8array'), { compression: 'STORE' }); }
      else { const pdf = await this.openPdf(blob); for (let i = 0; i < m.n; i++) { if (c.pages[i].pg === 3) continue; App.notice(`Packing ${m.title}: page ${i + 1} of ${m.n}`); const p = await pdf.getPage(i + 1); zip.file(`pages/${i}.jpg`, await (await this.jpeg(await this.paint(p, 1500), .55)).arrayBuffer(), { compression: 'STORE' }); p.cleanup(); } pdf.destroy(); }
      meta.src = 'zip'; } else meta.src = '';
    zip.file('marginalia.json', JSON.stringify({ v: 1, meta, content: { ...c, pages: c.pages.map(({ held, ...p }) => p) }, highlights: Store.hl.filter(h => h.book === m.id), ...Skin.bundle() }), { compression: 'DEFLATE' });
    return zip.generateAsync({ type: 'blob' });
  },
  async addPack(file) {
    let zip = await JSZip.loadAsync(file); if (zip.file('book.zip')) { file = await zip.file('book.zip').async('blob'); zip = await JSZip.loadAsync(file); } const j = zip.file('marginalia.json'); if (!j) throw Error('it isn’t a Psychonautica book pack');
    const d = JSON.parse(await j.async('string')); if (!/^[0-9a-f]{16}$/.test(d.meta?.id) || !Array.isArray(d.content?.pages)) throw Error('this pack is damaged');
    const had = Store.books.find(b => b.id === d.meta.id), m = d.meta; delete m.away;
    if (had && !had.away && had.src === 'pdf') m.src = 'pdf'; else if (m.src) await Store.putSource(m.id, 'zip', file);
    await Store.putContent(m.id, d.content); await Store.putMeta(m); Skin.adopt(d); await App.mergeIn(d.highlights || [], [], true); return m;
  },
};
