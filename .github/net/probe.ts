// Временная проба №2: в чьих сетях стоят службы и открываются ли они из разных стран (через check-host.net).
import { lookup } from 'node:dns/promises';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const urls = ['https://0.peerjs.com/peerjs/id', 'https://neetreal.github.io/CityBuild/', 'https://broker.hivemq.com:8884/mqtt', 'https://broker.emqx.io:8084/mqtt', 'https://test.mosquitto.org:8081/mqtt', 'https://public.cloud.shiftr.io/', 'https://broker.connectmq.com:8084/mqtt',
  ...['relay.snort.social', 'relay.primal.net', 'relay.mostro.network', 'relay.damus.io', 'nos.lol', 'relay.ditto.pub', 'bucket.coracle.social', 'offchain.pub', 'yabu.me', 'soloco.nl', 'nostr.data.haus', 'relay.nostr.com', 'nostr.sathoarder.com', 'relay.dwadziesciajeden.pl', 'relay.minibolt.info', 'nostr.overmind.lol', 'relay.nostrhub.fr', 'nostr.hifish.org', 'relay.angor.io', 'fanfares.nostr1.com'].map((h) => `https://${h}/`)];
const net = new Map<string, string>(); const seen = new Map<string, string>();
await Promise.all(urls.map(async (u, k) => { const h = new URL(u).hostname; try { const { address } = await lookup(h, 4); await wait(k * 120); const r: any = await (await fetch(`https://stat.ripe.net/data/prefix-overview/data.json?resource=${address}`)).json(); net.set(u, `${address} ${(r.data?.asns ?? []).map((a: any) => `AS${a.asn} ${a.holder}`).join(', ').slice(0, 46)}`); } catch (e) { net.set(u, String(e).slice(0, 60)); } }));
const json = { headers: { accept: 'application/json' } };
const all: any = await (await fetch('https://check-host.net/nodes/hosts', json)).json(); const nodes = Object.entries<any>(all.nodes).filter(([, v]) => ['ru', 'ua', 'kz', 'pl', 'by', 'de', 'tr', 'ge', 'md', 'lt', 'rs', 'am'].includes(v.location[0])).map(([n, v]) => [n, v.location[0], v.location[2]]);
console.log('узлы', nodes.map((n) => n.join(' ')).join('; '));
for (const u of urls) {
  try {
    const q = nodes.map((n) => `node=${n[0]}`).join('&'); const r: any = await (await fetch(`https://check-host.net/check-http?host=${encodeURIComponent(u)}&${q}`, json)).json(); if (!r.request_id) { seen.set(u, JSON.stringify(r).slice(0, 100)); await wait(3000); continue; }
    let res: any = {}; for (let k = 0; k < 9; k++) { await wait(2500); res = await (await fetch(`https://check-host.net/check-result/${r.request_id}`, json)).json(); if (Object.values(res).every((v) => v)) break; }
    const by = new Map<string, string[]>(); for (const [n, c] of nodes) { const v = res[n]?.[0]; const good = v && v[0] !== undefined && (v[3] || v[0] === 1); by.set(c, [...(by.get(c) ?? []), good ? `+${v[3] ?? ''}` : v ? `−(${String(v[2] ?? v.error ?? v).slice(0, 22)})` : '?']); }
    seen.set(u, [...by].map(([c, l]) => `${c} ${l.filter((x) => x[0] === '+').length}/${l.length}${l.find((x) => x[0] === '−') ?? ''}`).join(' '));
  } catch (e) { seen.set(u, String(e).slice(0, 80)); }
}
const lines = urls.map((u) => `${u.slice(8)} [${net.get(u)}] ${seen.get(u)}`); lines.push('узлы: ' + nodes.map((n) => `${n[1]}:${n[2]}`).join(', ')); console.log(lines.join('\n'));
const esc = (s: string) => s.replace(/%/g, '%25').replace(/\n/g, '%0A'); for (let k = 0; k < lines.length; k += 9) console.log(`::notice title=Сети ${k / 9 + 1}::${esc(lines.slice(k, k + 9).join('\n'))}`);
process.exit(0);
