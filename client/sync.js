import { reconcileElements, restoreElements, CaptureUpdateAction, isInvisiblySmallElement } from '@excalidraw/excalidraw';
import { beats, accepts, MAX_ELEMENT } from '../src/rules.js';
import { originals, ready, sendOriginal, shrink, toDataURL } from './images.js';

const LIVE_MS = 80;      // how often cursors and unfinished drags are sent
const SAVE_IDLE = 400;   // save this long after the last change...
const SAVE_MAX = 3000;   // ...or at least this often while changes keep coming
const key = (e) => `${e.version}:${e.versionNonce}`;

/**
 * Connects an Excalidraw canvas to its board on the server.
 *
 * Excalidraw gives every element a version, and its own reconcileElements picks
 * the winner when two people change the same one. Changes go out twice: quickly
 * to whoever is watching (not stored), then once when they settle (stored).
 */
export class Sync {
  constructor({ url, filesUrl, name, onState }) {
    Object.assign(this, { url, filesUrl, name, onState });
    this.api = null; this.status = 'connecting'; this.role = 'view'; this.title = ''; this.me = null;
    this.peers = new Map();
    this.sent = new Map();     // id -> version others have seen
    this.saved = new Map();    // id -> version the server has stored
    this.waiting = new Map();  // changes from others to something being edited here
    this.unsaved = new Map();  // id -> { by, k }: seen from someone else, not yet stored
    this.inflight = new Map(); this.n = 0;
    this.files = new Map();    // fileId -> 'busy' | 'have' | time to try again
    this.retry = 0;
  }

  start(api) {
    this.api = api;
    this.open();
    const on = (t, f) => addEventListener(t, f);
    on('online', () => this.status === 'offline' && this.open());
    on('pagehide', () => this.save());
    on('beforeunload', (e) => { if (this.dirty().length || this.photosLeft().length) { this.save(); e.preventDefault(); } });
    setInterval(() => {
      if (this.ws?.readyState !== 1) return;
      if (Date.now() - this.heard > 70_000) return this.lost(); // a dead line that never closed
      this.ws.send('ping');
    }, 30_000);
    setInterval(() => { this.flushWaiting(); this.syncFiles(); this.syncOriginals(); }, 700);
  }

  state() { this.onState({ photos: this.photosLeft().length > 0, status: this.status, role: this.role, title: this.title, name: this.name, people: this.peers.size + 1, dirty: this.dirty().length > 0 }); }
  setStatus(s) { this.status = s; this.state(); }

  // ---- connection ----
  open() {
    clearTimeout(this.timer);
    const ws = (this.ws = new WebSocket(this.url));
    this.heard = Date.now();
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', name: this.name }));
    ws.onmessage = (e) => { if (ws !== this.ws) return; this.heard = Date.now(); if (e.data !== 'pong') this.receive(JSON.parse(e.data)); };
    ws.onclose = (e) => {
      if (ws !== this.ws) return;
      const end = { 4404: 'missing', 4429: 'full', 4403: e.reason === 'denied' ? 'denied' : 'signin' }[e.code];
      if (end) { this.ws = null; document.activeElement?.blur(); /* closes an open text box cleanly */ return this.setStatus(end); }
      this.lost();
    };
  }
  lost() {
    const ws = this.ws; this.ws = null; ws?.close();
    this.peers.clear(); this.inflight.clear(); this.showPeople();
    this.setStatus('offline');
    this.timer = setTimeout(() => this.open(), Math.min(30_000, 500 * 2 ** this.retry++) * (0.7 + Math.random() * 0.6));
  }
  post(m) {
    if (this.status !== 'live' || this.ws?.readyState !== 1) return false;
    this.ws.send(JSON.stringify(m)); return true;
  }

  // ---- outgoing ----
  elements() { return this.api?.getSceneElementsIncludingDeleted() ?? []; }

  get canEdit() { return this.role !== 'view'; }

  dirty() {
    if (!this.canEdit) return [];
    return this.elements().filter((e) => this.saved.get(e.id) !== key(e)
      && (this.saved.has(e.id) || !(e.isDeleted || isInvisiblySmallElement(e))) // never saved and already gone: nothing to say
      && this.unsaved.get(e.id)?.k !== key(e));
  }

