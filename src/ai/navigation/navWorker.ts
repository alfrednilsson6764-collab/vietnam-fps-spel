/// <reference lib="webworker" />
import { init } from 'recast-navigation';
import type { NavWorkerRequest, NavWorkerResponse } from './navConfig';
import { NavTileBuilder } from './NavTileBuilder';

/**
 * Navigation tile worker: builds Detour tiles from local geometry in the background, in the order the
 * main thread asks for (re-prioritised as the player moves), and posts the tile data back.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;
let builder: NavTileBuilder | null = null;
let queue: number[] = [];
const queued = new Set<number>();
let running = false;

const post = (msg: NavWorkerResponse, transfer: Transferable[] = []): void => ctx.postMessage(msg, transfer);

function pump(): void {
  if (running || !builder) return;
  running = true;
  const b = builder;
  // Build a few tiles per task so prioritisation messages are handled in between.
  const work = (): void => {
    const deadline = performance.now() + 12;
    while (queue.length > 0 && performance.now() < deadline) {
      const key = queue.shift() as number;
      queued.delete(key);
      const tx = key % b.tilesX;
      const tz = Math.floor(key / b.tilesX);
      const t0 = performance.now();
      let data: Uint8Array | null = null;
      try {
        data = b.build(tx, tz);
      } catch (e) {
        post({ type: 'error', message: `tile ${tx},${tz}: ${String(e)}` });
      }
      post({ type: 'tile', tx, tz, data, ms: performance.now() - t0 }, data ? [data.buffer] : []);
    }
    if (queue.length > 0) setTimeout(work, 0);
    else running = false;
  };
  work();
}

ctx.onmessage = async (e: MessageEvent<NavWorkerRequest>): Promise<void> => {
  const msg = e.data;
  try {
    if (msg.type === 'init') {
      await init();
      builder = new NavTileBuilder(msg.source);
      post({ type: 'ready' });
      pump();
    } else if (msg.type === 'build') {
      for (const key of msg.tiles) {
        if (queued.has(key)) continue;
        queued.add(key);
        queue.push(key);
      }
      pump();
    } else if (msg.type === 'prioritize') {
      // Move the given tiles (still waiting) to the front, in order.
      const front = msg.tiles.filter((k) => queued.has(k));
      const set = new Set(front);
      queue = [...front, ...queue.filter((k) => !set.has(k))];
    }
  } catch (err) {
    post({ type: 'error', message: String(err) });
  }
};
