export interface INotOwnedCapability {
  readonly id: string;
  readonly situations: readonly string[];
  readonly guidance: string;
}

/**
 * Measured requests for which the framework deliberately owns no complete system. These rows are
 * guidance, not capabilities: an authoring agent should write the mechanic in the game or add its
 * own dependency instead of selecting an unrelated engine export.
 */
export const NOT_OWNED_CAPABILITIES: readonly INotOwnedCapability[] = [
  {
    guidance:
      "The framework owns no inventory system. Write inventory state in your project's src/ with plain objects under ctx.state, and read node_modules/create-threenative/agent-docs/references/gameplay-recipes.md for the template recipe.",
    id: "inventory",
    situations: ["inventory system", "manage inventory contents"],
  },
  {
    guidance:
      "The engine does no occlusion culling: an object behind a wall is still drawn. It does cull each camera's frustum and skip objects under renderer.minimumProjectedPixels, by default. In your project's src/, set visible = false on rooms the player cannot see, or stream a large world with WorldCells from @threenative/core/world, whose ?tnOcclusion=measure flag counts what occlusion would save. Confirm the cost first with TN_FRAME_BUDGET.",
    id: "occlusion-culling",
    situations: ["occlusion culling"],
  },
  {
    guidance:
      "The framework owns no dialogue system. Write the conversation data and state in your project's src/; render it with the template UI (starter uses src/ui/), and read node_modules/create-threenative/agent-docs/references/gameplay-recipes.md.",
    id: "dialogue",
    situations: ["NPC dialogue system", "write conversation choices for an NPC"],
  },
  {
    guidance:
      "The framework runs hosted rooms in @threenative/backend: createBackend().rooms.create(), .join(code) or .quickJoin() open a lobby, room.send() reaches everybody or one peer and room.state is ordered by the room's Durable Object, and a pair of players upgrades those messages to an ordered WebRTC data channel when both can reach each other (the relay is the fallback, and rtc: { iceServers: [] } forces it). The authenticated transport seam stays at @threenative/core/net: import connect with an HTTPS endpoint and a game-issued credential; it validates channels, message sizes and bounded queues, but reliable overflow returns false and native qualification depends on the installed bridge (iOS remains unverified). Not owned: authoritative replication, snapshots, prediction, interpolation and rejoin policy, which stay game rules in your project's src/ on either transport.",
    id: "networked-multiplayer",
    situations: ["authoritative replication", "client prediction"],
  },
  {
    guidance:
      'The framework owns no vegetation render system: wind and materials are your look, in your project\'s src/render/. Trees come from the optional bake package: npm i -D @threenative/procedural-environment, then await bakeVegetation({ preset: "oak", seed: 7, lods: [0, 1], out: "assets/trees" }) writes one GLB per LOD (vegetationPresets() lists the 28 species). Each GLB carries COLOR_0, TEXCOORD_0, embedded bark and leaf textures, alpha-masked leaves and a per-vertex _WIND vec4 (x trunk sway m, y branch sway m, z leaf flutter m, w phase). Cook them with assets.models.passes.prune: false (prune strips the uv and _WIND your materials read), load with ctx.assets.model and re-material by glTF material name (bark, foliage). Write the sway as TSL in render/wind.ts: attribute("_wind", "vec4") scaled by a time uniform and a world wind direction, pushed through modelWorldMatrixInverse so it stays in world metres. A terrain world takes the same trees through the species prefix arbor:<preset>[@seed].',
    id: "procedural-environment",
    situations: ["runtime wind sway shader", "wind animation render system for leaves"],
  },
  {
    guidance:
      "The framework owns no caustics or pool-water look: refraction light patterns are your look, in your project's src/render/. Install the opt-in Clearwater module: node node_modules/create-threenative/template-assets/clearwater/install.mjs copies MIT source into src/ (render/clearwaterCaustics.ts is a refracted-grid caustic pass driven by the same RippleField and SpectralOcean as the surface). Then const water = createClearwater(ctx, { size, center, level, depth, sunDirection }); water.disturb(x, z, radius, amplitude) on impacts and water.follow(x, z) on the player. Options caustics, causticsResolution (64-1024, default 512), causticsSegments (8-256, default 128) and causticsStrength (0-1, default 0.65) tune the pass. To float a body, give Buoyancy3D from @threenative/physics a surface whose sample(x, z) returns { height: water.sampleHeight(x, z)?.height ?? level }, because sampleHeight is undefined until the GPU readback arrives.",
    id: "pool-caustics",
    situations: ["caustics on a pool floor", "refracted sunlight caustics in a swimming pool"],
  },
  {
    guidance:
      "The framework owns no IK system. Copy the MIT source in examples/integrations/ik/src/ (https://github.com/ThreeNativeHQ/threenative/tree/develop/examples/integrations/ik) into your src/ and follow its README: it needs the closed-chain-ik/core dependency its own package.json pins, three keeps the only rendered pose, and new ConstrainedIK({root, joints: [{bone, axes, min, max}], effectors: [{bone, orientation?}], iterations, positionTolerance, rotationTolerance}) admits direct Bone hierarchies under rigid or positive-uniform-scale parents (shear, reflection, non-uniform or singular scale throws before the pose is touched). Call ik.update(targets) once per frame after AnimationPlayer/mixer and before render, with one world-space metre position per effector in order plus an optional quaternion only where the effector declared orientation: true; it never starts a loop, never moves the root and installs no bone translation or root-motion controller. Joint limits are X/Y/Z offsets relative to the animation pose supplied that call, so reapply the animation pose before solving to avoid accumulation, and the solver only rotates: bone lengths hold to under 1e-15 m. Iterations are 1-128; an unreachable goal returns converged false with finite residuals and never throws, a solver failure restores the original pose, and dispose() at scene teardown. Worked demo: the rifle grip game in examples/constrained-ik/, which plays on web, desktop native and Android.",
    id: "constrained-ik",
    situations: [
      "two-handed grip on a prop",
      "grip shared by two hands",
      "rifle grip follows sway",
      "inverse kinematics for a hand on a target",
      "hand IK pose correction",
      "elbow limits during an aiming pose",
    ],
  },
];
