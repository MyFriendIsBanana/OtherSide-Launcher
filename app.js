import { Engine, unlock, Said, Stopped } from './engine.js';
const local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), q = new URLSearchParams(location.search);
const BASE = local && q.get('base') || 'https://raw.githubusercontent.com/MyFriendIsBanana/OtherSide-Game/web/', OPFS = local && q.has('opfs');
const PLAY = 'otherside://play', FOLDER = 'OtherSide', $ = id => document.getElementById(id), e = new Engine(BASE);
let keys = null, busy = false, online = false, saved = null, ready = false, error = null, hint = null, trying = false, prompt = null, booted = false;

// ---- what the browser remembers: the folder and the keys (the browser itself cannot read them out), never the password
const db = new Promise((ok, no) => { const r = indexedDB.open('otherside', 1); r.onupgradeneeded = () => r.result.createObjectStore('k'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const act = async (mode, f) => { const t = (await db).transaction('k', mode), r = f(t.objectStore('k')); return new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error); }); };
const recall = k => act('readonly', s => s.get(k)).catch(() => null), remember = (k, v) => act('readwrite', s => s.put(v, k)).catch(() => { }), forget = k => act('readwrite', s => s.delete(k)).catch(() => { });

const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', ',') + ' МБ';
const can = OPFS || 'showDirectoryPicker' in window;
function say(x) {
  console.error(x);
  if (x instanceof Stopped) return 'Зупинено. Далі продовжить з цього місця';
  if (x instanceof Said) return x.message;
  switch (x.name) {
    case 'NoModificationAllowedError': case 'InvalidModificationError': return 'Файл зайнятий. Закрий гру й спробуй ще раз';
    case 'QuotaExceededError': return 'Не вистачає місця на диску';
    case 'NotAllowedError': return 'Браузер не дозволив писати в папку. Натисни ще раз і дозволь';
    case 'NotFoundError': return 'Папку гри не знайдено. Обери її ще раз';
    case 'AbortError': return 'Браузер або захист Windows не дав записати файл';
    case 'NetworkError': return 'Зв\'язок із GitHub обривається. Натисни ще раз: продовжить з цього місця';
  }
  return 'Щось пішло не так: ' + x.message;
}

function card(title, text, steps) {
  const c = $('card'); c.replaceChildren(); c.hidden = !title; if (!title) return;
  const h = document.createElement('h2'); h.textContent = title; c.append(h);
  if (text) { const p = document.createElement('p'); p.textContent = text; c.append(p); }
  if (steps) { const o = document.createElement('ol'); for (const s of steps) { const l = document.createElement('li'); l.textContent = s; o.append(l); } c.append(o); }
}
function news() {
  const n = $('news'); n.replaceChildren();
  for (const w of (e.net?.news || []).slice(0, 3)) { const a = document.createElement('article'), h = document.createElement('h3'), b = document.createElement('b'), u = document.createElement('ul'); b.textContent = w.v; h.append(b, w.t); for (const s of w.l || []) { const l = document.createElement('li'); l.textContent = s; u.append(l); } a.append(h, u); n.append(a); }
}

