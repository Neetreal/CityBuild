// Временная проба: что служба PeerJS передаёт — настоящие звонки её библиотеки и записки разного вида
import { readFileSync } from 'node:fs'; import { chromium } from 'playwright-core';
const out = []; const say = (s) => { out.push(s); console.log(s); }; const esc = (s) => s.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const page = async () => { const p = await (await b.newContext()).newPage(); await p.route('https://neetreal.github.io/**', (r) => r.fulfill({ contentType: 'text/html', body: '<p>проба</p>' })); await p.goto('https://neetreal.github.io/CityBuild/blank.html'); await p.addScriptTag({ content: readFileSync('node_modules/peerjs/dist/peerjs.min.js', 'utf8') }); return p; };
const [p, q] = [await page(), await page()]; say(new Date().toISOString());
// 1. Настоящая библиотека PeerJS: звоним с одной страницы на другую
for (let k = 0; k < 3; k++) {
  const id = `neetreal-citybuild-probe${Math.random().toString(36).slice(2, 9)}`;
  const host = await q.evaluate((id) => new Promise((ok) => { const x = new Peer(id); const t0 = performance.now(); x.on('open', () => ok(`хозяин на связи через ${Math.round(performance.now() - t0)} мс`)); x.on('error', (e) => ok('хозяин: ' + e.type)); x.on('connection', (c) => c.on('data', (d) => c.send('эхо ' + d))); setTimeout(() => ok('хозяин: 40 с без ответа'), 40000); }), id);
  const guest = await p.evaluate((id) => new Promise((ok) => { const x = new Peer(); const t0 = performance.now(); const at = () => Math.round(performance.now() - t0); let up = -1; x.on('error', (e) => ok(`гость: ${e.type} ${at()} мс`)); x.on('disconnected', () => ok(`гость: служба отключила ${at()} мс`)); x.on('open', () => { up = at(); const c = x.connect(id, { reliable: true, serialization: 'raw' }); c.on('open', () => { const t = at(); c.on('data', (d) => ok(`гость на связи через ${up} мс, соединение ${t} мс, ${d}`)); c.send('привет'); }); }); setTimeout(() => ok(`гость: на связи ${up} мс, соединения нет за 40 с`), 40000); }), id);
  say(`библиотека №${k + 1}: ${host}; ${guest}`);
}
// 2. Записки разного вида по одной на пару подключений
const kinds = { 'строка 200': ['OFFER', 's', 200], 'строка 2000': ['OFFER', 's', 2000], 'объект 200': ['OFFER', 'o', 200], 'объект 2000': ['OFFER', 'o', 2000], 'как у библиотеки 200': ['OFFER', 'sdp', 200], 'как у библиотеки 3000': ['OFFER', 'sdp', 3000], 'ответ как у библиотеки': ['ANSWER', 'sdp', 1500], 'адрес как у библиотеки': ['CANDIDATE', 'cand', 200], 'адрес-строка': ['CANDIDATE', 's', 1000], 'адрес-объект': ['CANDIDATE', 'o', 1000], 'как у библиотеки 12000': ['OFFER', 'sdp', 12000], 'не тому': ['OFFER', 'sdp', 200, 'net-takogo'] };
for (const [name, [type, form, size, to]] of Object.entries(kinds)) {
  say(`${name}: ` + await p.evaluate(async ([type, form, size, to]) => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const rnd = () => Math.random().toString(36).slice(2, 12); const fill = 'v=0 a=candidate '.repeat(Math.ceil(size / 16)).slice(0, size);
    const dial = () => { const x = { id: 'citybuild-' + rnd(), up: false, close: '', got: [] }; x.ws = new WebSocket(`wss://0.peerjs.com/peerjs?key=peerjs&id=${x.id}&token=${rnd()}&version=1.5.5`); x.ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'OPEN') x.up = true; else x.got.push([m.type, JSON.stringify(m).length, performance.now()]); }; x.ws.onclose = (e) => (x.close = `закрыто ${e.code} ${e.reason}`); return x; };
    const a = dial(), c = dial(); for (let k = 0; k < 100 && !(a.up && c.up); k++) await wait(100); if (!(a.up && c.up)) return 'не пустили';
    const cid = 'dc_' + rnd(); const payload = form === 's' ? fill : form === 'o' ? { d: fill } : form === 'cand' ? { candidate: { candidate: fill, sdpMLineIndex: 0, sdpMid: '0' }, type: 'data', connectionId: cid } : { sdp: { type: type.toLowerCase(), sdp: fill }, type: 'data', connectionId: cid, label: cid, reliable: true, serialization: 'raw' };
    const t = performance.now(); a.ws.send(JSON.stringify({ type, payload, dst: to ?? c.id })); await wait(4000); const r = `${c.got.length ? `ДОШЛО за ${Math.round(c.got[0][2] - t)} мс (${c.got[0][0]}, ${c.got[0][1]} Б)` : 'не дошло'}; отправитель ${a.close || 'на связи'}${a.got.length ? ' ответ ' + a.got[0][0] : ''}`; a.ws.close(); c.ws.close(); return r;
  }, [type, form, size, to]).catch((e) => String(e).slice(0, 200)));
}
await b.close(); for (let k = 0; k < out.length; k += 9) console.log(`::notice title=PeerJS ${k / 9 + 1}::${esc(out.slice(k, k + 9).join('\n'))}`); process.exit(0);
