import { Object3D } from "three";
import { WORLD_POSITIONS_ATTACH_HOOK, WORLD_POSITIONS_HOOK } from "./engine-hooks.js";

type AttachHook = (objects: readonly Object3D[]) => void;
type ReadHook = () => ArrayLike<number>;

interface IWorldPositionHooks {
  readonly attach: AttachHook;
  readonly read: ReadHook;
}

function hooksOn(carrier: Object3D): IWorldPositionHooks | undefined {
  const hooks = carrier as Object3D & Record<string, unknown>;
  const attach = hooks[WORLD_POSITIONS_ATTACH_HOOK];
  const read = hooks[WORLD_POSITIONS_HOOK];
  return typeof attach === "function" && typeof read === "function"
    ? { attach: attach as AttachHook, read: read as ReadHook }
    : undefined;
}

const EMPTY_POSITIONS: readonly number[] = [];

/** Reads the world positions of a fixed set of objects in one engine call. */
export function worldPositions(objects: readonly Object3D[]): { read(): ArrayLike<number> } {
  if (objects.length === 0) return { read: () => EMPTY_POSITIONS };
  const carrier = new Object3D();
  const hooks = hooksOn(carrier);
  if (hooks !== undefined) {
    hooks.attach.call(carrier, objects);
    return { read: () => hooks.read.call(carrier) };
  }
  const packed = new Float64Array(objects.length * 3);
  return {
    read() {
      const visited = new Map<Object3D, boolean>();
      let index = 0;
      for (const object of objects) {
        const chain: Object3D[] = [];
        let force = false;
        for (let node: Object3D | null = object; node !== null; node = node.parent) {
          const known = visited.get(node);
          if (known !== undefined) {
            force = known;
            break;
          }
          chain.push(node);
        }
        for (let i = chain.length - 1; i >= 0; i -= 1) {
          const node = chain[i] as Object3D;
          force = node.updateWorldMatrix(false, false, force);
          visited.set(node, force);
        }
        const elements = object.matrixWorld.elements;
        packed[index] = elements[12] as number;
        packed[index + 1] = elements[13] as number;
        packed[index + 2] = elements[14] as number;
        index += 3;
      }
      return packed;
    },
  };
}