/** One place that knows what the big button does now. */
function step() {
  if (!can) return 'wrong'; if (!booted) return 'wait'; if (busy) return 'busy'; if (!keys) return e.shell ? 'lock' : 'offline';
  if (!e.dir) return saved ? 'allow' : 'choose'; if (!e.net) return e.installed && ready ? 'play' : 'offline';
  if (!e.installed) return 'install'; if (!e.fresh) return 'update'; return ready ? 'play' : 'first';
}
function paint() {
  const s = step(), T = { wrong: ['Потрібен Chrome або Edge', '…'], wait: ['Шукаю зв\'язок…', '…'], busy: [e.now, 'Зупинити'], lock: ['Вхід', trying ? 'Перевіряю…' : 'Увійти'], offline: ['Немає зв\'язку', 'Спробувати ще'], allow: ['Дозволь відкрити папку гри', 'Продовжити'], choose: ['Обери, куди поставити гру', 'Обрати папку'], install: ['Гру ще не встановлено', 'Встановити'], update: [`Є нова версія ${e.net?.version || ''}`, 'Оновити'], first: ['Гру встановлено', 'Я запустив'], play: ['Готово до гри', 'Грати'] }[s];
  $('status').textContent = T[0]; const g = $('go'); g.textContent = T[1]; g.disabled = s === 'wrong' || s === 'wait' || trying; g.className = s === 'busy' ? 'calm' : '';
  const C = s === 'wrong' ? ['Цей браузер не вміє ставити ігри', 'Відкрий цю сторінку в Chrome або Edge на комп\'ютері з Windows.'] : s === 'choose' ? ['Куди поставити гру', `Обери звичайну папку, наприклад «Ігри» на диску D. Усередині з'явиться папка ${FOLDER}. Системні папки браузер не дозволяє.`] : s === 'first' ? ['Перший запуск', 'Один раз відкрий гру вручну. Далі її запускатиме кнопка «Грати».', [`Відкрий папку «${e.dir?.name || FOLDER}», яку ти обрав.`, `Двічі клацни «${e.net?.exe || 'ParanormalCoop.exe'}».`, 'Повернись сюди й натисни «Я запустив».']] : hint || [];
  card(...C); $('ask').hidden = s !== 'lock'; $('news').hidden = !keys || !e.net || !$('card').hidden;
  $('small').textContent = busy ? '' : error || (s === 'install' && e.net ? `Приблизно ${mb(e.net.packs.reduce((a, k) => a + k.s, 0))}` : ''); $('small').className = error && !busy ? 'bad' : '';
  if (!busy) { $('bar').style.width = '0'; $('pct').textContent = ''; }
  $('check').hidden = busy || !e.dir || !e.installed || !e.net; $('folder').hidden = busy || !keys || !(e.dir || saved); $('forget').hidden = busy || !keys; $('app').hidden = !prompt; $('ver').textContent = e.disk.version || e.net?.version || '';
}
let was = 0, at = 0, speed = 0;
setInterval(() => {
  if (!busy) return; const k = e.all > 0 ? Math.min(1, Math.max(0, e.done / e.all)) : 0; $('status').textContent = e.stop ? 'Зупиняю…' : e.now; $('bar').style.width = k * 100 + '%'; $('pct').textContent = e.all > 0 ? Math.floor(k * 100) + '%' : '';
  if (e.now !== 'Завантажую') { at = 0; $('small').textContent = ''; return; } const t = performance.now(); if (!at) { at = t; was = e.done; speed = 0; return; }
  if (t - at > 900) { const v = Math.max(0, e.done - was) * 1000 / (t - at); speed = speed ? speed * .7 + v * .3 : v; was = e.done; at = t; }
  const left = speed > 1000 ? Math.round((e.all - e.done) / speed) : 0; $('small').textContent = `${mb(e.done)} з ${mb(e.all)}` + (speed > 1000 ? ` · ${mb(speed)}/с · ще ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '');
}, 200);

async function take(dir) { await e.use(dir); ready = await e.known(); }
async function choose() {
  let d; if (OPFS) d = await navigator.storage.getDirectory(); else try { d = await showDirectoryPicker({ id: 'otherside', mode: 'readwrite' }); } catch (x) { if (x.name === 'AbortError') return; throw x; }
  if (d.name !== FOLDER) d = await d.getDirectoryHandle(FOLDER, { create: true }); await take(d); saved = d; await remember('dir', d); navigator.storage?.persist?.();
}
async function run(full) {
  busy = true; error = null; hint = null; paint(); const idle = await navigator.wakeLock?.request('screen').catch(() => null);
  try { await e.update(full); ready = await e.known(); } catch (x) { error = say(x); } finally { busy = false; idle?.release?.(); paint(); }
}
async function connect() {
  error = null; try { await e.look(); online = true; } catch (x) { online = false; error = say(x); }
  if (online && keys && keys.check !== e.shell.check) { keys = null; await forget('keys'); error = 'Пароль змінився, введи новий'; }
  if (online && keys) try { await e.unpack(keys); news(); } catch (x) { error = say(x); }
}
async function enter() {
  const w = $('word').value; if (!w.trim()) { $('word').focus(); return; } trying = true; error = null; paint();
  try { const k = await unlock(w, e.shell); if (!k) { await new Promise(r => setTimeout(r, 700)); error = 'Пароль не підходить'; } else { keys = k; await e.unpack(k); news(); $('word').value = ''; if ($('keep').checked) await remember('keys', k); else await forget('keys'); } }
  catch (x) { keys = null; error = say(x); } trying = false; paint(); if (!keys) $('word').focus();
}
/** Windows starts the game by its own address. A page cannot see whether it did - only that the window lost the focus. */
function play() {
  error = null; hint = null; let left = false; const gone = () => { left = true; }; addEventListener('blur', gone, { once: true }); location.href = PLAY;
  setTimeout(() => { removeEventListener('blur', gone); if (left || document.hidden) return; hint = ['Гра не відкрилась?', 'Відкрий її один раз вручну: так Windows знову згадає, де вона.', [`Відкрий папку «${e.dir?.name || FOLDER}».`, `Двічі клацни «${e.disk.exe || 'ParanormalCoop.exe'}».`]]; paint(); }, 4000);
}
async function press() {
  const s = step(); try {
    if (s === 'lock') await enter(); else if (s === 'busy') { e.stop = true; } else if (s === 'offline') { booted = false; paint(); await connect(); booted = true; }
    else if (s === 'allow') { if (await saved.requestPermission({ mode: 'readwrite' }) === 'granted') { await take(saved); if (e.installed && e.net && !e.fresh) return run(false); } } else if (s === 'choose') { error = null; await choose(); if (e.dir && e.net && !e.fresh) return run(false); }
    else if (s === 'install' || s === 'update') return run(false); else if (s === 'first') { ready = await e.known(); error = ready ? null : 'Гра ще не запускалась. Відкрий її з папки'; } else if (s === 'play') play();
  } catch (x) { error = say(x); if (x.name === 'NotFoundError') { saved = null; e.dir = null; await forget('dir'); } } paint();
}
$('go').onclick = press; $('ask').onsubmit = x => { x.preventDefault(); if (!trying) enter(); }; $('check').onclick = () => run(true);
$('folder').onclick = async () => { try { error = null; await choose(); } catch (x) { error = say(x); } paint(); };
$('forget').onclick = async () => { await forget('keys'); keys = null; e.net = null; error = null; paint(); $('word').focus(); };
$('app').onclick = async () => { const p = prompt; prompt = null; await p.prompt(); paint(); };
addEventListener('beforeinstallprompt', x => { x.preventDefault(); prompt = x; paint(); }); addEventListener('appinstalled', () => { prompt = null; paint(); });
addEventListener('beforeunload', x => { if (busy) x.preventDefault(); });
addEventListener('focus', async () => { if (!busy && e.dir && !ready) try { ready = await e.known(); if (ready) { error = null; paint(); } } catch { } });

(async () => {
  paint(); if (!can) return; if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
  keys = await recall('keys') || null; saved = await recall('dir') || null; await connect();
  if (saved) try { if (!saved.queryPermission || await saved.queryPermission({ mode: 'readwrite' }) === 'granted') await take(saved); } catch (x) { if (x.name === 'NotFoundError') { saved = null; await forget('dir'); } }
  booted = true; paint(); if (step() === 'lock') $('word').focus(); if (e.dir && e.installed && e.net && !e.fresh) run(false);
})();
