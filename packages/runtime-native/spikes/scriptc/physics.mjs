import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url));
const runtime = resolve(here, "../..");
export const physicsSource = resolve(runtime, "../physics/src/native/scriptw.ts");

// Use the exact Rapier archive linked by the V8 control. A renderer-only
// configuration may have no physics target and needs its own release build.
export function physicsArchive(libs) {
  const cache = readFileSync(join(libs, "CMakeCache.txt"), "utf8");
  const archive = /^THREENATIVE_PHYSICS_LIBRARY:(?:FILEPATH|STRING)=(.+)$/m.exec(cache)?.[1];
  if (archive) {
    if (!archive.endsWith("/release/libthreenative_native_physics.a") || !existsSync(archive))
      throw new Error(`TN_SCRIPTW_PHYSICS_RELEASE ${archive}`);
    return archive;
  }
  const crate = join(runtime, "native/physics");
  const target = join(crate, "target");
  execFileSync("cargo", [
    "build",
    "--release",
    "--locked",
    "--manifest-path",
    join(crate, "Cargo.toml"),
    "--target-dir",
    target,
  ]);
  return join(target, "release/libthreenative_native_physics.a");
}

export function buildPhysics(out, { staticOnly = false } = {}) {
  const glue = join(out, "libphysics.a");
  let libs = null;
  if (!staticOnly) {
    libs = resolve(process.env.TN_RENDER_LIBS ?? join(runtime, "build/tn-engine-only"));
    const object = join(out, "physics.o");
    execFileSync("clang", [
      "-std=c11",
      "-Wall",
      "-Wextra",
      "-Werror",
      "-O2",
      "-I",
      join(runtime, "include"),
      "-c",
      join(here, "physics.c"),
      "-o",
      object,
    ]);
    execFileSync("ar", ["rcs", glue, object]);
  }
  const fn = (name, params, returns, symbol = name) => ({ name, params, returns, symbol });
  return {
    ffi_format: 7,
    functions: [
      fn("physicsCreate", ["f32", "f32", "f32"], "pointer"),
      fn("physicsImpulse", ["pointer","u32","f32","f32","f32"], "i32","tn_physics_apply_body_impulse"),
      fn("physicsHeightfield", ["pointer","u32","bytes","u32","u32","f32","f32","f32"],"bool"),
      fn("physicsBody", ["pointer", "u32", "u32", "u32", "bytes", "bytes", "bytes"], "bool"),
      fn(
        "physicsCharacter",
        [
          "pointer",
          "u32",
          "f32",
          "f32",
          "bool",
          "f32",
          "f32",
          "bool",
          "bool",
          "f32",
          "u32",
          "bool",
        ],
        "bool",
      ),
      fn("physicsReadVelocity", ["pointer", "u32", "mutable-bytes"], "i32"),
      fn("physicsVehicle", ["pointer", "u32", "u32", "f32", "f32", "f32", "bytes"], "i32"),
      fn("physicsVehicleState", ["pointer", "u32", "mutable-bytes"], "i32"),
      fn(
        "physicsVehicleInput",
        ["pointer", "u32", "f32", "f32", "f32"],
        "bool",
        "tn_physics_set_vehicle_input",
      ),
      fn(
        "physicsVehicleFriction",
        ["pointer", "u32", "u32", "f32"],
        "bool",
        "tn_physics_set_vehicle_wheel_friction",
      ),
      fn(
        "physicsVehicleReset",
        ["pointer", "u32", "f32", "f32", "f32", "f32"],
        "bool",
        "tn_physics_reset_vehicle",
      ),
      fn("physicsShape", ["pointer", "u32", "u32", "bytes", "mutable-bytes"], "i32"),
      fn("physicsRay", ["pointer", ...Array(6).fill("f32"), "u32", "bool", "mutable-bytes"], "i32"),
      fn(
        "physicsTeleport",
        ["pointer", "u32", "f32", "f32", "f32"],
        "bool",
        "tn_physics_set_body_transform",
      ),
      fn(
        "physicsVelocity",
        ["pointer", "u32", "f32", "f32", "f32"],
        "i32",
        "tn_physics_set_body_linear_velocity",
      ),
      fn(
        "physicsForce",
        ["pointer", "u32", "f32", "f32", "f32"],
        "i32",
        "tn_physics_apply_body_force",
      ),
      fn("physicsPointForce", ["pointer","u32",...Array(6).fill("f32")], "i32", "tn_physics_apply_body_force_at_point"),
      fn("physicsRemove", ["pointer", "u32"], "bool", "tn_physics_remove_body"),
      fn("physicsAreas", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsDrain", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsStep", ["pointer", "f32", "bytes"], "bool"),
      fn("physicsTransforms", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsCharacters", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsContacts", ["pointer", "u32", "bytes", "mutable-bytes"], "i32"),
      fn("physicsDestroy", ["pointer"], "void", "tn_physics_destroy"),
    ],
    libraries: staticOnly ? [] : [glue, physicsArchive(libs)],
    system_libraries: staticOnly ? [] : ["dl", "pthread", "m"],
  };
}

