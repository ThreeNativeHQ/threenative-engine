import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = dirname(fileURLToPath(import.meta.url));
const runtime = resolve(here, "../..");
export const physicsSource = resolve(runtime, "../physics/src/native/scriptw.ts");

export function buildPhysics(out) {
  const crate = join(runtime, "native/physics");
  const target = join(crate, "target");
  execFileSync("cargo", [
    "build",
    "--locked",
    "--manifest-path",
    join(crate, "Cargo.toml"),
    "--target-dir",
    target,
  ]);
  const object = join(out, "physics.o");
  const glue = join(out, "libphysics.a");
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
  const fn = (name, params, returns, symbol = name) => ({ name, params, returns, symbol });
  return {
    ffi_format: 7,
    functions: [
      fn("physicsCreate", ["f32", "f32", "f32"], "pointer"),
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
      fn("physicsRemove", ["pointer", "u32"], "bool", "tn_physics_remove_body"),
      fn("physicsAreas", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsDrain", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsStep", ["pointer", "f32", "bytes"], "bool"),
      fn("physicsTransforms", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsCharacters", ["pointer", "mutable-bytes"], "i32"),
      fn("physicsContacts", ["pointer", "u32", "bytes", "mutable-bytes"], "i32"),
      fn("physicsDestroy", ["pointer"], "void", "tn_physics_destroy"),
    ],
    libraries: [glue, join(target, "debug/libthreenative_native_physics.a")],
    system_libraries: ["dl", "pthread", "m"],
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
          `export class ${id} {`,
          ...s.members
            .filter(
              (m) =>
                !skip.includes(m.name?.getText(file)) &&
                !(id === "RigidBody3D" && ts.isGetAccessor(m) && m.name.text === "linearVelocity"),
            )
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
    "buoyancy",
    "applyImpulse",
    "applyForce",
    "applyForceAtPoint",
    "position",
  ];
  const bodies = [
    select(
      "CharacterBody3D",
      null,
      bodySkip.filter((x) => x !== "buoyancy"),
    ),
    select(
      "RigidBody3D",
      null,
      bodySkip.filter((name) => name !== "syncToPhysics"),
    ),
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
    .replaceAll("this.buoyancy?.dispose();", "")
    .replaceAll("this.buoyancy = undefined;", "")
    .replaceAll("IPhysicsBodyHandle", "IBody")
    .replaceAll("IPhysicsColliderHandle", "IBody")
    .replaceAll("IPhysicsHandle", "IBody");
  const shape = select(
    "CollisionShape3D",
    ["finitePositive", "CollisionShape3D"],
    ["#backendRaw", "raw", "bindRaw", "heightfield", "setSensor", "fromMesh"],
  )
    .replace('applyRaw(this.#backendRaw, "setCollisionGroups", groups);', "")
    .replace(
      /\}$/,
      `
     static fromMesh(mesh:Mesh,kind:string):CollisionShape3D{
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
    source("native/scriptw"),
    select("simulation", [
      "PhysicsShapeKind",
      "IPhysicsShapeDescriptor",
      "PhysicsBodyType",
      "effectiveContinuousCollision",
      "IPhysicsBodyCreateOptions",
      "IPhysicsCharacterOptions",
    ]).replace("readonly shape?: unknown;", ""),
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
    // The generated decompose stores its receiver, but a live matrixWorld is read-only.
    select("static-colliders")
      .replace("source: Mesh,", "geometry: BufferGeometry,")
      .replaceAll("new Mesh(source.geometry)", "new Mesh(geometry)")
      .replaceAll("addCollider(context, object,", "addCollider(context, object.geometry,")
      .replace("transform.decompose(", "new Matrix4().copy(transform).decompose(")
      .replaceAll("position === undefined", "position === null"),
    readFileSync(join(here, "physics-plugin.ts"), "utf8"),
  ]
    .join("\n")
    .replaceAll('Pick<Vector3, "x" | "y" | "z">', "IVector")
    .replaceAll('Pick<Object3D, "position" | "quaternion">', "Object3D")
    .replaceAll("Readonly<Float32Array>", "Float32Array")
    .replaceAll("Readonly<{ x: number; y: number; z: number }>", "IVector");
  writeFileSync(
    path,
    text
      .replace(/(from|to):\s*IVector/g, "$1:Vector3")
      .replace("teleport(position: IVector)", "teleport(position: Vector3)")
      .replace(
        "setBodyTransform(this.body.id, position)",
        "setBodyTransform(this.body.id, vectorRecord(position))",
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
