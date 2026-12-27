// Звук и музыка: всё синтезируется на лету (Web Audio, без файлов).
// Громкости живут в store (cb:volMaster/volMusic/volSfx, cb:muted) и по умолчанию
// НЕ на максимуме: общая 60%, музыка 50%, эффекты 70% (итог — произведение).
// Когда вкладка не видна, общий канал приглушается почти до тишины (duck).
import { effect } from '@preact/signals';
import * as S from './store';

export type Sfx = 'click' | 'build' | 'error' | 'coin' | 'done' | 'found' | 'thunder';

interface Nodes {
  ctx: AudioContext;
  master: GainNode;
  music: GainNode;
  sfx: GainNode;
  duck: GainNode;
}

const DUCK = 0.06; // вкладка скрыта — звук на минимуме
let nodes: Nodes | null = null;
let started = false;
let noiseBuf: AudioBuffer | null = null;
let lastClick = 0;

function ensure(): Nodes | null {
  if (nodes) return nodes;
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    const duck = ctx.createGain();
    duck.connect(ctx.destination);
    const master = ctx.createGain();
    master.connect(duck);
    const music = ctx.createGain();
    music.connect(master);
    const sfx = ctx.createGain();
    sfx.connect(master);
    nodes = { ctx, master, music, sfx, duck };
    applyVolumes();
    duckTo(document.hidden);
    return nodes;
  } catch {
    return null; // звука нет — игра продолжается молча
  }
}

const effMaster = () => (S.muted.value ? 0 : S.volMaster.value);

function applyVolumes() {
  if (!nodes) return;
  const t = nodes.ctx.currentTime;
  const m = effMaster();
  nodes.master.gain.setTargetAtTime(m, t, 0.05);
  nodes.music.gain.setTargetAtTime(S.volMusic.value, t, 0.05);
  nodes.sfx.gain.setTargetAtTime(S.volSfx.value, t, 0.05);
}

function duckTo(hidden: boolean) {
  if (!nodes) return;
  nodes.duck.gain.setTargetAtTime(hidden ? DUCK : 1, nodes.ctx.currentTime, 0.08);
}

/** Состояние для отладки и проверок. */
export function soundState() {
  return {
    started,
    ctx: nodes?.ctx.state ?? 'none',
    master: nodes ? Math.round(nodes.master.gain.value * 1000) / 1000 : -1,
    music: nodes ? Math.round(nodes.music.gain.value * 1000) / 1000 : -1,
    sfx: nodes ? Math.round(nodes.sfx.gain.value * 1000) / 1000 : -1,
    duck: nodes ? Math.round(nodes.duck.gain.value * 1000) / 1000 : -1,
    hidden: document.hidden,
  };
}

// --- Музыка: тихая генеративная тема (пады + редкие ноты), тон — средневековый минор ---

const mf = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
// Dm — Bb — F — C: аккорды по 8 шагов
const CHORDS = [
  [50, 57, 62, 65],
  [46, 53, 58, 62],
  [53, 57, 60, 65],
  [48, 55, 60, 64],
];
const STEP = 0.52; // шаг секвенсора, с

function tone(n: Nodes, freq: number, t: number, dur: number, peak: number, type: OscillatorType, dest: AudioNode, attack = 0.02) {
  const o = n.ctx.createOscillator();
  const g = n.ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak * 0.55), t + Math.max(attack + 0.02, dur * 0.4));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function startMusic(n: Nodes) {
  let step = 0;
  let next = n.ctx.currentTime + 0.1;
  const bar = (t: number, chord: number[]) => {
    // пад: аккорд с медленной атакой
    for (const m of chord) tone(n, mf(m), t, STEP * 8, 0.035, 'triangle', n.music, 0.9);
    // бас: корень
    tone(n, mf(chord[0] - 12), t, STEP * 3, 0.07, 'sine', n.music, 0.05);
  };
  bar(next, CHORDS[0]);
  const timer = window.setInterval(() => {
    if (!nodes || nodes !== n) { clearInterval(timer); return; }
    while (next < n.ctx.currentTime + 0.8) {
      step++;
      next += STEP;
      const chord = CHORDS[Math.floor(step / 8) % CHORDS.length];
      if (step % 8 === 0) bar(next, chord);
      // редкая мелодическая нота из тонов аккорда (октавой выше), не на каждой доле
      if (step % 2 === 0 && Math.random() < 0.55) {
        const m = chord[Math.floor(Math.random() * chord.length)] + 12;
        tone(n, mf(m), next, 0.9, 0.05, 'sine', n.music, 0.03);
      }
    }
  }, 180);
}

