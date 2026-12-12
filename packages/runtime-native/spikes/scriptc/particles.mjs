import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

// Both tiers use the same buffers, coordinate spaces and material as
// core. Both the compute kernels and the sprite shader come from the game.
export function stageParticles(out, source) {
  // TSL arithmetic returns the common native node class, including birth attributes.
  const effects = join(out,"kit/src/render/effects.ts");
  if (existsSync(effects)) {
    const scene = readFileSync(effects,"utf8");
    if (scene.includes("interface IEffectBuffers") && scene.includes("births.toAttribute()"))
      writeFileSync(effects,scene.replace(/\bNode<"float">/g,'import("three").TslNode'));
  }
  const particles = source("particles");
  const part = (name) => particles.find((s) => s.name?.text === name);
  const body = part("GPUParticles3D").members.find(ts.isConstructorDeclaration).body.statements;
  const setup = body.map((s) => s.getText());
  const start = setup.findIndex((s) => s.startsWith("const positions ="));
  const end = setup.findIndex((s) => s.startsWith("this.#start ="));
  if (start < 0 || end <= start) throw new Error("Missing GPUParticles3D buffers");
  const members = part("GPUParticles3D").members;
  const member = name => members.find(m => m.name?.getText()===name).getText();
  const fields = ["#spawn", "#lifetime", "#maxPerFrame", "#cursor", "#spawnedThisFrame", "#seed", "#clamped", "#spawned", "#recycledLive", "#warned", "#queued", "#log"];
  const emit = member("emitParticle").replace("this.#released", "this.released")
    .replace("this.#renderer === undefined", "!this.attached")
    .replaceAll("this.#renderer.compute(", "dispatch(");
  const spawn = member("#buildSpawn").replace('time as Node<"float">', 'time').replace('computeNode("spawn", spawn({ ...this.buffers, births }, request))', 'spawn({ positions:this.buffers.positions, velocities:this.buffers.velocities, births }, request)');
  writeFileSync(
    join(out, "particles.ts"),
    [
      'import { DataTexture, RGBAFormat, UnsignedByteType, Sprite, Vector3, Matrix4, type UniformNode, type Box3, type SpriteNodeMaterial, type StorageBufferNode, type ComputeNode, type TslNode } from "three/webgpu";',
      'import { time, deltaTime, instancedArray, If, Fn, instanceIndex, uint, uniform } from "three/tsl";',
      'import { reportMarkerOnce } from "player-report";',
      source("textures").find(s=>s.name?.text==="softCircleDataTexture").getText(),
      "let sharedSoftSprite: DataTexture | undefined; let softSpriteReported=false;",
      // Native SpriteNodeMaterial exposes map and node channels, no alphaMap slot.
      part("applySoftSprite").getText()
        .replace('IGPUParticles3DBaseOptions["softSprite"]', 'boolean | {readonly size?:number; readonly hardness?:number} | undefined')
        .replace("material.alphaMap != null || ", "")
        .replace("const shape =", "const shape: {readonly size?:number;readonly hardness?:number} =")
        .replace("console.info(","console.log("),
      part("reportUnattached").getText(),
      part("IGPUParticles3DBuffers").getText(),
      part("IGPUParticles3DRuntime").getText().replaceAll('Node<"float">', "TslNode"),
      part("IGPUParticles3DBaseOptions").getText(),
      part("IGPUParticles3DClosedFormOptions").getText(),
      ...["IGPUParticles3DSpawnRequest","IGPUParticles3DSpawnBuffers","IGPUParticles3DSpawnOptions","IGPUParticles3DOptions","IEmitParticleRequest","IGPUParticles3DStats","ISpawnState","finite"].map(name => part(name).getText().replace( /\bNode<"float">/g, "TslNode")),
      // Vector mutations precede immediate dispatch, before the render-time uniform refresh.
      part("setVector").getText()
        .replace("return void target.set(0, 0, 0);", "target.set(0, 0, 0); else")
        .replace(/}$/, "  uniformNode.value = target;\n}"),
      particles.find(s => ts.isVariableStatement(s) && s.declarationList.declarations[0].name.getText()==="DEAD_BIRTH").getText(),
      `declare function playerCompute(node: number): number;
function dispatch(node: ComputeNode): void {
  if (!playerCompute(node.nodeId)) throw new Error("TN_NATIVE_PARTICLES_DISPATCH");
}
export class GPUParticles3D extends Sprite {
  ${fields.map(member).join("\n")}
  private attached = false;
  ${member("stats")}
  ${member("#countRecycled")}
  ${emit}
  ${spawn}
  readonly buffers: IGPUParticles3DBuffers;
  readonly amount: number;
  readonly localCoords: boolean;
  readonly processCadence = "render";
  emitting = true;
  released = false;
  dispatches = 0;
  private readonly startNode: ComputeNode | undefined;
  private readonly processNode: ComputeNode;
  constructor(options: IGPUParticles3DOptions) {
    super(options.material);
    ${setup[0]}
    if (options.bounds !== undefined || options.padding !== undefined ||
        options.graceSeconds !== undefined || options.boundsEveryFrames !== undefined || (options.onCull ?? "pause") !== "pause")
      throw new Error("TN_PARTICLES_UNSUPPORTED culling");
    ${setup.slice(setup.findIndex(s => s.startsWith("if (options.lifetime")), setup.findIndex(s => s.startsWith("const boundsEveryFrames"))).join("\n")}
    this.#maxPerFrame = maxPerFrame;
    this.#lifetime = options.lifetime;
    this.amount = options.amount;
    ${setup.slice(start, end).join("\n").replace("this.matrixWorld.identity();", 'if (!this.matrixWorld.equals(new Matrix4())) throw new Error("TN_NATIVE_PARTICLES_WORLD_MATRIX");')}
    if (options.spawn !== undefined && births !== undefined) {
      const buffers: IGPUParticles3DSpawnBuffers = { positions, velocities, births };
      this.startNode = options.start?.(buffers);
      this.processNode = options.process(buffers, { time, delta: deltaTime });
      this.#spawn = this.#buildSpawn(options.spawn, births);
    } else if (options.spawn === undefined) {
      this.startNode = options.start(this.buffers);
      this.processNode = options.process(this.buffers, { time, delta: deltaTime });
    } else throw new Error("TN_NATIVE_PARTICLES_BIRTHS");
    applySoftSprite(options.material,options.softSprite);
  }
  restart(): void {
    if (this.released) throw new Error("TN_NATIVE_PARTICLES_START");
    if (this.startNode !== undefined) dispatch(this.startNode);
    if (this.#spawn !== undefined) {
      dispatch(this.#spawn.reset);
      this.#cursor = 0;
      this.#spawnedThisFrame = 0;
      this.#log = [];
    }
    this.attached = true;
    const queued = this.#queued;
    this.#queued = [];
    for (const request of queued) this.emitParticle(request);
  }
  process(): void {
    if (this.released || !this.emitting) return;
    if (!playerCompute(this.processNode.nodeId)) throw new Error("TN_NATIVE_PARTICLES_PROCESS");
    this.#spawnedThisFrame = 0;
    this.dispatches++;
  }
  detach(): void {
    if (this.released) return;
    this.released = true;
    if (this.#spawn !== undefined) {
      this.#spawn.spawn.dispose();
      this.#spawn.stamp.dispose();
      this.#spawn.reset.dispose();
      this.#spawn.births.value.dispose();
    }
    this.startNode?.dispose();
    this.processNode.dispose();
    this.buffers.positions.value.dispose();
    this.buffers.velocities.value.dispose();
  }
}`,
    ].join("\n"),
  );
}
