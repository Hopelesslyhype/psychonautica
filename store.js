// Where things are kept. On a computer: files in the "My Library" folder, through server.py.
// On the phone page: this browser for books, plus the page's own private database for highlights.
const HOME = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.port !== '';
const Store = {
  books: [], hl: [], notes: [], glossary: [], relics: [], checkins: [], cards: [], projects: [], quests: [], atlas: [], holes: [], camps: [], gists: [], samples: [], quizzes: [], news: {}, settings: {}, ocr: false, workers: 2, local: HOME, cloud: null, dl: null, folder: '', warn: '',
  defaults: { look: 'labradorite', style: 'apa', font: 'lora', head: '', just: false, para: 0, bold: 0, flush: false, caps: 'illuminated', page: { kind: 'theme' }, marks: null, marksAt: 0, myLooks: [], size: 20, line: 1.6, width: 700, cols: 'auto', mode: {}, pos: {}, seen: {}, fit: '', zoom: 1, tone: 'plain', trail: {}, done: {}, moods: {}, ai: { base: '', model: '' }, offer: true, relicsOn: true, shelves: [], shelf: '', format: '', sort: 'recent', myRelics: [], motion: true, ui: '', orn: '', newCards: 12, hero: null, cast: [], castOff: [], cheer: true, holesOn: true, lights: { on: false, follow: 'mood' } },
  async init() {
    let s = {};
    if (HOME) {
      const r = await (await fetch('/api/state')).json();
      this.books = r.books; this.hl = r.highlights; for (const k of ['notes', 'glossary', 'relics', 'checkins', 'cards', 'projects', 'quests', 'atlas', 'holes', 'camps', 'gists', 'samples', 'quizzes']) this[k] = r[k] || []; s = r.settings; this.version = r.version; this.born = r.born; this.news = r.news || {}; this.ocr = r.ocr; this.workers = r.workers; this.folder = r.folder;
    } else {
      try {
        this.idb = await new Promise((ok, no) => { const q = indexedDB.open('marginalia', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
        for (const [k, v] of await this.all()) { if (k.startsWith('meta:')) this.books.push(v); if (k.startsWith('hl:')) this.hl.push(v); if (k === 'settings') s = v; }
        navigator.storage?.persist?.().catch(() => {});
      } catch { this.idb = null; this.mem = new Map(); this.warn = 'This browser won’t keep books between visits here, so add your book pack again next time.'; }
    }
    this.settings = { ...this.defaults, ...s };
  },
  all() { return new Promise((ok, no) => { const o = [], q = this.idb.transaction('kv').objectStore('kv').openCursor(IDBKeyRange.bound('hl:', 'settings')); q.onsuccess = () => { const c = q.result; if (!c) return ok(o); if (!/^source:/.test(c.key)) o.push([c.key, c.value]); c.continue(); }; q.onerror = () => no(q.error); }); },
  kv(mode, fn) { if (!this.idb) return Promise.resolve(fn(null)); return new Promise((ok, no) => { const t = this.idb.transaction('kv', mode), q = fn(t.objectStore('kv')); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); }); },
  set(k, v) { return this.kv('readwrite', s => s ? s.put(v, k) : void this.mem.set(k, v)); },
  async get(k) { return this.idb ? this.kv('readonly', s => s.get(k)) : this.mem.get(k); },
  del(k) { return this.kv('readwrite', s => s ? s.delete(k) : void this.mem.delete(k)); },
  // hold every save back while the library is being merged, then reload
  gate: null, freeze() { let open; const g = new Promise(r => open = r); this.gate = g; return () => { this.gate = null; open(); }; },
  async settle() { this.flush(); Notes.flush?.(); for (let i = 0; i < 50; i++) { const L = Object.values(this.queue).map(q => q.busy).filter(Boolean); if (!L.length) return; await Promise.allSettled(L); } },
  async put(path, body) { if (this.gate) await this.gate; const r = await fetch('/api/f/' + path, { method: 'PUT', headers: { 'X-Marginalia': '1' }, body: body instanceof Blob ? body : JSON.stringify(body) }); if (!r.ok) throw Error('Could not save. Is the Psychonautica window still open?'); },
  // one write at a time per file, always the newest version
  queue: {}, later(name, job) { const q = this.queue[name] ||= {}; q.job = job; if (q.busy) return q.busy; return q.busy = (async () => { try { while (q.job) { const j = q.job; q.job = null; await j(); } } finally { q.busy = null; } })(); },
  async putMeta(m) { const i = this.books.findIndex(b => b.id === m.id); if (i < 0) this.books.push(m); else this.books[i] = m;
    if (HOME) return this.later('meta' + m.id, () => this.put(`books/${m.id}/meta.json`, m));
    await this.set('meta:' + m.id, m); this.up('books', m.id, m); },
  putContent(id, c) { return HOME ? this.later('content' + id, () => this.put(`books/${id}/content.json`, c)) : this.set('content:' + id, c); },
  async getContent(id) { if (!HOME) return this.get('content:' + id); const r = await fetch(`/api/f/books/${id}/content.json`); return r.ok ? r.json() : null; },
  putSource(id, ext, blob) { return HOME ? this.put(`books/${id}/source.${ext}`, blob) : this.set('source:' + id, blob); },
  async getSource(id, ext) { if (!ext) return null; if (!HOME) return (await this.get('source:' + id)) || null; const r = await fetch(`/api/f/books/${id}/source.${ext}`); return r.ok ? r.blob() : null; },
  async delBook(id) { this.books = this.books.filter(b => b.id !== id);
    if (HOME) return fetch('/api/book/' + id, { method: 'DELETE', headers: { 'X-Marginalia': '1' } });
    for (const k of ['meta:', 'content:', 'source:']) await this.del(k + id); this.cloud?.doc('books/' + id).delete().catch(() => {}); },
  saveHl(list) { for (const h of list) { const i = this.hl.findIndex(x => x.id === h.id); if (i < 0) this.hl.push(h); else this.hl[i] = h; }
    if (HOME) return this.later('hl', () => this.put('highlights.json', this.hl));
    for (const h of list) this.up('highlights', h.id, h); return Promise.all(list.map(h => this.set('hl:' + h.id, h))); },
  // notes, glossary, relics, checkins: computer only
  saveList(name, items) { for (const x of [].concat(items)) { const i = this[name].findIndex(y => y.id === x.id); if (i < 0) this[name].push(x); else this[name][i] = x; } return this.later(name, () => this.put(name + '.json', this[name])); },
  async api(path, body, signal) { let r; try { r = await fetch('/api/' + path, body === undefined ? {} : { method: 'POST', headers: { 'X-Marginalia': '1' }, body: JSON.stringify(body), signal }); } catch (e) { if (e.name === 'AbortError') throw e; throw Error('Can’t reach Psychonautica. Is its black window still open?'); } const d = await r.json().catch(() => ({})); if (!r.ok) throw Error(d.error || 'Something went wrong.'); return d; },
  saveSettings() { clearTimeout(this.st); this.st = setTimeout(() => this.flush(), 700); },
  flush() { if (!this.st) return; clearTimeout(this.st); this.st = 0; const s = this.settings; (HOME ? this.later('settings', () => this.put('settings.json', s)) : this.set('settings', s)).catch(() => {}); },
  up(col, id, v) { if (!this.cloud) return; const plain = JSON.parse(JSON.stringify(v)); this.later('c' + col + id, () => this.cloud.doc(col + '/' + id).set(plain)).catch(() => this.onWarn?.('Saved on this device, but not backed up yet.')); },
  // the phone page: connect to its private database, then even out both sides
  async connect(changed) {
    if (HOME || !window.claude?.use) return;
    this.dl = await claude.use('downloads').catch(() => null); changed();
    const db = await claude.use('db').catch(() => null); if (!db) return;
    try {
      const [h, b] = await Promise.all([db.collection('highlights').get(), db.collection('books').get()]);
      this.cloud = db; if (h.metadata?.fromCache) return;
      const far = h.docs.map(d => JSON.parse(JSON.stringify(d.data()))), r = Core.merge(this.hl, far);
      const take = [...r.add, ...r.update, ...r.conflicts.filter(c => c.theirs.updated > c.mine.updated).map(c => c.theirs)];
      for (const x of far) if (x.deleted && !this.hl.some(y => y.id === x.id)) take.push(x);
      for (const x of take) { const i = this.hl.findIndex(y => y.id === x.id); if (i < 0) this.hl.push(x); else this.hl[i] = x; this.set('hl:' + x.id, x).catch(() => {}); }
      const known = new Map(far.map(x => [x.id, x.updated])); for (const x of this.hl) if (known.get(x.id) !== x.updated) this.up('highlights', x.id, x);
      const have = new Set(this.books.map(x => x.id)); for (const d of b.docs) if (!have.has(d.id)) this.books.push({ ...JSON.parse(JSON.stringify(d.data())), away: 1 });
      const there = new Set(b.docs.map(d => d.id)); for (const m of this.books) if (!there.has(m.id)) this.up('books', m.id, m);
      changed();
    } catch (e) { console.warn(e); }
  },
  // your own pictures live in the library's "pictures" folder
  picUrl: id => /^[a-z0-9]{4,30}\.(jpg|png|webp|gif)$/.test(id || '') && HOME ? '/api/f/pictures/' + id : '',
  async putPicture(blob, ext) { const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + '.' + ext; await this.put('pictures/' + id, blob); return id; },
  async save(name, blob) {
    if (this.dl) { try { await this.dl.save({ filename: name, data: blob }); return true; } catch (e) { if (e.code !== 'declined') throw Error(e.code === 'host_unavailable' ? 'This app can’t save files. Open the page in your phone’s browser and try again.' : 'That file could not be saved here.'); return false; } }
    if (!HOME && window.claude) throw Error('Saving files isn’t available in this view.');
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); return true;
  },
};
addEventListener('pagehide', () => Store.flush()); document.addEventListener('visibilitychange', () => document.hidden && Store.flush());
