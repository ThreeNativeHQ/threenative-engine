/**
 * Deterministic LCG the skin bakes share with the reference implementation: the same seed yields
 * the same pore pattern and the same body-variation volume on every machine and runtime.
 */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
