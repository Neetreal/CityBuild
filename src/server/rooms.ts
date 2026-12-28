// Все комнаты сервера и их сохранения на диске.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isCode, newCode } from '../room/code';
import { Room, type RoomFile, type RoomOpts } from '../room/room';
import { World } from '../sim/world';

const DIR = resolve(process.env.DATA_DIR ?? 'data', 'rooms');
const UNLOAD_AFTER = 2 * 60_000;
/** Каждая открытая комната держит в памяти целый мир. Пустые выгружаются сами. */
const MAX_ROOMS = 200;

const rooms = new Map<string, Room>();

const fileOf = (code: string) => join(DIR, `${code}.json`);

export function createRoom(seed: string, size?: number, opts?: RoomOpts): Room | null {
  if (rooms.size >= MAX_ROOMS) return null;
  let code = '';
  do {
    code = newCode();
  } while (rooms.has(code) || existsSync(fileOf(code)));
  const room = new Room(code, new World(seed, { size }), opts);
  rooms.set(code, room);
  return room;
}

export function findRoom(code: string): Room | null {
  if (!isCode(code)) return null;
  const live = rooms.get(code);
  if (live) return live;
  if (!existsSync(fileOf(code))) return null;
  try {
    const room = Room.restore(JSON.parse(readFileSync(fileOf(code), 'utf8')) as RoomFile);
    rooms.set(code, room);
    return room;
  } catch (e) {
    console.error(`Не удалось загрузить комнату ${code}:`, e);
    return null;
  }
}

function persist(room: Room) {
  if (!room.changed || !room.world.towns.size) return;
  mkdirSync(DIR, { recursive: true });
  // Сначала во временный файл: обрыв записи не испортит прошлое сохранение
  const tmp = `${fileOf(room.code)}.tmp`;
  writeFileSync(tmp, JSON.stringify(room.toFile()));
  renameSync(tmp, fileOf(room.code));
  room.changed = false;
}

export function saveAll() {
  for (const room of rooms.values()) {
    try {
      persist(room);
    } catch (e) {
      console.error(`Не удалось сохранить комнату ${room.code}:`, e);
    }
  }
}

/** Автосохранение и выгрузка пустых комнат. */
export function startHousekeeping() {
  setInterval(() => {
    saveAll();
    for (const [code, room] of rooms) {
      if (!room.online.length && Date.now() - room.emptySince > UNLOAD_AFTER) {
        room.stop();
        rooms.delete(code);
      }
    }
  }, 30_000).unref();
}
