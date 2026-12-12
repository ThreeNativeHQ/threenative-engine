import { writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

// The closed-form tier uses the same buffers, coordinate spaces and material as
// core. Both the compute kernels and the sprite shader come from the game.
export function stageParticles(out, source) {
  const particles = source("particles");
  const part = (name) => particles.find((s) => s.name?.text === name);
  const body = part("GPUParticles3D").members.find(ts.isConstructorDeclaration).body.statements;
  const setup = body.map((s) => s.getText());
  const start = setup.findIndex((s) => s.startsWith("const positions ="));
  const end = setup.findIndex((s) => s.startsWith("this.#start ="));
  if (start < 0 || end <= start) throw new Error("Missing GPUParticles3D buffers");
  writeFileSync(
    join(out, "particles.ts"),
    [
      'import { Sprite, type Box3, type SpriteNodeMaterial, type StorageBufferNode, type ComputeNode, type TslNode } from "three/webgpu";',
      'import { time, deltaTime, instancedArray } from "three/tsl";',
      part("IGPUParticles3DBuffers").getText(),
      part("IGPUParticles3DRuntime").getText().replaceAll('Node<"float">', "TslNode"),
      part("IGPUParticles3DBaseOptions").getText(),
      part("IGPUParticles3DClosedFormOptions").getText(),
      `declare function playerCompute(node: number): number;
export class GPUParticles3D extends Sprite {
  readonly buffers: IGPUParticles3DBuffers;
  readonly amount: number;
  readonly localCoords: boolean;
  readonly processCadence = "render";
  emitting = true;
  released = false;
  dispatches = 0;
  private readonly startNode: ComputeNode;
  private readonly processNode: ComputeNode;
  constructor(options: IGPUParticles3DClosedFormOptions) {
    super(options.material);
    ${setup[0]}
    if (options.spawn !== undefined || options.bounds !== undefined || options.padding !== undefined ||
        options.graceSeconds !== undefined || options.boundsEveryFrames !== undefined || options.onCull !== undefined)
      throw new Error("TN_PARTICLES_UNSUPPORTED spawn or culling");
    const material = options.material;
    if (options.softSprite !== false && material.map === null &&
        (options.softSprite !== undefined || (!material.colorNode && !material.opacityNode)))
      throw new Error("TN_PARTICLES_UNSUPPORTED softSprite");
    this.amount = options.amount;
    ${setup.slice(start, end).join("\n")}
    this.startNode = options.start(this.buffers);
    this.processNode = options.process(this.buffers, { time, delta: deltaTime });
  }
  restart(): void {
    if (this.released || !playerCompute(this.startNode.nodeId)) throw new Error("TN_NATIVE_PARTICLES_START");
  }
  process(): void {
    if (this.released || !this.emitting) return;
    if (!playerCompute(this.processNode.nodeId)) throw new Error("TN_NATIVE_PARTICLES_PROCESS");
    this.dispatches++;
  }
  detach(): void {
    if (this.released) return;
    this.released = true;
    this.startNode.dispose();
    this.processNode.dispose();
    this.buffers.positions.value.dispose();
    this.buffers.velocities.value.dispose();
  }
}`,
    ].join("\n"),
  );
}
