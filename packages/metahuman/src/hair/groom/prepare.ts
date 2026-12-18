import { bakeLockAtlas, lockCardDepths } from "./cards-atlas.js";
import { type IGroomClusterOptions, clusterLocks } from "./cluster.js";
import { bakeExposure } from "./exposure.js";
import { lockOptics } from "./optics.js";

export function prepareHairGroom(fibers: Float32Array, options: IGroomClusterOptions = {}) {
  const paths = fibers.slice();
  const { locks, parents } = clusterLocks(paths, options);
  const atlas = bakeLockAtlas(
    locks.flatMap((lock) => [
      lockCardDepths(paths, lock, false),
      lockCardDepths(paths, lock, true),
    ]),
  );
  return {
    paths,
    locks,
    parents,
    atlas,
    exposure: bakeExposure(paths),
    ...lockOptics(paths, locks),
  };
}

export type PreparedHairGroom = ReturnType<typeof prepareHairGroom>;
