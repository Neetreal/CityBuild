import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { way } from '#way';
import { leaveRoom } from '../net';
import * as S from '../store';
import { Feed, Founding, Quest, Shelf, Stores, Tip, Toasts, TopBar } from './Hud';
import { Inspector } from './Inspector';
import { Menu, Naming } from './Menu';
import { Help, Panel } from './Panels';

export function App() {
  S.rev.value; // перерисовка по обновлениям мира: иначе оверлей победы/поражения замернет на первом кадре
  const myId = S.self.value?.town ?? 0;
  const towns = S.game.now?.towns;
  const sawMany = useSignal(false);
  const settled = useSignal(false);
  useEffect(() => {
    if (towns && towns.size > 1) sawMany.value = true;
  }, [towns?.size]);
  if (S.link.value === 'menu' || S.link.value === 'connecting') return <Menu />;
  const dead = myId > 0 && !!towns && !towns.has(myId);
  const won = sawMany.value && myId > 0 && towns?.size === 1 && towns.has(myId);
  return (
    <>
      <Stores />
      <div class="side">
        <Quest />
        <Inspector />
      </div>
      <Founding />
      <Naming />
      <Feed />
      <Shelf />
      <TopBar />
      <Panel />
      <Help />
      <Tip />
      <Toasts />
      {S.unsaved.value && (
        <p class="unsaved" role="alert">
          Браузер не даёт сохранить город
          <button class="btn thin" onClick={() => void way.own?.download(S.room.value, S.town.value?.name ?? 'Город')}>Скачать копию</button>
        </p>
      )}
      {dead && !settled.value && (
        <div class="lost" role="alert">
          <p>Ваш город пал в войне: столица захвачена, город разрушен. Можно начать заново на новом месте.</p>
          <button class="btn" onClick={() => { settled.value = true; S.setTool({ k: 'found' }); }}>Основать город заново</button>
          <button class="btn" onClick={leaveRoom}>Выйти в меню</button>
        </div>
      )}
      {won && !dead && !settled.value && (
        <div class="lost" role="alert">
          <p>Победа! Ваш город остался единственным на карте.</p>
          <button class="btn" onClick={() => (settled.value = true)}>Продолжать игру</button>
          <button class="btn" onClick={leaveRoom}>Выйти в меню</button>
        </div>
      )}
      {S.link.value === 'lost' && (
        <div class="lost" role="alert">
          {S.place.value === 'friend' ? (
            <>
              <p>Связь с хозяином города прервалась. Ждём, когда он вернётся…</p>
              <button class="btn" onClick={leaveRoom}>Выйти в меню</button>
            </>
          ) : <p>Связь прервалась, подключаемся снова…</p>}
        </div>
      )}
    </>
  );
}
