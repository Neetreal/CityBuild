// Временная проба: пускает ли служба PeerJS и передаёт ли записки
import { chromium } from 'playwright-core';
const out = []; const say = (s) => { out.push(s); console.log(s); }; const esc = (s) => s.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const p = await b.newPage();
await p.route('https://neetreal.github.io/**', (r) => r.fulfill({ contentType: 'text/html', body: '<p>проба</p>' })); await p.goto('https://neetreal.github.io/CityBuild/blank.html');
const start = new Date().toISOString();
// Двенадцать подключений с шагом в 10 с, каждое ждёт до конца пробы
const res = await p.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const l = []; const rnd = () => Math.random().toString(36).slice(2, 12);
  const dial = (id, note) => { const x = { note, id, t0: performance.now(), open: -1, OPEN: -1, other: [], close: '', got: [] }; const ws = new WebSocket(`wss://0.peerjs.com/peerjs?key=peerjs&id=${id}&token=${rnd()}&version=1.5.5`); const at = () => Math.round(performance.now() - x.t0); ws.onopen = () => (x.open = at()); ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'OPEN') x.OPEN = at(); else if (m.type === 'OFFER') x.got.push(at()); else x.other.push(`${m.type} ${at()}`); }; ws.onclose = (e) => (x.close = `${e.code} ${e.reason} ${at()}`); x.ws = ws; setInterval(() => ws.readyState === 1 && ws.send('{"type":"HEARTBEAT"}'), 5000); l.push(x); return x; };
  for (let k = 0; k < 12; k++) { dial((k % 2 ? 'citybuild-' : 'neetreal-citybuild-') + rnd(), `№${k + 1}`); await wait(10000); }
  await wait(60000);
  const up = l.filter((x) => x.OPEN >= 0 && x.ws.readyState === 1); const sent = [];
  // Каждый готовый пишет следующему
  up.forEach((x, k) => { const to = up[(k + 1) % up.length]; to.asked = performance.now() - to.t0; if (to !== x) { x.ws.send(JSON.stringify({ type: 'OFFER', dst: to.id, payload: 'x'.repeat(2000) })); sent.push(1); } }); await wait(15000);
  return { rows: l.map((x) => `${x.note}: соединение ${x.open} мс, пустили ${x.OPEN < 0 ? 'НЕТ' : `через ${x.OPEN} мс`}; ${x.close ? `закрыто ${x.close}` : 'держится'}; ${x.other.join()} записка ${x.got.length ? `дошла за ${Math.round(x.got[0] - x.asked)} мс` : x.asked ? 'НЕ дошла' : '—'}`), sent: sent.length };
});
say(`начали ${start}`); for (const r of res.rows) say(r); say(`отправлено записок ${res.sent}`);
const id = await fetch('https://0.peerjs.com/peerjs/id').then(async (r) => `${r.status} ${(await r.text()).slice(0, 60)} ${r.headers.get('server')} ${r.headers.get('cf-ray') ?? ''}`).catch(String); say(`адрес /id: ${id}`);
await b.close(); console.log(`::notice title=PeerJS::${esc(out.join('\n'))}`); process.exit(0);
