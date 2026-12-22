// Отдельный поток браузера, в котором живёт город. Когда вкладка скрыта, время здесь не замедляется.
import { Host, type ToHost } from './host';
import { browserShelf, lockTown } from './shelf';

const host = new Host(browserShelf(), lockTown, (m) => self.postMessage(m));
self.addEventListener('message', (e: MessageEvent<ToHost>) => void host.handle(e.data));
setInterval(() => void host.handle({ k: 'save' }), 10_000);
