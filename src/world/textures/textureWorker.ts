/// <reference lib="webworker" />
import { bakeRecipe, type RecipeName } from './TextureRecipes';

interface BakeRequest {
  id: number;
  name: RecipeName;
  size: number;
  seed: number;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<BakeRequest>) => {
  const { id, name, size, seed } = e.data;
  const maps = bakeRecipe(name, size, seed);
  ctx.postMessage({ id, maps }, [maps.albedo.buffer, maps.normal.buffer, maps.orm.buffer]);
};
