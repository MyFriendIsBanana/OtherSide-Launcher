// The web launcher of "The Other Side": the lock, the list of files, and the way from the net into the folder of the game.
// The same locked files as the old launcher takes (format 2): AES-256-CBC, HMAC-SHA256, PBKDF2, gzip.
export const STATE = 'weblauncher.json', READY = 'web_ready.json';
const S = crypto.subtle, ascii = s => new TextEncoder().encode(s);
export const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
export const sha = async b => hex(await S.digest('SHA-256', b));
export const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
export class Said extends Error {} // a message for the person, in their language
export class Stopped extends Error {}

/** The password makes the keys. Neither the password nor anything one could read out of the browser is kept. */
export async function unlock(password, door) {
  const p = await S.importKey('raw', ascii(password.trim()), 'PBKDF2', false, ['deriveBits']);
  const root = await S.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: un64(door.salt), iterations: door.iter }, p, 256);
  const h = await S.importKey('raw', root, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sub = n => S.sign('HMAC', h, ascii(n)), check = b64(await sub('check'));
  if (check !== door.check) return null;
  return {
    check,
    enc: await S.importKey('raw', await sub('enc'), 'AES-CBC', false, ['decrypt']),
    mac: await S.importKey('raw', await sub('mac'), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  };
}
export async function open(keys, box) {
  const n = box.length - 32;
  if (n < 32 || !await S.verify('HMAC', keys.mac, box.subarray(n), box.subarray(0, n))) throw new Error('box');
  return new Uint8Array(await S.decrypt({ name: 'AES-CBC', iv: box.subarray(0, 16) }, keys.enc, box.subarray(16, n)));
}
export const gunzip = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

/** A path from the net never leaves the folder of the game. */
export const good = p => typeof p === 'string' && p.length > 0 && !/[:\\]|^\//.test(p) && p.split('/').every(x => x && x !== '.' && x !== '..');

export class Engine {
  constructor(base) { this.base = base.replace(/\/?$/, '/'); this.shell = null; this.net = null; this.dir = null; this.disk = { version: null, files: {} }; this.stop = false; this.now = ''; this.done = 0; this.all = 0; this.size = 0; }
  get installed() { return !!this.disk.version; }
  get fresh() { return this.installed && !!this.net && this.disk.version === this.net.version; }

  async look() {
    const r = await fetch(this.base + 'manifest.json?t=' + Date.now(), { cache: 'no-store' }).catch(e => { throw Object.assign(new Error(e.message), { name: 'NetworkError' }); }); if (!r.ok) throw new Error('manifest ' + r.status);
    const m = await r.json(); if (m.format !== 2 || !(m.iter >= 10000 && m.iter <= 5000000)) throw new Error('manifest'); this.shell = m;
  }
  async unpack(keys) {
    const m = JSON.parse(new TextDecoder().decode(await gunzip(await open(keys, un64(this.shell.body)))));
    if (!Array.isArray(m.files) || !Array.isArray(m.packs) || !m.files.every(f => good(f.p)) || !m.packs.every(k => k.e.every(e => e.f >= 0 && e.f < m.files.length))) throw new Error('manifest');
    this.keys = keys; this.net = m;
  }

  // ---- the folder
  async use(dir) { for await (const _ of dir.keys()) break; /* is it still there? */ this.dir = dir; this.disk = { version: null, files: {} }; try { const d = JSON.parse(await (await (await dir.getFileHandle(STATE)).getFile()).text()); if (d && d.files) this.disk = d; } catch (e) { if (e.name !== 'NotFoundError' && !(e instanceof SyntaxError)) throw e; } if (this.disk.version && !await this.file(this.disk.exe || 'ParanormalCoop.exe')) this.disk.version = null; }
  async known() { return !!await this.file(READY); } // the game has been here and told Windows its name
  async save() { const w = await (await this.dir.getFileHandle(STATE, { create: true })).createWritable(); await w.write(JSON.stringify(this.disk)); await w.close(); }
  async at(path, create) { const l = path.split('/'); let d = this.dir; for (const x of l.slice(0, -1)) d = await d.getDirectoryHandle(x, { create }); return [d, l[l.length - 1]]; }
  async file(path) { try { const [d, n] = await this.at(path, false); return await (await d.getFileHandle(n)).getFile(); } catch (e) { if (e.name === 'NotFoundError' || e.name === 'TypeMismatchError') return null; throw e; } }
  halt() { if (this.stop) throw new Stopped(); }

  async get(rel, more) {
    let last;
    for (let i = 0; i < 12; i++) { // v134: a line that breaks is no reason to give up on 760 MB
      this.halt(); let got = 0;
      try {
        const r = await fetch(this.base + rel, { cache: 'no-store' }); if (r.status === 404) throw Object.assign(new Error(rel + ' 404'), { gone: true }); if (!r.ok) throw new Error(rel + ' ' + r.status);
        const parts = [], rd = r.body.getReader();
        for (;;) { const { done, value } = await rd.read(); if (done) break; if (this.stop) { rd.cancel(); throw new Stopped(); } parts.push(value); got += value.length; more(value.length); }
        const b = new Uint8Array(got); let o = 0; for (const p of parts) { b.set(p, o); o += p.length; } return b;
      } catch (e) { if (e instanceof Stopped) throw e; more(-got); last = e; if (e.gone) break; for (let ms = Math.min(12000, 900 * (i + 1)); ms > 0; ms -= 300) { this.halt(); await new Promise(q => setTimeout(q, 300)); } }
    }
    throw last.name === 'TypeError' ? Object.assign(new Error(last.message), { name: 'NetworkError' }) : last;
  }

  /** Brings the folder to the state of the list. full = trust nothing, read every file. */
  async update(full) {
    const { files, packs } = this.net, bad = new Map(); this.stop = false; this.done = this.all = 0; this.now = 'Перевіряю файли';
    for (let i = 0; i < files.length; i++) {
      this.halt(); const f = files[i], k = this.disk.files[f.p], h = await this.file(f.p);
      if (full || !k || !h || k.h !== f.h || h.size !== f.s || h.lastModified !== k.t) bad.set(i, { f, have: h, left: 0 });
      this.done = i; this.all = files.length;
    }
    // of a changed file only the changed pieces: the others are already there
    this.now = full ? 'Перевіряю файли' : 'Шукаю, що змінилось'; this.done = 0; this.all = packs.reduce((a, k) => a + k.e.reduce((b, e) => b + (bad.has(e.f) ? e.n : 0), 0), 0);
    const need = [];
    for (const k of packs) {
      const l = [];
      for (const e of k.e) {
        const b = bad.get(e.f); if (!b) continue; this.halt(); let ok = false;
        if (b.have && b.have.size >= e.o + e.n) ok = await sha(await b.have.slice(e.o, e.o + e.n).arrayBuffer()) === e.h;
        if (!ok) { l.push(e); b.left++; } this.done += e.n;
      }
      if (l.length) need.push({ k, l });
    }
    this.size = need.reduce((a, q) => a + q.k.s, 0);
    if (bad.size) { this.disk.version = null; for (const b of bad.values()) if (b.left || !b.have || b.have.size !== b.f.s) delete this.disk.files[b.f.p]; await this.save(); }
    const settle = async b => { const h = await this.file(b.f.p); if (!h || h.size !== b.f.s) throw new Error('size ' + b.f.p); this.disk.files[b.f.p] = { s: b.f.s, t: h.lastModified, h: b.f.h }; };
    const pen = b => b.pen ||= (async () => { const [d, n] = await this.at(b.f.p, true), w = await (await d.getFileHandle(n, { create: true })).createWritable({ keepExistingData: true }); await w.truncate(b.f.s); return w; })();
    const shut = async b => { if (b.pen && !b.shut) { b.shut = true; await (await b.pen).close(); } };
    for (const b of bad.values()) if (!b.left) { if (!b.have || b.have.size !== b.f.s) { await pen(b); await shut(b); } await settle(b); }
    this.now = 'Завантажую'; this.done = 0; this.all = this.size; let fail = null, next = 0;
    const work = async () => {
      while (next < need.length && !fail) {
        const { k, l } = need[next++];
        try {
          let box; for (let t = 0; ; t++) { box = await this.get(k.u, n => { this.done += n; }); if (await sha(box) === k.h) break; this.done -= box.length; if (t >= 2) throw new Said('Файл прийшов пошкодженим. Спробуй ще раз'); }
          const raw = await gunzip(await open(this.keys, box)); let at = 0;
          for (const e of k.e) { if (l.includes(e)) { const b = bad.get(e.f), part = raw.subarray(at, at + e.n); if (await sha(part) !== e.h) throw new Said('Файл прийшов пошкодженим. Спробуй ще раз'); await (await pen(b)).write({ type: 'write', position: e.o, data: part }); if (--b.left === 0) { await shut(b); await settle(b); } } at += e.n; }
        } catch (e) { fail ||= e; }
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    if (fail) { for (const b of bad.values()) try { await shut(b); } catch { } try { await this.save(); } catch { } throw fail; } // what has come stays: next time it goes on from here
    this.now = 'Прибираю старе'; const keep = new Set(files.map(f => f.p));
    for (const p of Object.keys(this.disk.files)) if (!keep.has(p)) { if (good(p)) try { const [d, n] = await this.at(p, false); await d.removeEntry(n); } catch { } delete this.disk.files[p]; }
    this.disk.version = this.net.version; this.disk.exe = this.net.exe; await this.save(); this.now = '';
  }
}