// Project the shared node implementations onto the API the linked player supports.
// The browser and V8 backend selection graph cannot enter a scriptw compilation.
export function physicsEntry(out) {
  const source = (name) => readFileSync(resolve(runtime, "../physics/src", `${name}.ts`), "utf8");
  const select = (name, allowed, skip = []) => {
    const file = ts.createSourceFile(`${name}.ts`, source(name), ts.ScriptTarget.Latest, true);
    return file.statements
      .flatMap((s) => {
        if (ts.isImportDeclaration(s)) return [];
        const id = s.name?.text ?? s.declarationList?.declarations[0].name.text;
        if (allowed && !allowed.includes(id)) return [];
        if (!ts.isClassDeclaration(s)) return [s.getText(file)];
        return [
          `export class ${id} ${s.heritageClauses?.map((c) => c.getText(file)).join(" ") ?? ""} {`,
          ...s.members
            .filter((m) => !skip.includes(m.name?.getText(file)))
            .map((m) => m.getText(file)),
          "}",
        ];
      })
      .join("\n");
  };
  const path = join(out, "physics.ts");
  const bodySkip = [
    "syncFromPhysics",
    "syncToPhysics",
    "interpolate",
    "#interpolate",
    "position",
  ];
  const bodies = [
    select(
      "CharacterBody3D",
      null,
      bodySkip,
    ),
    select(
      "RigidBody3D",
      null,
      bodySkip.filter((name) => name !== "syncToPhysics" && name !== "position"),
    ).replace("return position;","return vectorRecord(position);").replace(" ?? this.#simulation.readBodyTransform?.(this.body.id)?.position","").replace("this.#physics?.resetInterpolation?.(this.#object);",""),
    select("VehicleBody3D", null, ["#readState", "#setInput", "object"])
      .replace(
        /const simulation = requirePhysicsSimulation[\s\S]*?super\(\{/,
        "const simulation = options.physics.directSpaceState; super({",
      )
      .replace("world: options.world,", "")
      .replace(
        "readonly #simulation: IPhysicsSimulation;",
        "readonly #simulation: PlayerSimulation;",
      )
      .replace("this.#readState = readVehicleState;", "")
      .replace("this.#setInput = setVehicleInput;", "")
      .replace("createVehicle.call(simulation,", "simulation.createVehicle(")
      .replace("this.#setInput(", "this.#simulation.setVehicleInput(")
      .replace("this.#readState(", "this.#simulation.readVehicleState(")
      .replace(
        /const set = this.#simulation.setVehicleWheelFriction;[\s\S]*?set.call\(this.#simulation,/,
        "this.#simulation.setVehicleWheelFriction(",
      )
      .replace('Pick<Object3D["position"], "x" | "y" | "z">', "IVector")
      .replace("this.physics?.resetInterpolation?.(this.#object);", "")
      // Scriptw lays out private members by name across the inheritance chain.
      .replaceAll("#", "#vehicle_"),
    select("Area3D", [
      "AreaEvent",
      "AreaHandler",
      "IAreaContact",
      "IArea3DOptions",
      "Area3D",
      "MAX_CONTACT_LOG",
    ])
      .replace(
        "Object.assign(this.#position, resolveInitialTransform(options, { x: 0, y: 0, z: 0 }).position);",
        "this.#position = {...(options.position ?? this.#position)};",
      )
      .replace(
        "Object.assign(this.#position, position);",
        "this.#position.x=position.x; this.#position.y=position.y; this.#position.z=position.z;",
      )
      .replace("ReadonlyMap<number, PhysicsBody3D>", "Map<number, PhysicsBody3D>"),
  ]
    .join("\n")
    .replaceAll("readonly world?: IPhysicsWorldHandle | unknown;", "")
    .replaceAll("readonly physics?: IPhysicsContext;", "readonly physics: IPhysicsContext;")
    .replaceAll("requirePhysicsSimulation(options.physics, options.world)", "options.physics")
    .replaceAll(
      "readonly #simulation: IPhysicsSimulation;",
      "readonly #simulation: IPhysicsContext;",
    )
    .replaceAll("this.#physics?.resetInterpolation?.(this.object);", "")
    .replaceAll("options.shape.bindRaw(registration.rawShape);", "")
    .replaceAll("IPhysicsBodyHandle", "IBody")
    .replaceAll("IPhysicsColliderHandle", "IBody")
    .replaceAll("IPhysicsHandle", "IBody");
  const collision=source("CollisionShape3D");
  const primitive=collision.slice(collision.indexOf("geometry.computeBoundingBox();",collision.indexOf("static fromMesh")),collision.indexOf("return CollisionShape3D.box(width, height, depth);")+"return CollisionShape3D.box(width, height, depth);".length);
  const shape = select(
    "CollisionShape3D",
    ["finitePositive", "CollisionShape3D"],
    ["#backendRaw", "raw", "bindRaw", "setSensor", "fromMesh"],
  )
    .replace("shape: { ncols: columns - 1, nrows: rows - 1, scale },", "")
    .replace('applyRaw(this.#backendRaw, "setCollisionGroups", groups);', "")
    .replace(
      /\}$/,
      `
     static fromMesh(mesh:Mesh,kind?:string):CollisionShape3D{
       if(kind===undefined){
         const geometry=mesh.geometry;
         const inferred=geometry.type.toLowerCase().includes("sphere")?"sphere":geometry.type.toLowerCase().includes("capsule")?"capsule":"box";
         ${primitive}
       }
       if(kind!=="trimesh")throw new Error("TN_SCRIPTW_SHAPE "+kind);
       const p=mesh.geometry.getAttribute("position");
       if(p===null)throw new Error("CollisionShape3D.fromMesh requires vertex positions");
       const vertices=new Float32Array(p.count*3);
       for(let i=0;i<p.count;i++){
         vertices[i*3]=p.getX(i)*mesh.scale.x;
         vertices[i*3+1]=p.getY(i)*mesh.scale.y;
         vertices[i*3+2]=p.getZ(i)*mesh.scale.z;
       }
       const index=mesh.geometry.getIndex();
       const ids=new Uint32Array(index===null?p.count:index.count);
       for(let i=0;i<ids.length;i++)ids[i]=index===null?i:index.getX(i);
       return CollisionShape3D.trimesh(vertices,ids);
     }
   }`,
    );
  const text = [
    'import {BufferGeometry,InstancedMesh,Matrix4,Mesh,Object3D,Quaternion,Vector3} from "three";',
    source("native/scriptw").replace("private world: bigint;", "protected world: bigint;"),
    select("PhysicsDirectSpaceState3D", ["IIntersectShapeOptions"]).replace(
      "PhysicsQueryVector3",
      "Vector3 | IVector",
    ),
    select("simulation", [
      "IPhysicsVector3",
      "IPhysicsVehicleCreateOptions",
      "IPhysicsVehicleWheelOptions",
      "IPhysicsVehicleInput",
      "IPhysicsVehicleState",
      "PHYSICS_CONTACT_STRIDE",
      "PHYSICS_VEHICLE_WHEEL_STRIDE",
      "MAX_PHYSICS_QUERY_RESULTS",
      "PhysicsShapeKind",
      "IPhysicsShapeDescriptor",
      "PhysicsBodyType",
      "effectiveContinuousCollision",
      "IPhysicsBodyCreateOptions",
      "IPhysicsCharacterOptions",
    ]).replace("readonly shape?: unknown;", ""),
    select("native/host", [
      "NATIVE_VEHICLE_WHEEL_WIDTH",
      "RAPIER_DEFAULT_MAX_SUSPENSION_TRAVEL",
      "flattenVehicleWheels",
    ]),
    select("collision"),
    select("transformRecord"),
    select("Area3D", [
      "InitialPosition",
      "InitialTransformSource",
      "InitialTransform",
      "IDENTITY_ROTATION",
      "resolveInitialTransform",
    ]),
    shape,
    bodies,
    source("snow").split('from "@threenative/core/world";')[0]+'from "@threenative/core/world";',
    select("snow")
      .replaceAll("positive(","snowPositive(")
      .replace("const binding: ISnowPhysicsBinding =", "const binding =")
      .replace(/get contacts\(\)[\s\S]*?observe\(\)/, "contacts,supported,surface,surfaceVersion,version,observe()")
      .replace("refreshSurface();", "refreshSurface(); binding.contacts=contacts; binding.supported=supported; binding.surfaceVersion=surfaceVersion; binding.version=snow.version;")
      .replaceAll("IPhysicsColliderHandle","IBody")
      .replace(/const simulation = options.physics.simulation;[\s\S]*?const snow =/, "const simulation=options.physics; const snow =")
      .replace("setColliderShape(surface,", "simulation.directSpaceState.setColliderShape(surface,")
      .replaceAll("readContacts(surface,", "simulation.directSpaceState.readContacts(surface.id,")
      .replace("readBodyTransform(entry.", "simulation.readBodyTransform(entry.")
      .replace(/const registration = simulation.createBody\(\{[\s\S]*?const surfaceBody = registration.body;/,
        `const registration = new RigidBody3D({
           physics:simulation,type:"fixed",entity:"threenative.snow.surface",
           position:{x:field.origin.x,y:0,z:field.origin.z},
           collisionLayer:options.collisionLayer,collisionMask:options.collisionMask,
           shape:CollisionShape3D.heightfield(field.rows,field.columns,colliderHeights,{x:field.width,y:1,z:field.depth})
         });
         const surface = registration.collider;`)
      .replace("simulation.removeBody(surfaceBody.id)", "registration.dispose()"),
    select("Buoyancy3D")
      .replace("readonly [number, number, number]", "[number, number, number]")
      .replace('"x" in value', "!Array.isArray(value)")
      .replace(" || physics.addBuoyancy === undefined","")
      .replace("this.#physics.removeBuoyancy?.(this)", "this.#physics.removeBuoyancy(this)")
      .replace("point.force, point.worldPosition","point.force, vectorRecord(point.worldPosition)"),
    // The generated decompose stores its receiver, but a live matrixWorld is read-only.
    select("static-colliders")
      .replace("source: Mesh,", "geometry: BufferGeometry,")
      .replaceAll("new Mesh(source.geometry)", "new Mesh(geometry)")
      .replaceAll("addCollider(context, object,", "addCollider(context, object.geometry,")
      .replace("transform.decompose(", "new Matrix4().copy(transform).decompose(")
      .replaceAll("position === undefined", "position === null"),
    readFileSync(join(here, "physics-plugin.ts"), "utf8"),
    'export function softBodyCollision(..._bodies: readonly RigidBody3D[]): undefined { throw new Error("TN_NATIVE_SOFTBODY_COLLISION_UNSUPPORTED"); }',
  ]
    .join("\n")
    .replaceAll('Pick<Vector3, "x" | "y" | "z">', "IVector")
    .replaceAll('Pick<Object3D, "position" | "quaternion">', "Object3D")
    .replaceAll("Readonly<Float32Array>", "Float32Array")
    .replaceAll("Readonly<{ x: number; y: number; z: number }>", "IVector");
  writeFileSync(
    path,
    text
      .replace(/(from|to):\s*IVector/g, "$1: Vector3 | IVector")
      .replaceAll("teleport(position: IVector", "teleport(position: Vector3 | IVector")
      .replace("resetVehicle(id: number, p: IVector", "resetVehicle(id: number, p: Vector3 | IVector")
      .replaceAll("position?: IVector;", "position?: Vector3 | IVector;")
      .replace("position?: InitialPosition;", "position?: Vector3 | InitialPosition;")
      .replace("position: source.position, rotation:", "position: {x:source.position.x, y:source.position.y,z:source.position.z}, rotation:")
      .replace(
        "setBodyTransform(this.body.id, position)",
        "setBodyTransform(this.body.id, {x:position.x,y:position.y,z:position.z})",
      )
      .replace("this.#solved : at;", "this.#solved : vectorRecord(at);")
      .replaceAll(
        /position: (source|this)\.object\.position/g,
        "position: vectorRecord($1.object.position)",
      )
      .replaceAll(
        /rotation: (source|this)\.object\.quaternion/g,
        "rotation: rotationRecord($1.object.quaternion)",
      ),
  );
  return path;
}
