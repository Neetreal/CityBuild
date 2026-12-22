// Временная проба: хозяин и друг на двух разных машинах GitHub, службы настоящие, игра собрана из этой ветки.
// npx tsx .github/net/two.mjs owner|friend
import { existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { mqtt } from '../../src/web/mqtt.ts';

const ROLE = process.argv[2]; const RUN = `citybuild-ci/${process.env.GITHUB_RUN_ID ?? 'local'}-${process.env.GITHUB_RUN_ATTEMPT ?? 1}`;
const LIVE = process.env.LIVE === '1'; const SITE = 'https://neetreal.github.io/CityBuild/';
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const t00 = Date.now();
const out = []; const say = (s) => { const l = `${((Date.now() - t00) / 1000).toFixed(0)}с ${s}`; out.push(l); console.log(l); };
const esc = (s) => s.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
const finish = (code = 0) => { let part = '', n = 1; const flush = () => { if (part) console.log(`::notice title=${ROLE} ${n++}::${esc(part)}`); part = ''; }; for (const l of out) { if (part.length + l.length > 1700) flush(); part += (part ? '\n' : '') + l; } flush(); setTimeout(() => process.exit(code), 500); };
setTimeout(() => { say('ВРЕМЯ ВЫШЛО'); finish(1); }, 11 * 60_000);

// --- Как две машины договариваются между собой: через HiveMQ и shiftr сразу ---
const heard = []; const lines = [];
for (const [url, login] of [['wss://broker.hivemq.com:8884/mqtt', ''], ['wss://public.cloud.shiftr.io', 'public'], ['wss://broker.emqx.io:8084/mqtt', '']]) {
  const dial = () => { const l = mqtt(url, login, `${RUN}/${ROLE}`, { up: () => lines.push(l), hear: (d) => heard.push(new TextDecoder().decode(d)), down: () => { const k = lines.indexOf(l); if (k >= 0) lines.splice(k, 1); clearInterval(b); setTimeout(dial, 3000); } }); const b = setInterval(() => l.beat(Date.now()), 500); }; dial();
}
const tell = (who, text) => { for (const l of lines) l.send(`${RUN}/${who}`, new TextEncoder().encode(text)); };

// --- Браузер ---
const HOSTS = { hivemq: 'broker.hivemq.com', shiftr: 'public.cloud.shiftr.io', emqx: 'broker.emqx.io', mosquitto: 'test.mosquitto.org', noslol: 'nos.lol', snort: 'relay.snort.social', damus: 'relay.damus.io' };
const NO_UDP = ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp'];
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2', woff: 'font/woff' };
const launch = (blocked = [], extra = []) => chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', ...(blocked.length ? ['--host-resolver-rules=' + blocked.map((n) => `MAP ${HOSTS[n]} ~NOTFOUND`).join(',')] : []), ...extra] });
async function open(b, url, tag) {
  const c = await b.newContext({ viewport: { width: 1280, height: 760 } });
  await c.addInitScript(() => {
    try { localStorage.setItem('cb:quality', 'low'); } catch {}
    for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements', 'clear']) { const f = WebGL2RenderingContext.prototype[k]; WebGL2RenderingContext.prototype[k] = function (...a) { if (this.canvas.width < 400) return f.apply(this, a); }; }
    let q = [], t = 0; window.requestAnimationFrame = (f) => { q.push(f); t ||= setTimeout(() => { const l = q; q = []; t = 0; for (const g of l) g(performance.now()); }, 200); return 1; };
  });
  if (!LIVE) await c.route(`${SITE}**`, (r) => { const f = `dist-web/${new URL(r.request().url()).pathname.slice('/CityBuild/'.length) || 'index.html'}`; return existsSync(f) ? r.fulfill({ contentType: TYPES[f.split('.').pop()] ?? 'application/octet-stream', body: readFileSync(f) }) : r.fulfill({ status: 404, body: '404' }); });
  const p = await c.newPage(); p.on('pageerror', (e) => say(`${tag} ОШИБКА ${String(e).slice(0, 200)}`)); p.on('console', (m) => { if (m.type() === 'error' && !/WebSocket connection to|favicon/.test(m.text())) say(`${tag} console ${m.text().slice(0, 200)}`); });
  await p.goto(url, { waitUntil: 'load' }); await p.waitForSelector('.menu, .fatal'); return p;
}
const text = (p, s) => p.locator(s).first().innerText();
const until = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await f()) return Date.now() - t; } catch { /* ещё нет */ } await wait(50); } return -1; };
const chat = async (p, s) => { await p.locator('.feed form input').fill(s); await p.locator('.feed form input').press('Enter'); };

