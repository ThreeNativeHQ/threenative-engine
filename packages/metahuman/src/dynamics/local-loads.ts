import { Vector3 } from "three";
import { smooth } from "../dna/mesh.js";
export interface IGripLoad {
  readonly id: string;
  readonly center: Vector3;
  readonly radius: number;
  readonly displacement: Vector3;
  readonly attachment?: number;
  readonly feet?: boolean;
}
export interface ITearLoad {
  readonly center: Vector3;
  readonly radius: number;
  readonly rise: number;
}
interface IGripState {
  readonly source: IGripLoad;
  readonly value: Vector3;
  readonly velocity: Vector3;
  readonly held: boolean;
}
const omega = 2 * Math.PI * 7.5;
const cap = 0.008;
export function createGripLoads() {
  let states = new Map<string, IGripState>();
  function step(loads: readonly IGripLoad[], elapsed: number, softness: number) {
    const active = new Map(loads.map((load) => [load.id, load]));
    if (active.size !== loads.length) throw new RangeError("Duplicate grip");
    for (const [id, load] of active) {
      if (
        !id ||
        ![
          ...load.center.toArray(),
          ...load.displacement.toArray(),
          load.radius,
          load.attachment ?? 1,
        ].every(Number.isFinite) ||
        load.radius <= 0 ||
        (load.attachment ?? 1) < 0 ||
        (load.attachment ?? 1) > 1
      )
        throw new RangeError("Invalid grip");
      if (!states.has(id))
        states.set(id, { source: load, value: new Vector3(), velocity: new Vector3(), held: true });
    }
    const count = Math.max(1, Math.ceil(elapsed * 240));
    const dt = elapsed / count;
    const drag = Math.exp(-dt * 2 * omega * 0.36);
    for (const [id, state] of states) {
      const load = active.get(id);
      const { value, velocity } = state;
      const goal = load
        ? load.displacement
            .clone()
            .multiplyScalar(0.065 * softness * (load.attachment ?? 1) * (load.feet ? 0.2 : 1))
            .clampLength(0, cap)
        : new Vector3();
      if (!load && state.held) velocity.addScaledVector(value, -0.5 * omega);
      for (let i = 0; i < count; i++) {
        velocity
          .addScaledVector(goal, dt * omega ** 2)
          .addScaledVector(value, -dt * omega ** 2)
          .multiplyScalar(drag);
        value.addScaledVector(velocity, dt).clampLength(0, cap);
      }
      if (!load && value.lengthSq() < 1e-10 && velocity.lengthSq() < 1e-7) states.delete(id);
      else {
        const source = load ?? state.source;
        states.set(id, {
          source: {
            ...source,
            center: source.center.clone(),
            displacement: source.displacement.clone(),
          },
          value,
          velocity,
          held: !!load,
        });
      }
    }
  }
  function sample(point: Vector3, result: Vector3) {
    result.setScalar(0);
    for (const { source, value } of states.values()) {
      const w = 1 - smooth(0, 1, point.distanceTo(source.center) / source.radius);
      result.addScaledVector(value, w);
    }
    result.clampLength(0, cap);
  }
  function clone(source: ReadonlyMap<string, IGripState>) {
    return new Map(
      Array.from(source, ([id, state]) => [
        id,
        { ...state, value: state.value.clone(), velocity: state.velocity.clone() },
      ]),
    );
  }
  return {
    step,
    sample,
    snapshot: () => clone(states),
    restore: (state?: ReadonlyMap<string, IGripState>) => {
      states = state ? clone(state) : new Map();
    },
  };
}