// --- Эффекты ---

function noise(n: Nodes, t: number, dur: number, peak: number, freq: number, q = 1) {
  if (!noiseBuf) {
    noiseBuf = n.ctx.createBuffer(1, Math.floor(n.ctx.sampleRate * 0.3), n.ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = n.ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = n.ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = n.ctx.createGain();
  g.gain.setValueAtTime(peak, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(n.sfx);
  src.start(t);
  src.stop(t + dur + 0.02);
}

function slide(n: Nodes, t: number, from: number, to: number, dur: number, peak: number, type: OscillatorType) {
  const o = n.ctx.createOscillator();
  const g = n.ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  g.gain.setValueAtTime(peak, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(n.sfx);
  o.start(t);
  o.stop(t + dur + 0.02);
}

const SFX: Record<Sfx, (n: Nodes, t: number) => void> = {
  click: (n, t) => slide(n, t, 1100, 650, 0.055, 0.1, 'sine'),
  build: (n, t) => {
    noise(n, t, 0.1, 0.35, 420, 0.8); // стук дерева
    slide(n, t, 190, 95, 0.13, 0.22, 'sine');
    noise(n, t + 0.09, 0.08, 0.18, 700, 1);
  },
  error: (n, t) => slide(n, t, 150, 85, 0.2, 0.16, 'sawtooth'),
  coin: (n, t) => {
    tone(n, 1318, t, 0.1, 0.09, 'sine', n.sfx);
    tone(n, 1760, t + 0.07, 0.16, 0.09, 'sine', n.sfx);
  },
  done: (n, t) => {
    [523, 659, 784, 1046].forEach((f, i) => tone(n, f, t + i * 0.09, 0.3, 0.08, 'sine', n.sfx, 0.02));
  },
  found: (n, t) => {
    [392, 494, 587, 784].forEach((f, i) => tone(n, f, t + i * 0.06, 0.7, 0.07, 'triangle', n.sfx, 0.05));
  },
  thunder: (n, t) => {
    // Раскат: низкий шум с длинным хвостом, поверх — глухой гул синуса
    noise(n, t, 1.8, 0.5, 110, 0.5);
    noise(n, t + 0.12, 1.2, 0.38, 65, 0.5);
    noise(n, t + 0.45, 0.9, 0.26, 185, 0.6);
    slide(n, t, 90, 38, 1.3, 0.22, 'sine');
  },
};

export function playSfx(name: Sfx) {
  const n = ensure();
  if (!n) return;
  if (n.ctx.state === 'suspended') void n.ctx.resume().catch(() => {});
  if (name === 'click') {
    const now = performance.now();
    if (now - lastClick < 45) return;
    lastClick = now;
  }
  try { SFX[name](n, n.ctx.currentTime); } catch { /* одно молчание — не беда */ }
}

/** Первый жест пользователя: создаём контекст и запускаем музыку (политика автоплея). */
export function unlockSound() {
  const n = ensure();
  if (!n) return;
  if (n.ctx.state === 'suspended') void n.ctx.resume().catch(() => {});
  if (!started) {
    started = true;
    startMusic(n);
  }
}

export function toggleMuted() {
  S.muted.value = !S.muted.value;
}

let inited = false;
/** Подключить движок: громкости/сохранение, приглушение по видимости, разблокировка по жесту, звук открытия науки. */
export function initSound() {
  if (inited) return;
  inited = true;

  effect(() => {
    const m = S.volMaster.value, mu = S.volMusic.value, sf = S.volSfx.value, md = S.muted.value;
    S.memory.set('volMaster', String(m));
    S.memory.set('volMusic', String(mu));
    S.memory.set('volSfx', String(sf));
    S.memory.set('muted', md ? '1' : '0');
    applyVolumes();
  });

  // Изучено новое открытие — тихий перезвон (первая загрузка города не считается)
  let known: number | undefined;
  effect(() => {
    const n = S.town.value?.techs.length;
    if (n === undefined) return;
    if (known !== undefined && n > known) playSfx('done');
    known = n;
  });

  const unlock = () => unlockSound();
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock);

  document.addEventListener('visibilitychange', () => duckTo(document.hidden));

  // Щелчок по кнопкам интерфейса
  document.addEventListener('click', (e) => {
    const el = e.target as HTMLElement | null;
    if (el?.closest?.('button')) playSfx('click');
  });
}
