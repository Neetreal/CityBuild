import { way } from '#way';
import { leaveRoom } from '../net';
import * as S from '../store';
import { Feed, Founding, Quest, Shelf, Stores, Tip, Toasts, TopBar } from './Hud';
import { Inspector } from './Inspector';
import { Menu, Naming } from './Menu';
import { Help, Panel } from './Panels';

export function App() {
  if (S.link.value === 'menu' || S.link.value === 'connecting') return <Menu />;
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