  changed() { // called on every canvas change, often many times a second
    if (this.ignore) return;
    this.queueLive();
    if (this.checking) return;
    this.checking = setTimeout(() => {
      this.checking = null;
      const dirty = this.dirty(), sig = dirty.map(key).join();
      // Other people's cursors also land here; only real changes restart the wait.
      if (!dirty.length || (sig === this.lastSig && this.dirtySince)) return;
      this.lastSig = sig;
      const now = Date.now();
      this.dirtySince ??= now;
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => this.save(), Math.min(SAVE_IDLE, Math.max(0, this.dirtySince + SAVE_MAX - now)));
      this.state();
    }, 60);
  }

  pointer({ pointer, button }) { this.cursor = [Math.round(pointer.x), Math.round(pointer.y), pointer.tool, button]; this.cursorDirty = true; this.queueLive(); }

  queueLive() {
    if (!this.peers.size || this.liveTimer) return; // alone on the board: send nothing
    this.liveTimer = setTimeout(() => {
      this.liveTimer = null;
      const els = !this.canEdit ? [] : this.elements().filter((e) => this.sent.get(e.id) !== key(e) && (this.sent.has(e.id) || !(e.isDeleted || isInvisiblySmallElement(e))));
      if (!els.length && !this.cursorDirty) return;
      const m = { t: 'live' };
      if (this.cursorDirty) m.c = this.cursor;
      // Big changes, such as a large paste, go out with the save instead.
      if (els.length && els.length <= 300 && JSON.stringify(els).length < 500_000) { m.els = els; for (const e of els) this.sent.set(e.id, key(e)); }
      this.cursorDirty = false;
      this.post(m);
    }, LIVE_MS);
  }

  save() {
    clearTimeout(this.saveTimer); this.dirtySince = null;
    if (this.status !== 'live') return;
    let els = [], size = 0;
    const flush = () => {
      if (!els.length) return;
      const n = ++this.n;
      if (this.post({ t: 'save', n, els })) this.inflight.set(n, els.map((e) => [e.id, key(e)]));
      els = []; size = 0;
    };
    const going = new Map([...this.inflight.values()].flat());
    for (const e of this.dirty()) {
      if (going.get(e.id) === key(e)) continue;
      const len = JSON.stringify(e).length;
      if (!accepts(e) || len > MAX_ELEMENT) { this.refuse(e); continue; }
      if (size + len > 800_000) flush();
      els.push(e); size += len;
    }
    flush();
  }
  refuse(e) {
    this.saved.set(e.id, key(e));
    this.api.setToast({ message: 'One item could not be saved. It may be too large, or a kind this board does not accept.', duration: 6000 });
  }

  /** Who made and changed these, after saving what is not saved yet. */
  info(ids, file) {
    this.save();
    const n = ++this.n; this.asked ??= new Map();
    return new Promise((ok, no) => {
      if (!this.post({ t: 'info', n, ids, file })) return no(new Error('You are offline. Try again when you are connected.'));
      const end = setTimeout(() => { this.asked.delete(n); no(new Error('The server did not answer. Try again in a moment.')); }, 8000);
      this.asked.set(n, (m) => { clearTimeout(end); this.asked.delete(n); ok(m); });
    });
  }

  setTitle(t) { this.title = t; this.titleDirty = !this.post({ t: 'title', title: t }); this.state(); }
  setName(n) { this.name = n; this.post({ t: 'name', name: n }); this.showPeople(); this.state(); }

  // ---- incoming ----
  receive(m) {
    switch (m.t) {
      case 'init': {
        this.me = m.me; this.name = m.me.name.replace(/ \(guest\)$/, ''); this.role = m.role; this.retry = 0; this.peers = new Map(m.peers.map((p) => [p.id, p]));
        if (this.titleDirty) this.titleDirty = false; else this.title = m.title;
        this.inflight.clear(); this.unsaved.clear();
        this.saved = new Map(m.els.map((e) => [e.id, key(e)]));
        for (const e of m.els) this.sent.set(e.id, key(e));
        const first = !this.loaded; this.loaded = true;
        this.merge(m.els);
        this.status = 'live';
        if (this.title !== m.title) this.post({ t: 'title', title: this.title });
        this.showPeople(); this.changed(); this.syncFiles(); this.state();
        if (first) { this.api.history.clear(); if (m.els.some((e) => !e.isDeleted)) this.api.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.8, animate: false }); }
        break;
      }
      case 'ack':
        for (const [id, k] of this.inflight.get(m.n) ?? []) this.saved.set(id, k);
        this.inflight.delete(m.n);
        if (m.newer.length) { for (const e of m.newer) this.saved.set(e.id, key(e)); this.merge(m.newer); }
        if (m.refused.length) this.api.setToast({ message: 'Some items could not be saved. This board may be full.', duration: 6000 });
        this.state();
        break;
      case 'saved':
        for (const e of m.els) { this.saved.set(e.id, key(e)); this.unsaved.delete(e.id); }
        this.merge(m.els); this.state();
        break;
      case 'live':
        if (m.els) { for (const e of m.els) this.unsaved.set(e.id, { by: m.by, k: key(e) }); this.merge(m.els); }
        if (m.c && this.peers.has(m.by)) { this.peers.get(m.by).at = m.c; this.showPeople(); }
        break;
      case 'join':
        this.peers.set(m.peer.id, { ...this.peers.get(m.peer.id), ...m.peer });
        this.showPeople(); this.state(); break;
      case 'leave':
        this.peers.delete(m.id);
        for (const [id, u] of this.unsaved) if (u.by === m.id) this.unsaved.delete(id); // they left mid-change: whoever remains saves it
        this.showPeople(); this.changed(); this.state(); break;
      case 'role':
        if ((m.role === 'view') !== (this.role === 'view')) this.api.setToast({ message: m.role === 'view' ? 'You can now only view this board.' : 'You can now edit this board.', duration: 5000 });
        this.role = m.role; this.state(); break;
      case 'info': this.asked?.get(m.n)?.(m); break;
      case 'title': this.title = m.title; this.state();
    }
  }

  merge(els) {
    for (const e of els) if (beats(e, this.waiting.get(e.id))) this.waiting.set(e.id, e);
    this.flushWaiting();
  }

  /** Excalidraw holds on to elements being edited here, so those are retried. */
  flushWaiting() {
    if (!this.waiting.size) return;
    // In stacking order, or restoreElements would renumber (and so re-save) them.
    const order = [...this.waiting.values()].sort((a, b) => (a.index === b.index ? (a.id < b.id ? -1 : 1) : (a.index ?? '') < (b.index ?? '') ? -1 : 1));
    const incoming = restoreElements(order, null), local = this.elements();
    const have = new Map(local.map((e) => [e.id, e]));
    const news = incoming.filter((e) => beats(e, have.get(e.id)));
    if (news.length) {
      const next = reconcileElements(local, news, this.api.getAppState());
      const after = new Map(next.map((e) => [e.id, e]));
      for (const e of news) if (after.get(e.id) && !beats(e, after.get(e.id))) { this.waiting.delete(e.id); this.sent.set(e.id, key(e)); }
      this.api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.NEVER });
    }
    for (const e of incoming) if (!news.includes(e)) this.waiting.delete(e.id);
    this.syncFiles();
  }

  showPeople() {
    const map = new Map();
    if (this.me) map.set(this.me.id, { id: this.me.id, socketId: this.me.id, username: this.name, isCurrentUser: true });
    for (const p of this.peers.values()) map.set(p.id, { id: p.id, socketId: p.id, username: p.name, ...(p.at ? { pointer: { x: p.at[0], y: p.at[1], tool: p.at[2] }, button: p.at[3] } : {}) });
    this.api?.updateScene({ collaborators: map, captureUpdate: CaptureUpdateAction.NEVER });
  }

  // ---- images ----
  syncFiles() {
    if (this.status !== 'live') return;
    const local = this.api.getFiles(), now = Date.now();
    for (const e of this.elements()) {
      if (e.type !== 'image' || e.isDeleted || !e.fileId) continue;
      const f = this.files.get(e.fileId), here = local[e.fileId];
      if (f === 'busy' || (typeof f === 'number' && f > now)) continue;
      if (here && f !== 'have') { if (this.canEdit) this.upload(e.fileId, here); }
      else if (here && this.canEdit && e.status !== 'saved') this.markSaved(e.fileId);
      else if (!here && f !== 'have' && e.status === 'saved') this.download(e.fileId);
    }
  }
  async upload(id, file) {
    this.files.set(id, 'busy');
    try {
      const blob = await (ready.has(id) ? (await fetch(file.dataURL)).blob() : shrink(file));
      const res = await fetch(`${this.filesUrl}/${id}`, { method: 'PUT', headers: { 'content-type': blob.type }, body: blob });
      if (!res.ok) throw Object.assign(new Error(), { status: res.status });
      this.files.set(id, 'have'); this.markSaved(id);
    } catch (err) {
      const final = [413, 415, 507].includes(err.status);
      this.files.set(id, Date.now() + (final ? 1e9 : 5000));
      if (final) this.api.setToast({ message: err.status === 507 ? 'This board has no room for more images.' : 'That image could not be stored. Others will not see it.', duration: 6000 });
    }
  }
  /** Photos on this board whose original is not on the server yet. */
  photosLeft() {
    if (!originals.size || !this.api) return [];
    const used = new Set(this.elements().filter((e) => e.type === 'image' && !e.isDeleted).map((e) => e.fileId));
    return [...originals.keys()].filter((id) => used.has(id));
  }
  originalUrl(id) { return `${this.filesUrl}/${id}/original`; }
  /** One at a time, after the light copy, so that others see the photo first. */
  async syncOriginals() {
    if (this.sending || this.status !== 'live' || !this.canEdit || Date.now() < (this.nextPhoto ?? 0)) return;
    const id = this.photosLeft().find((f) => this.files.get(f) === 'have');
    if (!id) return;
    this.sending = true; this.state();
    try {
      const problem = await sendOriginal(this.originalUrl(id), originals.get(id));
      originals.delete(id); this.photoTries = 0;
      if (problem) this.api.setToast({ message: problem, duration: 8000 });
    } catch { this.photoTries = (this.photoTries ?? 0) + 1; this.nextPhoto = Date.now() + Math.min(60_000, 3000 * 2 ** this.photoTries); }
    this.sending = false; this.state();
  }
  /** Tells everyone the image can be fetched now. */
  markSaved(id) {
    this.api.updateScene({
      elements: this.elements().map((e) => (e.type === 'image' && e.fileId === id && e.status !== 'saved' ? { ...e, status: 'saved', version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } : e)),
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }
  async download(id) {
    this.files.set(id, 'busy');
    try {
      const res = await fetch(`${this.filesUrl}/${id}`);
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      this.api.addFiles([{ id, mimeType: blob.type, dataURL: await toDataURL(blob), created: Date.now() }]);
      this.files.set(id, 'have');
    } catch { this.files.set(id, Date.now() + 4000); }
  }
}
