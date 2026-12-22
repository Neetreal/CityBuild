// Отдельный поток браузера, в котором живёт город. Когда вкладка скрыта, время здесь не замедляется.
import { Host, type FromHost, type ToHost } from './host';
import { browserShelf, lockTown } from './shelf';

const post = (m: FromHost) => self.postMessage(m);
const host = new Host(browserShelf(), lockTown, post);
self.addEventListener('message', (e: MessageEvent<ToHost>) => void host.handle(e.data));
setInterval(() => void host.handle({ k: 'save' }), 10_000);
setInterval(() => post({ k: 'beat' }), 500);
