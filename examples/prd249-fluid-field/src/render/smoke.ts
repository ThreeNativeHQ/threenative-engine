import type { FluidField3D } from "@threenative/core";
import {
  BackSide,
  BoxGeometry,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
} from "three";
import {
  Break,
  Fn,
  If,
  Loop,
  cameraPosition,
  dot,
  exp,
  float,
  fract,
  length,
  max,
  min,
  mix,
  normalize,
  positionWorld,
  sin,
  smoothstep,
  vec3,
  vec4,
} from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";

/** Extinction per unit density per world metre: soft enough that the fresh puff at the source stays translucent. */
const SIGMA = 32;
const STEPS = 64;

/**
 * The room is the field's unit cube scaled to 2 m and centred at the origin: five walls (the front
 * is open to the camera), an ember where the smoke starts, and the smoke itself, ray-marched
 * through the cube from the camera. UE 5.8.3: Engine/Plugins/FX/NiagaraFluids/Shaders/
 * NiagaraFluids.ush:13-33 marches the same way, attenuating per sample with a transmittance
 * early-out; the light here is one overhead key with a single self-shadow tap.
 */
export function smokeRoom(field: FluidField3D, ember: { x: number; y: number; z: number }): Group {
  const room = new Group();
  const wall = new MeshStandardMaterial({ color: 0x5f646c, roughness: 0.92 });
  const floor = new MeshStandardMaterial({ color: 0x5a5148, roughness: 0.95 });
  const faces: [number, number, number, number, number, MeshStandardMaterial][] = [
    [0, -1.002, 0, -Math.PI / 2, 0, floor],
    [0, 1.002, 0, Math.PI / 2, 0, wall],
    [0, 0, -1.002, 0, 0, wall],
    [-1.002, 0, 0, 0, Math.PI / 2, wall],
    [1.002, 0, 0, 0, -Math.PI / 2, wall],
  ];
  for (const [x, y, z, rx, ry, material] of faces) {
    const face = new Mesh(new PlaneGeometry(2.004, 2.004), material);
    face.position.set(x, y, z);
    face.rotation.set(rx, ry, 0);
    room.add(face);
  }
  const at = { x: ember.x * 2 - 1, y: ember.y * 2 - 1, z: ember.z * 2 - 1 };
  const coal = new Mesh(
    new SphereGeometry(0.07, 16, 8),
    new MeshBasicMaterial({ color: 0xff8a3a }),
  );
  coal.position.set(at.x, -0.96, at.z);
  const glow = new PointLight(0xff7a30, 2.2, 2.6, 2);
  glow.position.set(at.x, -0.8, at.z);
  room.add(coal, glow, new HemisphereLight(0xc9d4e4, 0x3a332c, 1.9));

  const material = new MeshBasicNodeMaterial({
    depthWrite: false,
    side: BackSide,
    transparent: true,
  });
  const march = Fn(() => {
    const direction = normalize(positionWorld.sub(cameraPosition));
    // Where the ray enters the cube (slab test), or the eye if it is inside; it leaves at this
    // back face.
    const near = vec3(-1).sub(cameraPosition).div(direction);
    const far = vec3(1).sub(cameraPosition).div(direction);
    const lows = min(near, far);
    const enter = max(max(max(lows.x, lows.y), lows.z), 0);
    const leave = length(positionWorld.sub(cameraPosition));
    const step = leave.sub(enter).div(STEPS);
    // A per-pixel offset of the first sample: the fixed step count then reads as fine grain, not bands.
    const jitter = fract(sin(dot(positionWorld, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
    const light = vec3(0).toVar();
    const transmission = float(1).toVar();
    Loop(STEPS, ({ i }) => {
      const point = cameraPosition.add(direction.mul(enter.add(float(i).add(jitter).mul(step))));
      const cell = point.mul(0.5).add(0.5);
      // Fade out over the last 5% next to each wall, so pooled smoke has no hard box edge.
      const wall = min(
        min(cell, vec3(1).sub(cell)).x,
        min(min(cell, vec3(1).sub(cell)).y, min(cell, vec3(1).sub(cell)).z),
      );
      const density = field.density.sample(cell).mul(smoothstep(0, 0.05, wall));
      const surviving = exp(density.mul(-SIGMA).mul(step));
      // One tap towards the overhead key: smoke under smoke is darker.
      const over = field.density.sample(cell.add(vec3(0, 0.05, 0)));
      const key = exp(over.mul(-SIGMA * 1.6));
      // Grey smoke, lit from above, with the ember's orange on what hangs low near it.
      const lit = mix(vec3(0.16, 0.16, 0.18), vec3(0.86, 0.87, 0.9), key).mul(
        cell.y.mul(0.5).add(0.5),
      );
      const warmth = exp(length(cell.sub(vec3(ember.x, ember.y + 0.04, ember.z))).mul(-7));
      const shade = lit.add(vec3(0.55, 0.22, 0.06).mul(warmth));
      light.addAssign(shade.mul(transmission).mul(float(1).sub(surviving)));
      transmission.mulAssign(surviving);
      If(transmission.lessThan(0.01), () => Break());
    });
    const alpha = float(1).sub(transmission);
    return vec4(light.div(max(alpha, 1e-4)), alpha);
  })();
  material.colorNode = march.rgb;
  material.opacityNode = march.a;
  room.add(new Mesh(new BoxGeometry(2, 2, 2), material));
  return room;
}
