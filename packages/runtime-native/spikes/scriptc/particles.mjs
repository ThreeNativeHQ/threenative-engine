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
  const fields = ["#spawn", "#lifetime", "#maxPerFrame", "#cursor", "#spawnedThisFrame", "#seed", "#clamped", "#spawned", "#recycledLive", "#warned", "#queued", "#log",
    "#boundsOverride", "#measuredBounds", "#padding", "#onCull", "#graceSeconds", "#boundsEveryFrames", "#partials", "#reduce", "#readback", "#frame", "#lastMeasure", "#lands", "#outsideSince", "#authoredVisible", "#hiddenByCull", "#yielded", "#state", "#reason", "#transitions"];
  const lanes = particles.find((s) => ts.isVariableStatement(s) && s.declarationList.declarations[0].name.getText() === "LANES");
  // Scriptw's Loop has no stride: walk the same lane-strided slots as ceil(amount / LANES) guarded steps.
  const strided = /Loop\(\{ start: instanceIndex, end: amount, type: "uint", update: LANES \}, \(\{ i \}\) => \{([\s\S]*?)\n\s*\}\);/;
  const reduce = setup.find((s) => s.startsWith("if (options.bounds === undefined) {"))?.replace(strided,
    (_, body) => `Loop(Math.ceil(amount / LANES), ({ i: step }) => {
          const i = instanceIndex.add(uint(step).mul(LANES));
          If(i.lessThan(amount), () => {${body}
          });
        });`);
  if (!lanes || !reduce?.includes("Math.ceil(amount / LANES)")) throw new Error("Missing GPUParticles3D bounds reduction");
  const emit = member("emitParticle").replace("this.#released", "this.released")
    .replace("this.#renderer === undefined", "!this.attached")
    .replaceAll("this.#renderer.compute(", "dispatch(");
  const spawn = member("#buildSpawn").replace('time as Node<"float">', 'time').replace('computeNode("spawn", spawn({ ...this.buffers, births }, request))', 'spawn({ positions:this.buffers.positions, velocities:this.buffers.velocities, births }, request)');
  writeFileSync(
    join(out, "particles.ts"),
    [
      'import { Box3, DataTexture, RGBAFormat, UnsignedByteType, Sprite, Vector3, Matrix4, type Camera, type UniformNode, type SpriteNodeMaterial, type StorageBufferNode, type ComputeNode, type TslNode } from "three/webgpu";',
      'import { time, deltaTime, instancedArray, If, Fn, Loop, instanceIndex, uint, uniform, vec3, vec4, min, max } from "three/tsl";',
      'import { GPUReadback } from "./gpu-readback.js";',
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
      ...["IGPUParticles3DSpawnRequest","IGPUParticles3DSpawnBuffers","IGPUParticles3DSpawnOptions","IGPUParticles3DOptions","IEmitParticleRequest","IGPUParticles3DStats","ISpawnState","finite"].map(name => part(name).getText()
        // Scriptw has no structural records for classes: a burst origin is the Vector3 games pass (`hit.position`).
        .replaceAll("?: { readonly x: number; readonly y: number; readonly z: number }", "?: Vector3").replace( /\bNode<"float">/g, "TslNode")),
      // Vector mutations precede immediate dispatch, before the render-time uniform refresh.
      part("setVector").getText()
        .replace("v: { readonly x: number; readonly y: number; readonly z: number } | undefined", "v: Vector3 | undefined")
        .replace("return void target.set(0, 0, 0);", "target.set(0, 0, 0); else")
        .replace(/}$/, "  uniformNode.value = target;\n}"),
      particles.find(s => ts.isVariableStatement(s) && s.declarationList.declarations[0].name.getText()==="DEAD_BIRTH").getText(),
      lanes.getText(),
      part("foldBounds").getText(),
      `declare function playerCompute(node: number): number;
declare function playerComputeBatch(input: Uint8Array): number;
function dispatch(node: ComputeNode): void {
  if (!playerCompute(node.nodeId)) throw new Error("TN_NATIVE_PARTICLES_DISPATCH");
}
let computeQueue: number[] | null = null;
let computeCap = 0;
let computeF64 = new Float64Array(0);
let computeU8 = new Uint8Array(0);
function flushComputeQueue(queue: number[]): void {
  const count = queue.length;
  if (count === 0) return;
  if (count === 1) {
    const nodeId = queue[0]!;
    queue.length = 0;
    if (!playerCompute(nodeId)) throw new Error("TN_NATIVE_PARTICLES_PROCESS");
    return;
  }
  if (count > computeCap) {
    computeCap = count;
    computeF64 = new Float64Array(count);
    computeU8 = new Uint8Array(computeF64.buffer);
  }
  for (let i = 0; i < count; i++) computeF64[i] = queue[i]!;
  queue.length = 0;
  const bytes = count === computeCap ? computeU8 : new Uint8Array(computeF64.buffer, 0, count * 8);
  if (!playerComputeBatch(bytes)) throw new Error("TN_NATIVE_PARTICLES_PROCESS");
}
export function beginParticleComputeBatch(): void {
  if (computeQueue === null) computeQueue = [];
  else computeQueue.length = 0;
}
export function flushParticleComputeBatch(): void {
  const queue = computeQueue;
  computeQueue = null;
  if (queue !== null) flushComputeQueue(queue);
}
export class GPUParticles3D extends Sprite {
  ${fields.map(member).join("\n")}
  override get visible(): boolean { return this.#authoredVisible && !this.#hiddenByCull; }
  override set visible(value: boolean) {
    this.#authoredVisible = value;
    super.visible = this.visible;
  }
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
    ${setup.slice(setup.findIndex(s => s.startsWith("if (options.lifetime")), setup.findIndex(s => s.startsWith("super("))).join("\n")}
    this.#boundsOverride = options.bounds;
    this.#padding = options.padding;
    this.#onCull = options.onCull ?? "pause";
    this.graceSeconds = options.graceSeconds ?? 1;
    this.#boundsEveryFrames = boundsEveryFrames;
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
    ${reduce}
    applySoftSprite(options.material,options.softSprite);
  }
  ${member("measuredBounds")}
  ${member("cull")}
  /** Seconds outside view before culling; Infinity disables it at runtime. */
  get graceSeconds(): number { return this.#graceSeconds; }
  set graceSeconds(value: number) {
    if ((!Number.isFinite(value) && value !== Number.POSITIVE_INFINITY) || value < 0)
      throw new Error("GPUParticles3D.graceSeconds must be non-negative.");
    this.#graceSeconds = value;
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
    // Restarted positions invalidate old bounds, including a pending copy.
    this.#readback?.dispose();
    this.#readback = this.#partials === undefined ? undefined : new GPUReadback({ attribute: this.#partials.value, everyFrames: 1 });
    this.#measuredBounds = undefined;
    this.#lands = 0;
    this.#outsideSince = undefined;
    this.#lastMeasure = this.#frame - this.#boundsEveryFrames;
    this.attached = true;
    const queued = this.#queued;
    this.#queued = [];
    for (const request of queued) this.emitParticle(request);
  }
  // Core's cull and bounds measurement. The view test is the engine's own call, as on V8 (PRD-828).
  process(camera?: Camera, simulatedSeconds?: number): void {
    if (this.released || !this.emitting) return;
    let readback = this.#readback;
    if (readback !== undefined && readback.stats.lands !== this.#lands) {
      this.#lands = readback.stats.lands;
      this.#measuredBounds = readback.data === undefined ? undefined : foldBounds(readback.data);
    }
    let reason: "outside-view" | "over-budget" | undefined;
    if (camera !== undefined && !this.castShadow && this.#authoredVisible) {
      const bounds = this.measuredBounds;
      if (bounds !== undefined && this.#graceSeconds !== Number.POSITIVE_INFINITY) {
        if (this.__boundsInView(camera, bounds, this.#padding ?? Number.NaN)) this.#outsideSince = undefined;
        else {
          const now = simulatedSeconds ?? 0;
          this.#outsideSince ??= now;
          if (now - this.#outsideSince >= this.#graceSeconds) reason = "outside-view";
        }
      } else this.#outsideSince = undefined;
      reason ??= this.#yielded ? "over-budget" : undefined;
    } else this.#outsideSince = undefined;
    const state = reason === undefined ? "running" : this.#onCull === "clear" ? "cleared" : "paused";
    if (state !== this.#state) {
      this.#transitions += 1;
      if (state === "running" && this.#onCull === "clear") this.restart();
      this.#state = state;
      readback = this.#readback;
    }
    this.#reason = reason;
    if (this.#hiddenByCull !== (reason !== undefined)) {
      this.#hiddenByCull = reason !== undefined;
      super.visible = this.visible;
    }
    if (reason !== undefined) return;
    if (computeQueue !== null) computeQueue.push(this.processNode.nodeId);
    else if (!playerCompute(this.processNode.nodeId)) throw new Error("TN_NATIVE_PARTICLES_PROCESS");
    this.#spawnedThisFrame = 0;
    this.dispatches++;
    this.#frame += 1;
    if (readback !== undefined && this.#reduce !== undefined && !readback.pending &&
        !(readback.stats.failures > 0 && readback.stats.lands === 0) &&
        this.#frame - this.#lastMeasure >= this.#boundsEveryFrames) {
      if (computeQueue !== null && computeQueue.length > 0) flushComputeQueue(computeQueue);
      this.#lastMeasure = this.#frame;
      dispatch(this.#reduce);
      readback.request();
    }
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
    this.#reduce?.dispose();
    this.#readback?.dispose();
    this.#partials?.value.dispose();
    this.buffers.positions.value.dispose();
    this.buffers.velocities.value.dispose();
  }
}`,
    ].join("\n"),
  );
  const staged = join(out, "particles.ts");
  writeFileSync(staged, readFileSync(staged, "utf8").replace("options.bounds.isBox3 !== true", "!(options.bounds instanceof Box3)"));
}
