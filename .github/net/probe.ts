// Временная проба: какие бесплатные службы живы и что они позволяют. Запускается на машине GitHub.
import { createHash, webcrypto } from 'node:crypto';
import WS from 'ws';
import { mqtt } from '../../src/web/mqtt';

const ORIGIN = 'https://neetreal.github.io';
globalThis.WebSocket = class extends WS { constructor(u: string, p?: string | string[]) { super(u, p, { origin: ORIGIN, handshakeTimeout: 12000 }); } } as unknown as typeof WebSocket;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const out: string[] = [];
const say = (s: string) => { out.push(s); console.log(s); };
const top = () => 'citybuild/' + Buffer.from(webcrypto.getRandomValues(new Uint8Array(12))).toString('hex');

async function tryMqtt(name: string, url: string, login = '') {
  const topic = top(); const t0 = Date.now(); const got = new Map<number, number>(); let up = 0; let down = 0; let big = 0; let order = 0; let last = -1;
  const line = mqtt(url, login, topic, { up: () => (up = Date.now() - t0), down: () => (down = Date.now() - t0), hear: (d) => { const v = new DataView(d.buffer, d.byteOffset); const n = v.getUint32(0); if (n >= 1000) big++; else got.set(n, Date.now() - Number(v.getBigUint64(4))); if (n < last) order++; last = n; } });
  const msg = (n: number, size: number) => { const b = new Uint8Array(size); const v = new DataView(b.buffer); v.setUint32(0, n); v.setBigUint64(4, BigInt(Date.now())); webcrypto.getRandomValues(b.subarray(12)); return b; };
  for (let k = 0; k < 120 && !up && !down; k++) await wait(100);
  if (!up) { line.close(); return say(`MQTT ${name}: НЕТ (${down ? `закрыли через ${down} мс` : 'молчит 12 с'})`); }
  for (let k = 0; k < 100; k++) { line.send(topic, msg(k, 300)); await wait(100); }
  await wait(1500); const lat = [...got.values()].sort((a, b) => a - b); const t1 = Date.now();
  for (let k = 0; k < 14; k++) line.send(topic, msg(1000 + k, 16000));
  for (let k = 0; k < 100 && big < 14 && !down; k++) await wait(100);
  say(`MQTT ${name}: вход ${up} мс; 10/с по 300 Б: дошло ${lat.length}/100, путь туда-обратно ${lat[lat.length >> 1]} мс, худший ${lat.at(-1)}; 14×16 КБ: дошло ${big} за ${Date.now() - t1} мс; не по порядку ${order}; ${down ? `ОБОРВАЛИ на ${down} мс` : 'держит'}`);
  line.close();
}

async function tryPeer(k: number) {
  const id = `neetreal-citybuild-probe${Math.random().toString(36).slice(2, 10)}`; const t0 = Date.now();
  const ws = new WS(`wss://0.peerjs.com/peerjs?key=peerjs&id=${id}&token=abc${k}&version=1.5.5`, { origin: ORIGIN, handshakeTimeout: 15000 }); let sock = 0; let open = 0; let back = 0; let err = '';
  ws.on('open', () => (sock = Date.now() - t0)); ws.on('error', (e) => (err = e.message)); let sent = 0;
  ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.type === 'OPEN') { open = Date.now() - t0; sent = Date.now(); ws.send(JSON.stringify({ type: 'OFFER', dst: id, payload: { d: 'x'.repeat(3000) } })); } else if (m.type === 'OFFER') back = Date.now() - sent; });
  for (let j = 0; j < 300 && !back && !err; j++) await wait(100);
  say(`PeerJS №${k}: соединение ${sock} мс, OPEN ${open} мс, записка себе ${back} мс ${err}`); ws.close();
}

async function tryNostr(url: string, schnorr: any) {
  const topic = top(); const t0 = Date.now(); const ws = new WS(url, { origin: ORIGIN, handshakeTimeout: 10000 }); let sock = 0; let eose = 0; let own = 0; let got = 0; let note = ''; let err = ''; let sent = 0;
  const sk = webcrypto.getRandomValues(new Uint8Array(32)); const pub = Buffer.from(schnorr.getPublicKey(sk)).toString('hex');
  const event = async (content: string) => { const e = { pubkey: pub, created_at: Math.floor(Date.now() / 1000), kind: 27643, tags: [['x', topic]], content }; const id = createHash('sha256').update(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content])).digest(); return JSON.stringify(['EVENT', { ...e, id: id.toString('hex'), sig: Buffer.from(await schnorr.signAsync(new Uint8Array(id), sk)).toString('hex') }]); };
  ws.on('open', () => { sock = Date.now() - t0; ws.send(JSON.stringify(['REQ', 'a', { kinds: [27643], '#x': [topic] }])); }); ws.on('error', (e) => (err = e.message.slice(0, 60)));
  ws.on('message', async (d) => { let m: any; try { m = JSON.parse(String(d)); } catch { return; } if (m[0] === 'EOSE' && !eose) { eose = Date.now() - t0; sent = Date.now(); ws.send(await event('первая')); } else if (m[0] === 'EVENT') { got++; own ||= Date.now() - sent; } else if (m[0] === 'OK' && !m[2]) note ||= String(m[3]).slice(0, 70); else if (m[0] === 'CLOSED' || m[0] === 'NOTICE' || m[0] === 'AUTH') note ||= `${m[0]} ${String(m[2] ?? m[1]).slice(0, 60)}`; });
  for (let j = 0; j < 120 && !own && !err && !(note && j > 40); j++) await wait(100);
  if (own) { for (let k = 0; k < 12; k++) ws.send(await event('y'.repeat(4000))); await wait(3000); }
  say(`Nostr ${url.slice(6)}: ${own ? `ок, соединение ${sock}, готов ${eose}, своя записка ${own} мс, из 12 по 4 КБ пришло ${got - 1}` : `НЕТ (${err || note || 'молчит'})`} ${own && note ? note : ''}`); ws.terminate();
}

