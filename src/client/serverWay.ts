// Город на сервере: страница открыта оттуда же, соединение — WebSocket.
import type { RoomInfo } from '../shared/protocol';
import type { Way } from './way';

export const way: Way = {
  link: (code) => `${location.origin}/${code}`,
  invited: () => /^\/([A-Za-z2-9]{5})\/?$/.exec(location.pathname)?.[1].toUpperCase() ?? '',

  async look(code) {
    try {
      const r = await fetch(`/api/room/${code}`);
      if (r.ok) return { room: (await r.json()) as RoomInfo, mine: false };
    } catch {
      // Сервер не ответил: скажем то же, что и про неизвестный код
    }
    return { room: null, why: `Комнаты ${code} нет. Проверьте ссылку или начните новый город`, wait: false };
  },

  dial(_, ears) {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => ears.open();
    ws.onmessage = (e) => ears.text(String(e.data));
    ws.onclose = () => ears.close();
    return {
      send: (text) => {
        if (ws.readyState === 1) ws.send(text);
      },
      close: () => ws.close(),
    };
  },

  enter: (code) => history.replaceState(null, '', `/${code}`),
  leave: () => history.replaceState(null, '', '/'),
};
