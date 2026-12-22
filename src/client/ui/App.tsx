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
      {S.link.value === 'lost' && <p class="lost" role="alert">Связь прервалась, подключаемся снова…</p>}
    </>
  );
}