async function tryRoad() {
  const { chromium } = await import('playwright-core' as string); const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const p = await b.newPage();
  await p.route('https://neetreal.github.io/**', (r: any) => r.fulfill({ contentType: 'text/html', body: '<p>проба</p>' })); await p.goto('https://neetreal.github.io/CityBuild/blank.html');
  const ask = (urls: string, username = '', credential = '') => p.evaluate(async ([urls, username, credential]: string[]) => { const t0 = performance.now(); const turn = urls.startsWith('turn'); const pc = new RTCPeerConnection({ iceServers: [turn ? { urls, username, credential } : { urls }], iceTransportPolicy: turn ? 'relay' : 'all' }); const l: string[] = []; const errs: string[] = []; pc.onicecandidate = (e) => { const c = e.candidate; if (c && c.type !== 'host') l.push(`${c.type} ${c.address}:${c.port} ${Math.round(performance.now() - t0)} мс`); }; (pc as any).onicecandidateerror = (e: any) => errs.push(`${e.errorCode} ${e.errorText}`.slice(0, 60)); pc.createDataChannel('a'); await pc.setLocalDescription(await pc.createOffer()); await new Promise((r) => setTimeout(r, 6000)); pc.close(); return l.join('; ') || `НЕТ ${errs[0] ?? ''}`; }, [urls, username, credential]);
  const stuns = ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478', 'stun:global.stun.twilio.com:3478', 'stun:stun.nextcloud.com:443', 'stun:stun.sipnet.ru:3478', 'stun:stun.sipnet.net:3478', 'stun:stun.rtc.yandex.net:3478', 'stun:stun.relay.metered.ca:80', 'stun:stun.miwifi.com:3478', 'stun:stun.voip.blackberry.com:3478', 'stun:freestun.net:3478', 'stun:stun.hot-chilli.net:3478', 'stun:stun.flashdance.cx:3478', 'stun:stun.framasoft.org:3478', 'stun:stun.telnyx.com:3478', 'stun:stun.linphone.org:3478'];
  const turns = [['turn:openrelay.metered.ca:80', 'openrelayproject', 'openrelayproject'], ['turn:openrelay.metered.ca:443?transport=tcp', 'openrelayproject', 'openrelayproject'], ['turns:openrelay.metered.ca:443?transport=tcp', 'openrelayproject', 'openrelayproject'], ['turn:freestun.net:3478', 'free', 'free'], ['turns:freestun.net:5350', 'free', 'free'], ['turn:eu-0.turn.peerjs.com:3478', 'peerjs', 'peerjsp']];
  const res = await Promise.all([...stuns.map(async (u) => `STUN ${u.slice(5)}: ${await ask(u)}`), ...turns.map(async (t) => `TURN ${t[0]}: ${await ask(t[0], t[1], t[2])}`)]); for (const r of res) say(r); await b.close();
}

const { schnorr } = await import('@noble/secp256k1' as string);
await Promise.all([
  tryMqtt('EMQX', 'wss://broker.emqx.io:8084/mqtt'), tryMqtt('HiveMQ', 'wss://broker.hivemq.com:8884/mqtt'), tryMqtt('Mosquitto', 'wss://test.mosquitto.org:8081/mqtt'), tryMqtt('shiftr', 'wss://public.cloud.shiftr.io', 'public'),
  tryMqtt('ConnectMQ', 'wss://broker.connectmq.com:8084/mqtt'), tryMqtt('Eclipse', 'wss://mqtt.eclipseprojects.io:443/mqtt'), tryMqtt('EMQX Китай', 'wss://broker-cn.emqx.io:8084/mqtt'), ...[1, 2, 3].map(tryPeer),
]);
const relays = ['yabu.me', 'soloco.nl', 'relay.wavlake.com', 'relay.snort.social', 'relay.primal.net', 'relay.notoshi.win', 'relay.nostrhub.fr', 'relay.nostr.net', 'relay.nostr.com', 'relay.mostro.network', 'relay.minibolt.info', 'relay.guggero.org', 'relay.fundstr.me', 'relay.dwadziesciajeden.pl', 'relay.ditto.pub', 'relay.angor.io', 'nostrelay.circum.space', 'nostr.sathoarder.com', 'nostr.overmind.lol', 'nostr.liberty.fans', 'nostr.hifish.org', 'nostr.data.haus', 'nostr.chaima.info', 'nostr.azzamo.net', 'nostr-pub.wellorder.net', 'nostr-01.yakihonne.com', 'no.str.cr', 'fanfares.nostr1.com', 'bucket.coracle.social', 'relay.damus.io', 'nos.lol', 'relay.nostr.band', 'nostr.mom', 'offchain.pub', 'nostr.bitcoiner.social', 'relay.nostrplebs.com', 'nostr.oxtr.dev', 'nostr.fmt.wiz.biz'];
await Promise.all(relays.map((r) => tryNostr(`wss://${r}`, schnorr).catch((e) => say(`Nostr ${r}: ${e}`))));
await tryRoad().catch((e) => say(`Chrome: ${e}`));
const esc = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
for (const [t, f] of [['MQTT и PeerJS', /^(MQTT|PeerJS)/], ['Nostr', /^Nostr/], ['STUN и TURN', /^(STUN|TURN|Chrome)/]] as const) console.log(`::notice title=${t}::${esc(out.filter((s) => f.test(s)).join('\n'))}`);
process.exit(0);
