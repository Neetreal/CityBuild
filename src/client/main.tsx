import '@fontsource/alegreya-sans/cyrillic-400.css';
import '@fontsource/alegreya-sans/cyrillic-700.css';
import '@fontsource/alegreya-sans/latin-400.css';
import '@fontsource/alegreya-sans/latin-700.css';
import '@fontsource/philosopher/cyrillic-700.css';
import '@fontsource/philosopher/latin-700.css';
import './style.css';
import { effect } from '@preact/signals';
import { render } from 'preact';
import { TICKS_PER_SEC } from '../shared/config';
import { doorTile } from '../shared/buildings';
import { hallSite } from '../shared/placement';
import { Control } from './control';
import type { Game } from './game';
import { Labels } from './labels';
import { menuCenter, menuGame } from './menuTown';
import { events } from './net';
import { makeThumbs } from './render/thumbs';
import { View } from './render/view';
import { initSound, playSfx, soundState } from './sound';
import * as S from './store';
import { App } from './ui/App';
import { scene } from './ui/Hud';

const app = document.getElementById('app')!;

function start() {
  const view = new View(document.querySelector('canvas')!);
  const control = new Control(view);
  const labels = new Labels(view, document.getElementById('labels')!);
  makeThumbs();

  // --- Меню: село за окном живёт само ---
  const idle: { g: Game | null; tick: number } = { g: null, tick: 0 };
  const showMenu = () => {
    idle.g ??= menuGame();
    idle.tick = idle.g.time;
    view.show(idle.g);
    view.myTown = 0;
    const c = menuCenter(idle.g);
    view.lookAt(c.x, c.y, 34, true);
    view.goal.tilt = view.rig.tilt = -7;
    view.drift = 0.03;
    // Окно меню слева, село — в свободной части экрана
    view.shift = 0.19;
  };
  effect(() => {
    if (S.link.value === 'menu' && view.game !== idle.g) showMenu();
  });
  showMenu();

  // --- Игра ---
  const hallOf = (g: Game) => [...g.buildings.values()].find((b) => b.k === 'townhall' && b.t === S.town.value?.id);
  events.world = (g, first) => {
    view.drift = 0;
    view.shift = 0;
    view.goal.tilt = 0;
    view.myTown = S.town.value?.id ?? 0;
    g.dirtyProvinces = true;
    if (first) view.show(g);
    const hall = hallOf(g);
    if (hall) {
      if (first) view.goal.yaw = view.rig.yaw = 0.6;
      view.lookAt(hall.x + 2, hall.y + 3, first ? 30 : 24, first);
      return;
    }
    if (!first) return;
    hint = -1;
    view.lookAt(g.map.starts[0].x, g.map.starts[0].y, 62, true);
  };
  events.ping = (x, y, color) => view.bursts.ring(x, Math.max(-0.2, view.ground.heightAt(x, y)), y, color);

  let hint = -1;
  scene.hint = () => {
    const g = S.game.now;
    if (!g) return;
    for (let k = 0; k < g.map.starts.length; k++) {
      hint = (hint + 1) % g.map.starts.length;
      const at = hallSite(g, g.map.starts[hint], S.self.value?.towns);
      if (!at) continue;
      view.lookAt(at.x + 2, at.y + 2, 40);
      view.bursts.ring(at.x + 2, view.ground.heightAt(at.x + 2, at.y + 2), at.y + 2, S.self.value?.color ?? '#ffffff');
      return;
    }
  };
  scene.look = (x, y, dist) => {
    control.follow = 0;
    view.lookAt(x + 0.5, y + 0.5, dist ?? Math.min(view.goal.dist, 26));
  };
  scene.follow = (id) => {
    control.follow = id;
    view.goal.dist = Math.min(view.goal.dist, 14);
  };
  effect(() => {
    view.setQuality(S.quality.value);
    S.memory.set('quality', S.quality.value);
  });
  effect(() => {
    view.weatherSlow = S.speed.value === 0;
  });
  view.onFlash = (far) => {
    // Звук летит медленнее света: дальние разряды слышны позже ближних
    const delay = far < 0.35 ? 150 : far < 0.75 ? 600 : 1300;
    setTimeout(() => playSfx('thunder'), delay);
  };
  effect(() => {
    S.memory.set('badges', S.badges.value ? '1' : '0');
  });

  // --- Кадр ---
  let last = performance.now();
  let shown = 0;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    if (view.game === idle.g) {
      // Меню играет роль сервера: само двигает время
      idle.tick += dt * TICKS_PER_SEC;
      idle.g!.delta({ k: 'delta', tick: Math.floor(idle.tick) });
    }
    control.update(dt);
    view.frame(dt);
    labels.update();
    // По настоящему времени, а не по кадрам: иначе на слабом компьютере часы отстают
    if (now - shown < 250) return;
    shown = now;
    S.tick.value = Math.max(0, Math.floor(view.game.time));
    S.sampleStats();
  };
  requestAnimationFrame(loop);
  initSound();
  render(<App />, app);

  if (import.meta.env.DEV) Object.assign(window, { cb: { view, control, S, scene, doorTile, sound: { state: soundState, play: playSfx } } });
}

try {
  app.replaceChildren();
  start();
} catch (e) {
  console.error(e);
  app.innerHTML = '<div class="fatal"><h1>Не удалось включить 3D</h1><p>Игре нужен WebGL 2. Обновите браузер или включите аппаратное ускорение в его настройках, затем перезагрузите страницу.</p></div>';
}