async function owner() {
  const b = await launch(); const p = await open(b, SITE, 'хозяин');
  await p.fill('.menu .field input', 'Хозяин'); await p.locator('.menu-cols input').first().fill('долина'); await p.click('.menu-cols button:has-text("Основать")'); await p.waitForSelector('.founding', { timeout: 60000 }); await p.click('text=Показать хорошее место'); await wait(3500);
  for (const [dx, dy] of [[0, 0], [0, -30], [30, 0], [-30, 0], [0, 40]]) { await p.mouse.move(640 + dx, 380 + dy); await wait(600); await p.mouse.click(640 + dx, 380 + dy); await wait(800); if (await p.locator('.naming').count()) break; }
  await p.fill('.naming input', 'Проба'); await p.click('text=Основать город'); await p.waitForSelector('.shelf'); const link = p.url(); say(`город открыт ${link}`);
  await p.click('text=Позвать друга'); const d = await until(async () => (await text(p, '.invite')).includes('Город открыт'), 30000); say(`дверь открыта через ${d} мс`); await p.click('text=Позвать друга');
  const cdp = await p.context().newCDPSession(p); const { windowId } = await cdp.send('Browser.getWindowForTarget'); await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } }).catch((e) => say(`не свернуть: ${e}`)); await wait(500); say(`окно хозяина: ${await p.evaluate(() => document.visibilityState)}`);
  const reply = (t) => p.evaluate((t) => { const i = document.querySelector('.feed form input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, t); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit(); }, t);
  let last = ''; let answered = 0; let most = 0;
  while (!heard.includes('конец')) {
    tell('friend', link); await wait(100);
    const f = await p.evaluate(() => document.querySelector('.feed')?.innerText ?? ''); const m = [...f.matchAll(/пинг (\S+)/g)].at(-1)?.[1] ?? ''; if (m && m !== last) { last = m; answered++; await reply(`понг ${m}`); }
    const n = await p.locator('.face').count(); if (n > most) most = n;
  }
  say(`ответов на пинги ${answered}, больше всего игроков сразу ${most}, окно: ${await p.evaluate(() => document.visibilityState)}`); await b.close(); finish();
}

async function visit(link, name, blocked, extra = [], stay = 0) {
  const b = await launch(blocked, extra); const steps = [];
  try {
    const p = await open(b, link, name); const t0 = Date.now(); let step = '';
    const saw = await until(async () => { const t = (await text(p, '.menu-invite')).split('\n')[0]; if (t !== step) steps.push(`${((Date.now() - t0) / 1000).toFixed(1)} ${(step = t)}`); return t.includes('Проба, год'); }, 60000);
    if (saw < 0) { const r = await p.locator('.menu-report p').evaluateAll((l) => l.map((x) => x.textContent)).catch(() => []); return say(`${name}: НЕ ВОШЁЛ; ${steps.join(' → ')}; ${r.join().slice(0, 500)}`); }
    await p.fill('.menu .field input', name.slice(0, 20)); const t1 = Date.now(); await p.click('text=Войти к друзьям'); await p.waitForSelector('.shelf', { timeout: 60000 }); const inside = Date.now() - t1;
    await p.click('text=Позвать друга'); const mail = (await text(p, '.invite')).includes('через посредника'); await p.click('text=Позвать друга');
    const trips = []; for (let k = 0; k < 5; k++) { const id = `${name.replace(/\s/g, '')}${k}`; const t = Date.now(); await chat(p, `пинг ${id}`); const ms = await until(async () => (await text(p, '.feed')).includes(`понг ${id}`), 15000); trips.push(ms < 0 ? 'нет' : Date.now() - t); }
    let lost = 0; if (stay) { await p.locator('.speeds:not(.mini) button').last().click().catch(() => {}); const end = Date.now() + stay; while (Date.now() < end) { if (await p.locator('.lost').count()) lost++; await wait(250); } const id = `${name.replace(/\s/g, '')}z`; const t = Date.now(); await chat(p, `пинг ${id}`); const ms = await until(async () => (await text(p, '.feed')).includes(`понг ${id}`), 15000); trips.push(`после ${stay / 1000} с: ${ms < 0 ? 'нет' : Date.now() - t}`); }
    say(`${name}: увидел ${saw} мс, вошёл ${inside} мс, ${mail ? 'ЧЕРЕЗ ПОСРЕДНИКА' : 'НАПРЯМУЮ'}, чат туда-обратно ${trips.join(', ')} мс${stay ? `, без связи ${lost / 4} с` : ''}; ${steps.slice(0, -1).join(' → ')}`);
    await p.close({ runBeforeUnload: true }); await wait(500);
  } catch (e) { say(`${name}: СБОЙ ${String(e).slice(0, 300)}`); } finally { await b.close(); }
}
async function friend() {
  while (!heard.length) await wait(200); const link = heard[0]; say(`ссылка получена ${link}`); const all = Object.keys(HOSTS);
  await visit(link, 'обычный', [], [], 20000);
  await visit(link, 'без UDP', [], NO_UDP, 60000);
  for (const n of all) await visit(link, `только ${n}`, all.filter((x) => x !== n));
  for (const n of all.slice(0, 4)) await visit(link, `обход ${n}`, all.filter((x) => x !== n), NO_UDP, 15000);
  await visit(link.replace(/#.*/, '#ZZZZZ'), 'не туда', []);
  for (let k = 0; k < 10; k++) { tell('owner', 'конец'); await wait(300); } finish();
}
await (ROLE === 'owner' ? owner() : friend()).catch((e) => { say(`СБОЙ ${String(e.stack ?? e).slice(0, 600)}`); finish(1); });
