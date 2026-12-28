import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { finishMeshBaseTraversal } from "./scene-extra.mjs";

const catalog = fileURLToPath(new URL("../../../three-native/api/catalog.json", import.meta.url));

export function scriptwCatalog(out, three) {
  const input = JSON.parse(readFileSync(catalog, "utf8"));
  const { reference, entries } = input;
  if (JSON.parse(readFileSync(join(three, "package.json"), "utf8")).version !== reference.three)
    throw new Error("scriptw needs the catalog's pinned three version");
  appendFileSync(
    join(out, "support.ts"),
    readFileSync(new URL("catalog-support.ts", import.meta.url)),
  );
  appendFileSync(
    join(out, "support.ts"),
    readFileSync(new URL("../../../three-native/src/addons/data-utils.ts", import.meta.url)),
  );
  // three accepts a plain array for Float32BufferAttribute and types getAttribute as non-null.
  entries.find((e) => e.name === "Float32BufferAttribute").constructor[0].type =
    "TypedArray | number[]";
  entries
    .find((e) => e.name === "BufferGeometry")
    .methods.find((m) => m.name === "getAttribute").overloads[0].returns = "BufferAttribute";
  const entry = (name) => entries.find((e) => e.name === name);
  for (const track of ["NumberKeyframeTrack", "QuaternionKeyframeTrack", "VectorKeyframeTrack"]) {
    const item = entry(track);
    for (const field of item.fields) if (field.name === "values" || field.name === "times") field.type = "number[]";
    if (!item.fields.some((field) => field.name === "values"))
      item.fields.push({ name: "values", type: "number[]", mutable: false });
  }
  entry("Material").fields.push({ name: "alphaTest", type: "number", mutable: true });
  for (const name of ["color", "emissive"]) {
    const fields = entry("Material").fields;
    if (!fields.some((field) => field.name === name))
      fields.push({ name, type: "Color", mutable: false, lifetime: "owned", status: { kind: "supported" } });
  }
  for (const name of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap"])
    if (!entry("Material").fields.some((field) => field.name === name))
      entry("Material").fields.push({ name, type: "Texture | null", mutable: true, lifetime: "owned", status: { kind: "supported" } });
  for (const name of ["metalness", "roughness", "normalScale", "envMap", "envMapIntensity", "emissiveIntensity", "aoMapIntensity"]) {
    const field = entry("MeshStandardMaterial").fields.find((item) => item.name === name);
    if (field && !entry("Material").fields.some((item) => item.name === name))
      entry("Material").fields.push(field);
  }
  // Read-only C++ getters and literal boolean type tags must never emit C++ setters or ABI roundtrips.
  for (const [clsName, fieldName] of [
    ["Box3", "isBox3"],
    ["Fog", "isFog"],
    ["FogExp2", "isFogExp2"],
    ["Scene", "isScene"],
  ]) {
    const f = entry(clsName)?.fields?.find((field) => field.name === fieldName);
    if (f) {
      f.type = "true";
      f.mutable = false;
      f.status = { kind: "supported" };
    }
  }
  for (const [clsName, fieldName] of [
    ["Material", "type"],
    ["BufferGeometry", "id"],
    ["BufferGeometry", "uuid"],
    ["BufferAttribute", "gpuType"],
    ["BufferAttribute", "updateRanges"],
  ]) {
    const f = entry(clsName)?.fields?.find((field) => field.name === fieldName);
    if (f) f.mutable = false;
  }
  for (const shadowCls of ["DirectionalLightShadow", "PointLightShadow", "SpotLightShadow"]) {
    const s = entry(shadowCls);
    if (!s) continue;
    for (const flagName of ["autoUpdate", "needsUpdate"]) {
      if (!s.fields.some((f) => f.name === flagName)) {
        s.fields.push({ name: flagName, type: "boolean", mutable: true, lifetime: "owned", status: { kind: "supported" } });
      }
    }
  }
  // three tags each instanced attribute; finishCatalog answers it from the class, not the engine.
  entry("BufferAttribute").fields.push({ name: "isInstancedBufferAttribute", type: "boolean", mutable: false });
  entry("BufferAttribute").fields.push({ name: "__arrayWrites", type: "number", mutable: false });
  const arg = (name, type = "number", optional = true) => ({ name, type, optional });
  entry("Texture").constructor = [
    arg("canvas", "HTMLCanvasElement | OffscreenCanvas | null"),
    ...["mapping","wrapS","wrapT","magFilter","minFilter","format","type","anisotropy"].map(name=>arg(name)),
    arg("colorSpace","string"),
  ];
  // Let the generator place the internal handle after all four public arguments.
  entry("AnimationClip").constructor = [
    arg("name", "string"), arg("duration"), arg("tracks", "number[]"), arg("blendMode"),
  ];
  entry("CompressedTexture").constructor = [
    ...["levelCount","width","height","format","type","mapping","wrapS","wrapT","magFilter","minFilter","anisotropy"].map(name=>arg(name)),
    arg("colorSpace","string"),
  ];
  entry("Skeleton").constructor = [arg("bones", "number[]", false), arg("boneInverses", "Matrix4[]", false)];
  for (const name of ["DirectionalLightShadow", "PointLightShadow", "SpotLightShadow"]) {
    const methods = entry(name).methods;
    if (!methods.some((method) => method.name === "updateMatrices"))
      methods.push({
        name: "updateMatrices",
        async: false,
        overloads: [{ parameters: [{ name: "light", type: "Object3D", optional: false }], returns: "void" }],
        status: { kind: "supported" },
      });
    if (!methods.some((method) => method.name === "getFrustum"))
      methods.push({
        name: "getFrustum",
        async: false,
        overloads: [{ parameters: [], returns: "Frustum" }],
        status: { kind: "supported" },
      });
  }
  entry("ShapeGeometry").constructor = [arg("shape", "Shape"), arg("curveSegments")];
  for (const name of ["Path", "Shape", "SplineCurve"])
    entry(name).constructor = [arg("points", "Vector2[]", false)];
  entry("TubeGeometry").constructor = [
    arg("path", "CatmullRomCurve3 | QuadraticBezierCurve3"),
    arg("tubularSegments"),
    arg("radius"),
    arg("radialSegments"),
    arg("closed", "boolean"),
  ];
  entry("LatheGeometry").constructor = [
    arg("points", "Vector2[]", false),
    arg("segments"),
    arg("phiStart"),
    arg("phiLength"),
  ];
  entry("CatmullRomCurve3").constructor = [
    arg("points", "Vector3[]", false),
    arg("closed", "boolean"),
    arg("curveType", "string"),
    arg("tension"),
  ];
  entry("BufferGeometry").methods.find(
    (m) => m.name === "setFromPoints",
  ).overloads[0].parameters[0].type = "Vector3[]";
  entry("Box3").methods.find((m) => m.name === "expandByPoint").overloads[0].parameters[0].type =
    "Vector3";
  entry("ExtrudeGeometry").constructor = [arg("shape", "Shape"), arg("options", "number[]")];
  entry("RenderTarget").constructor = [arg("width"), arg("height"), arg("options", "number[]")];
  const path = join(out, "catalog.json");
  writeFileSync(path, JSON.stringify(input));
  const support = join(out, "support.ts");
  const toArray = "toArray(array: number[] | Float32Array | Float64Array = [], offset: number = 0)";
  writeFileSync(
    support,
    readFileSync(support, "utf8").replaceAll(
      toArray,
      `toArray(): number[];\n  toArray(array: number[] | Float32Array | Float64Array, offset?: number): number[] | Float32Array | Float64Array;\n  ${toArray}`,
    ),
  );
  return path;
}

// Native scriptw currently targets Linux x64. Reuse the primary checkout's staged Skia in a worktree.
export function buildCanvas(runtime, gen, ffi) {
  const primary = dirname(
    execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      encoding: "utf8",
    }).trim(),
  );
  const skia = [
    process.env.SCRIPTW_SKIA,
    join(runtime, "third_party/skia"),
    join(primary, "packages/runtime-native/third_party/skia"),
  ].find((root) => root && existsSync(join(root, "build/linux-gpu/lib/Release/x64/libskia.a")));
  if (!skia)
    throw new Error("Stage Linux x64 Skia or set SCRIPTW_SKIA to the staged skia directory");
  ffi.libraries.push(join(skia, "build/linux-gpu/lib/Release/x64/libskia.a"));
  ffi.system_libraries = [...new Set([...ffi.system_libraries, "fontconfig", "freetype", "dl"])];
  return ["spikes/scriptc/canvas.cpp", "src/canvas/canvas2d.cpp"].map((file, i) => {
    const object = join(gen, `canvas${i}.o`);
    execFileSync(
      "clang++",
      [
        "-std=c++20",
        "-O1",
        "-DMYSTRAL_HAS_SKIA",
        "-I",
        join(runtime, "include"),
        "-I",
        join(runtime, "src"),
        "-I",
        join(skia, "build/include"),
        "-c",
        resolve(runtime, file),
        "-o",
        object,
      ],
      { stdio: "inherit" },
    );
    return object;
  });
}

// Scriptw gives each Mesh<G, M> specialization a distinct runtime class.
// Traversal needs one live slot for geometry and one for material.
function stageMesh(source) {
  let block = source;
  const slots = [];
  for (const [name, type, base] of [
    ["geometry", "TGeometry", "BufferGeometry"],
    ["material", "TMaterial", "Material | Material[]"],
  ]) {
    const start = block.indexOf("  private _"+name+":");
    const setter = block.indexOf("  set "+name+"(", start);
    const end = block.indexOf("}", setter);
    if (start < 0 || setter < 0 || end < 0) throw new Error("Missing generated Mesh."+name);
    const slot = block.slice(start,end+1);
    const shared = "mesh"+name[0].toUpperCase()+name.slice(1);
    slots.push(slot.replaceAll(type,base).replace("private _","protected _").replaceAll(" "+name+"("," "+shared+"("));
    block = block.replace(slot, `  get ${name}(): ${type} { return this.${shared} as ${type}; }
  set ${name}(value: ${type}) { this.${shared} = value; }`);
  }
  // Imported primitives may have no material, one material or grouped slots.
  // Capture all handle IDs before adopting any of them (adoption reads type).
  const id=slots[1].match(/get\(this.handle, (\d+)\)/)?.[1];
  if(!id)throw new Error("TN_PLAYER_MESH_MATERIAL_SLOT");
  slots.push(`materialSlots():Material[]{
    const cached=this._material;
    if(cached!==null)return Array.isArray(cached)?cached:[cached];
    get(this.handle,${id});
    const ids=resultObjects();
    if(!ids.length) ids.push(resultObject());
    const values:Material[]=[];
    for(const id of ids){
      const value=adoptMaterial(id);
      if(value!==null) values.push(value);
    }
    if(values.length===1)this._material=values[0]!;
    else if(values.length>1)this._material=values.slice();
    return values;
  }`);
  return block
    .replace(/export class Mesh(<.*>) extends Object3D \{/, `export class MeshBase extends Object3D {
${slots.join("\n")}
}
export class Mesh$1 extends MeshBase {`)
    // Scriptw generic subclass instantiations drop inherited methods (Object3D.add calls
    // Mesh.dispatchEvent); emit one concrete, non-generic Mesh class.
    .replace(/export class Mesh(<.*>) extends MeshBase \{/, "export class Mesh extends MeshBase {")
    // Three's Mesh.material is any Material; the generated getter was a generic parameter.
    .replace("  get material(): TMaterial { return this.meshMaterial as TMaterial; }\n  set material(value: TMaterial) { this.meshMaterial = value; }",
      "  get material(): Material {\n    const value = this.meshMaterial;\n    if (Array.isArray(value)) return value[0]!;\n    return value;\n  }\n  set material(value: Material | Material[] | undefined) { if (value !== undefined) this.meshMaterial = value; }")
    .replaceAll("TGeometry", "BufferGeometry")
    .replaceAll("TMaterial", "Material | Material[]");
}

// A traversal can encounter InstancedMesh as well as a plain Mesh. Preserve
// the concrete constructors and use the common geometry accessor at the guard.
export function stageMeshTraversal(gen) {
  finishMeshBaseTraversal(join(gen,"../kit/src"));
  // MeshBase is generated locally after the public Three.js export check.
  for(const name of ["instances","auto-batch"]) {
    const file=join(gen,"../"+name+".ts");
    if(!existsSync(file))continue;
    const code=readFileSync(file,"utf8").replace("Mesh as MeshBase,","MeshBase,");
    writeFileSync(file,name==="auto-batch"?code
      .replaceAll("mesh.material","mesh.meshMaterial")
      .replaceAll("mesh.geometry","mesh.meshGeometry")
      .replaceAll("merged.geometry","merged.meshGeometry"):code
      .replace("Array.isArray(object.material)", "Array.isArray(object.meshMaterial)")
      .replace("const material = mesh.material;", "const material = mesh.meshMaterial;")
      .replaceAll("renderable.geometry", "renderable.meshGeometry"));
  }
  for (const [name, guard] of [
    ["course", "if (!(object instanceof Mesh)) return;\n    const geometry = object.geometry as BufferGeometry;"],
    ["touch-controls", "if (child instanceof Mesh) child.geometry.dispose();"],
    ["../level/Course", "if (!(object instanceof Mesh) || !object.castShadow"],
  ]) {
    const path = join(gen, "../kit/src/render/", name + ".ts");
    if (!existsSync(path)) continue;
    const scene = readFileSync(path,"utf8");
    if (!scene.includes(guard)) continue;
    const shared = guard.replace("instanceof Mesh", "instanceof MeshBase").replace(".geometry", ".meshGeometry");
    const result = scene.replace(guard, shared).replaceAll("object instanceof Mesh)", "object instanceof MeshBase)");
    writeFileSync(path, 'import { MeshBase } from "three";\n' + result);
  }
}

// Optional feature probes on Three classes need their actual native getters.
// Only read a field on classes exposing that accessor. The public catalog
// check still rejects construction with unbound material parameters.
function stageMaterialProbes(gen) {
  const file=join(gen,"../kit/src/render/decals.ts");
  if(!existsSync(file)) return;
  const scene=readFileSync(file,"utf8");
  if(!scene.includes("isBatchedMesh?") && !scene.includes("isShaderMaterial?"))return;
  const bindings=readFileSync(join(gen,"bindings.ts"),"utf8");
  const materials=[...bindings.matchAll(/^export class (\w*Material) extends \w+ \{([\s\S]*?)^\}/gm)];
  if(!materials.length)throw new Error("TN_PLAYER_MATERIAL_CLASSES");
  const imports=new Set();
  const named=(type)=>{imports.add(type);return "Scriptw"+type;};
  function field(receiver,name){
    let value="undefined";
    for (const [,type,body] of materials) if(body.includes("get "+name+"()"))
      value=receiver+" instanceof "+named(type)+" ? "+receiver+"."+name+" : "+value;
    return value;
  }
  const lowered=scene
    .replace(/(\w+) as Mesh & \{\s*isSkinnedMesh\?: boolean;\s*isInstancedMesh\?: boolean;\s*isBatchedMesh\?: boolean;\s*\}/g,
      (_,m)=>`{isSkinnedMesh:${m}.isSkinnedMesh,isInstancedMesh:${m}.isInstancedMesh,isBatchedMesh:${m} instanceof ${named("BatchedMesh")}}`)
    .replace(/(\w+) as typeof \1 & \{\s*isShaderMaterial\?: boolean;\s*displacementMap\?: Texture \| null;\s*positionNode\?: unknown;\s*vertexNode\?: unknown;\s*transmission\?: number;\s*\}/g,
      (_,m)=>`{isShaderMaterial:${m}.type==="ShaderMaterial"||${m}.type==="RawShaderMaterial",
        ${["displacementMap","positionNode","vertexNode","transmission"].map(name=>name+":"+field(m,name)).join(",")}}`);
  if(lowered!==scene)writeFileSync(file,'import {'+[...imports].map(t=>t+" as Scriptw"+t).join(",")+'} from "three";\n'+lowered);
}

// scriptw 1372cc9 only generates scalar constructor parameters. Keep its handle protocol
// and expose the record and material-array overloads on the generated consumer.
export function stageKitMeshes(gen) {
  stageMaterialProbes(gen);
  // Validate the public Three API first. Only generated bindings expose MeshBase.
  stageMeshTraversal(gen);
  const extras = join(gen,"../extras.ts");
  if (existsSync(extras)) writeFileSync(extras,readFileSync(extras,"utf8").replace("import {Mesh,MeshStandardMaterial","import {MeshBase as Mesh,MeshStandardMaterial").replace("object.material;","object.meshMaterial;"));
  const pose = join(gen, "../pose.ts");
  if (existsSync(pose)) {
    writeFileSync(pose, readFileSync(pose, "utf8")
      .replace(",Mesh,Object3D", ",MeshBase as Mesh,Object3D")
      .replaceAll("mesh.geometry", "mesh.meshGeometry")
      .replaceAll("child.geometry", "child.meshGeometry"));
  }
  const models = join(gen, "../kit/src/render/models.ts");
  if (existsSync(models)) {
    const scene = readFileSync(models, "utf8");
    const guard = "if ((child as Mesh).isMesh !== true) return;\n    const mesh = child as Mesh;";
    if (scene.includes(guard))
      writeFileSync(models, 'import { MeshBase } from "three";\n' + scene
        .replace(guard, "if (!(child instanceof MeshBase)) return; const mesh = child;")
        .replaceAll("mesh.material", "mesh.meshMaterial")
        .replaceAll("mesh.geometry", "mesh.meshGeometry"));
  }
  const assignments = join(gen, "../kit/src/render/materialAssignments.ts");
  if (existsSync(assignments)) {
    const scene = readFileSync(assignments, "utf8");
    if (scene.includes("function createMaterialAssignments(")) {
      // Structural views of Material would read a copied field. Preserve its
      // concrete native node getter behind the existing type guard.
      const guard=/\(material as \{ isMeshStandardNodeMaterial\?: boolean \}\)\.isMeshStandardNodeMaterial === true &&\s+\(material as \{ emissiveNode\?: unknown \}\)\.emissiveNode === null/;
      const concrete=guard.test(scene) ? 'import {MeshStandardNodeMaterial as ScriptwStandardNodeMaterial} from "three/webgpu";\n'+
        scene.replace(guard,"material instanceof ScriptwStandardNodeMaterial && material.emissiveNode === null") : scene;
      writeFileSync(assignments, concrete
        .replace("Material, Mesh, MeshStandardMaterial", "Material, MeshBase as Mesh, MeshStandardMaterial")
        .replaceAll('Mesh["material"]', 'Mesh["meshMaterial"]')
        .replaceAll(/\b(object|mesh)\.material\b/g, "$1.meshMaterial"));
    }
  }
  // Starlance traversals cast Object3D to Mesh; scriptw checks downcasts, so use MeshBase's shared slots.
  const cockpitLook = join(gen, "../kit/src/render/cockpitLook.ts");
  if (existsSync(cockpitLook)) {
    let scene = readFileSync(cockpitLook, "utf8");
    if (scene.includes("(object as Mesh).material")) {
      scene = scene
        .replace("  Mesh,\n  MeshLambertMaterial,", "  Mesh,\n  MeshBase,\n  MeshLambertMaterial,")
        .replace('const material = (object as Mesh).material as MeshStandardMaterial | undefined;\n      const f = material === undefined ? undefined : FINISH[material.name];',
          'if (!(object instanceof MeshBase)) return;\n      const raw = object.materialSlots()[0];\n      if (!(raw instanceof MeshStandardMaterial)) return;\n      const material = raw;\n      const f = FINISH[material.name];')
        .replace('const mesh = object as Mesh;\n    const geometry = mesh.geometry as BufferGeometry | undefined;\n    const f = FINISH[(mesh.material as MeshStandardMaterial | undefined)?.name ?? ""];\n    const uv1 = geometry?.getAttribute("uv1");\n    const color = geometry?.getAttribute("color");\n    if (geometry === undefined || f === undefined || !uv1 || !color || geometry.userData.worn)\n      return;',
          'if (!(object instanceof MeshBase)) return;\n    const mesh = object;\n    const geometry = mesh.meshGeometry as BufferGeometry | undefined;\n    const f = FINISH[mesh.materialSlots()[0]?.name ?? ""];\n    if (geometry === undefined || f === undefined || !geometry.hasAttribute("uv1") || !geometry.hasAttribute("color") || geometry.userData.worn)\n      return;\n    const uv1 = geometry.getAttribute("uv1");\n    const color = geometry.getAttribute("color");')
        .replace('const mesh = object as Mesh;\n    const m = mesh.material as MeshStandardMaterial | undefined;\n    const f = m === undefined ? undefined : FINISH[m.name];\n    if (m === undefined || f === undefined) return;',
          'if (!(object instanceof MeshBase)) return;\n    const mesh = object;\n    const raw = mesh.materialSlots()[0];\n    if (!(raw instanceof MeshStandardMaterial)) return;\n    const m: MeshStandardMaterial = raw;\n    const f = FINISH[m.name];\n    if (f === undefined) return;')
        .replace("    mesh.material = l;", "    mesh.meshMaterial = l;")
        .replace('const m = (object as Mesh).material as MeshStandardMaterial | undefined;\n    if (m?.name !== "Amber switch lights" || amber.includes(m)) return;',
          'if (!(object instanceof MeshBase)) return;\n    const raw = object.materialSlots()[0];\n    if (!(raw instanceof MeshStandardMaterial)) return;\n    const m: MeshStandardMaterial = raw;\n    if (m.name !== "Amber switch lights" || amber.includes(m)) return;');
      writeFileSync(cockpitLook, scene);
    }
  }
  const cockpit = join(gen, "../kit/src/render/cockpit.ts");
  if (existsSync(cockpit)) {
    const scene = readFileSync(cockpit, "utf8");
    if (scene.includes("(part(name) as Mesh).material")) writeFileSync(cockpit, scene
      .replace("  type Mesh,\n", "  type MeshBase,\n")
      .replace("const material = (part(name) as Mesh).material as MeshStandardMaterial;", "const material = (part(name) as MeshBase).meshMaterial as MeshStandardMaterial;"));
  }
  for (const [file, functionName, slots] of [
    ["kit/src/render/surface.ts", "untexturedSurfaces", "[object.material]"],
    ["kit-runtime.ts", "captureScene", "Array.isArray(object.material) ? object.material : [object.material]"],
  ]) {
    const target = join(gen, "..", file);
    if (!existsSync(target)) continue;
    const code = readFileSync(target, "utf8");
    if (code.includes(`function ${functionName}(`)) writeFileSync(target,
      'import { MeshBase } from "three";\n'+code
      .replace("object instanceof Mesh","object instanceof MeshBase")
      .replace(slots,"object.materialSlots()"));
  }
  const rig = join(gen, "../kit/src/entities/Player.ts");
  if (existsSync(rig)) {
    const code = readFileSync(rig,"utf8");
    if (code.includes("function skinnedMeshOf(")) writeFileSync(rig,code
      .replace("type Mesh,", "MeshBase as Mesh,")
      .replace("(object as Mesh).isMesh === true) found = object as Mesh;", "object instanceof Mesh) found = object;"));
  }
}
// Scriptw gives each Mesh<G, M> its own class, and a Mesh-typed slot or an
// instanceof Mesh narrowing holds the default one. Rigged, instanced and
// batched meshes derive from it, so a game's Mesh[] can hold a SkinnedMesh.
export function deriveMeshSubclasses(source) {
  const derived=source.split("extends Mesh<BufferGeometry, Material> {").length-1;
  if (derived!==3) throw new Error("TN_PLAYER_MESH_SUBCLASSES "+derived);
  return source.replaceAll("extends Mesh<BufferGeometry, Material> {","extends Mesh {");
}
export function finishCatalog(gen) {
  stageKitMeshes(gen);
  const path = join(gen, "bindings.ts");
  let source = readFileSync(path, "utf8");
  function section(start, stop, edit) {
    const i = source.indexOf(start);
    const j = source.indexOf(stop, i + start.length);
    if (i < 0 || j < 0) throw new Error(`Missing scriptw binding ${start}`);
    const before = source.slice(i, j);
    const after = edit(before);
    if (before === after) throw new Error(`Unexpected scriptw binding ${start}`);
    source = source.slice(0, i) + after + source.slice(j);
  }
  source=deriveMeshSubclasses(source);
  const nameTableMatch = source.match(/names\(([^)]+)\);/);
  const nameList = nameTableMatch ? JSON.parse(nameTableMatch[1]).split("\0") : [];
  const nameIdOf = (key) => nameList.indexOf(key);
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Guard Material texture slots against subclasses whose C++ registry does not bind them,
  // and back unported Three.js Material/Mesh*Material flags with safe JS defaults so constructors succeed cleanly.
  source = `${source}\nfunction __matSupportsMap(type: string, slot: string): boolean {
  if (slot === "map") return type === "SpriteMaterial" || type === "SpriteNodeMaterial" || type === "LineBasicMaterial" || type === "PointsMaterial" || type === "MeshBasicMaterial" || type === "MeshBasicNodeMaterial" || type === "MeshLambertMaterial" || type === "MeshPhongMaterial" || type === "MeshStandardMaterial" || type === "MeshStandardNodeMaterial" || type === "MeshPhysicalMaterial" || type === "MeshPhysicalNodeMaterial";
  if (slot === "normalMap") return type === "MeshLambertMaterial" || type === "MeshPhongMaterial" || type === "MeshStandardMaterial" || type === "MeshStandardNodeMaterial" || type === "MeshPhysicalMaterial" || type === "MeshPhysicalNodeMaterial";
  return type === "MeshStandardMaterial" || type === "MeshStandardNodeMaterial" || type === "MeshPhysicalMaterial" || type === "MeshPhysicalNodeMaterial";
}
function __matSupportsProp(type: string, prop: string): boolean {
  if (prop === "color") return type === "SpriteMaterial" || type === "SpriteNodeMaterial" || type === "LineBasicMaterial" || type === "PointsMaterial" || type === "MeshBasicMaterial" || type === "MeshBasicNodeMaterial" || type === "MeshLambertMaterial" || type === "MeshPhongMaterial" || type === "MeshStandardMaterial" || type === "MeshStandardNodeMaterial" || type === "MeshPhysicalMaterial" || type === "MeshPhysicalNodeMaterial";
  if (prop === "emissive" || prop === "normalScale" || prop === "emissiveIntensity") return type === "MeshLambertMaterial" || type === "MeshPhongMaterial" || type === "MeshStandardMaterial" || type === "MeshStandardNodeMaterial" || type === "MeshPhysicalMaterial" || type === "MeshPhysicalNodeMaterial";
  if (prop === "aoMapIntensity") return type === "MeshBasicMaterial" || type === "MeshBasicNodeMaterial" || type === "MeshStandardMaterial" || type === "MeshStandardNodeMaterial" || type === "MeshPhysicalMaterial" || type === "MeshPhysicalNodeMaterial";
  return type === "MeshStandardMaterial" || type === "MeshStandardNodeMaterial" || type === "MeshPhysicalMaterial" || type === "MeshPhysicalNodeMaterial";
}\n`;
  const patchClassSection = (clsName, transform) => {
    const startMatch = new RegExp(`export class ${clsName}(?:<[^>]*>)? extends [^{]+ \\{`).exec(source);
    if (!startMatch) return;
    const start = startMatch.index;
    const stop = source.indexOf("\n}\n", start);
    if (stop < 0) return;
    const block = source.slice(start, stop + 3);
    const updated = transform(block);
    if (updated !== block) source = source.slice(0, start) + updated + source.slice(stop + 3);
  };
  patchClassSection("Material", (block) => {
    let out = block;
    for (const slot of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap"]) {
      const slotId = nameIdOf(slot);
      if (slotId < 0) continue;
      out = out
        .replace(
          new RegExp(`get ${slot}\\(\\): Texture \\| null \\{[\\s\\S]*?\\n {2}\\}`),
          `get ${slot}(): Texture | null {\n    if (this._${slot} === null && __matSupportsMap(this.type, "${slot}")) { get(this.handle, ${slotId}); this._${slot} = adoptTexture(resultObject()); }\n    return this._${slot} ?? null;\n  }`,
        )
        .replace(
          new RegExp(`set ${slot}\\(value: Texture \\| null\\) \\{[^\\n]*\\}`),
          `set ${slot}(value: Texture | null) { if (__matSupportsMap(this.type, "${slot}")) { if (value === null) pushNull(); else pushObject(value); set(this.handle, ${slotId}); } this._${slot} = value ?? null; }`,
        );
    }
    const envSlotId = nameIdOf("envMap");
    if (envSlotId >= 0) {
      out = out
        .replace(
          /get envMap\(\): Texture \| null \{[\s\S]*?\n {2}\}/,
          `get envMap(): Texture | null {\n    if (this._envMap === null && __matSupportsProp(this.type, "envMap")) { get(this.handle, ${envSlotId}); this._envMap = adoptTexture(resultObject()); }\n    return this._envMap ?? null;\n  }`,
        )
        .replace(
          /set envMap\(value: Texture \| null\) \{[^\n]*\}/,
          `set envMap(value: Texture | null) { if (__matSupportsProp(this.type, "envMap")) { if (value === null) pushNull(); else pushObject(value); set(this.handle, ${envSlotId}); } this._envMap = value ?? null; }`,
        );
    }
    for (const [vecProp, vecType, memberLen, fallbackExpr] of [
      ["color", "Color", 3, "new Color(1, 1, 1)"],
      ["emissive", "Color", 3, "new Color(0, 0, 0)"],
      ["normalScale", "Vector2", 2, "new Vector2(1, 1)"],
    ]) {
      out = out.replace(
        new RegExp(`get ${escapeRe(vecProp)}\\(\\): ${vecType} \\{\\n {4}const known = this\\._${escapeRe(vecProp)};\\n {4}return known !== null \\? known : \\(this\\._${escapeRe(vecProp)} = ${vecType}\\.over\\(memberNumbers\\(this\\.handle, (\\d+), ${memberLen}\\)\\)\\);\\n {2}\\}`),
        (_m, id) =>
          `get ${vecProp}(): ${vecType} {\n    const known = this._${vecProp};\n    return known !== null ? known : (this._${vecProp} = __matSupportsProp(this.type, "${vecProp}") ? ${vecType}.over(memberNumbers(this.handle, ${id}, ${memberLen})) : ${fallbackExpr});\n  }`,
      );
    }
    for (const [numProp, defNum] of [
      ["metalness", "0"],
      ["roughness", "1"],
      ["envMapIntensity", "1"],
      ["emissiveIntensity", "1"],
      ["aoMapIntensity", "1"],
    ]) {
      out = out.replace(
        new RegExp(` {2}get ${escapeRe(numProp)}\\(\\): number \\{ return getNumber\\(this\\.handle, (\\d+)\\); \\}\\n {2}set ${escapeRe(numProp)}\\(value: number\\) \\{ setNumber\\(this\\.handle, (\\d+), value\\); \\}`),
        (_m, getId, setId) =>
          `  private _${numProp} = ${defNum};\n  get ${numProp}(): number { return __matSupportsProp(this.type, "${numProp}") ? getNumber(this.handle, ${getId}) : this._${numProp}; }\n  set ${numProp}(value: number) { if (__matSupportsProp(this.type, "${numProp}")) setNumber(this.handle, ${setId}, value); this._${numProp} = value; }`,
      );
    }
    return out;
  });
  const jsBackedFields = {
    Material: [
      ["blendAlpha", "number", "0"],
      ["depthFunc", "number", "3"],
      ["stencilWriteMask", "number", "0xff"],
      ["stencilFunc", "number", "519"],
      ["stencilRef", "number", "0"],
      ["stencilFuncMask", "number", "0xff"],
      ["stencilFail", "number", "7680"],
      ["stencilZFail", "number", "7680"],
      ["stencilZPass", "number", "7680"],
      ["stencilWrite", "boolean", "false"],
      ["clipIntersection", "boolean", "false"],
      ["clipShadows", "boolean", "false"],
      ["precision", '("highp" | "mediump" | "lowp") | null', "null"],
      ["dithering", "boolean", "false"],
      ["allowOverride", "boolean", "true"],
    ],
    MeshBasicMaterial: [
      ["combine", "number", "0"],
      ["lightMapIntensity", "number", "1"],
      ["reflectivity", "number", "1"],
      ["refractionRatio", "number", "0.98"],
      ["wireframe", "boolean", "false"],
      ["wireframeLinecap", '"round" | "bevel" | "miter"', '"round"'],
      ["wireframeLinejoin", '"round" | "bevel" | "miter"', '"round"'],
      ["wireframeLinewidth", "number", "1"],
    ],
    MeshStandardMaterial: [
      ["displacementBias", "number", "0"],
      ["displacementScale", "number", "1"],
      ["lightMapIntensity", "number", "1"],
      ["normalMapType", "number", "0"],
      ["wireframe", "boolean", "false"],
      ["wireframeLinecap", '"round" | "bevel" | "miter"', '"round"'],
      ["wireframeLinejoin", '"round" | "bevel" | "miter"', '"round"'],
      ["wireframeLinewidth", "number", "1"],
    ],
  };
  for (const [clsName, specs] of Object.entries(jsBackedFields)) {
    patchClassSection(clsName, (block) => {
      let out = block;
      for (const [field, tsType, defVal] of specs) {
        const re = new RegExp(`  get ${escapeRe(field)}\\(\\): [^\\n]+\\n  set ${escapeRe(field)}\\([^\\n]+`);
        if (re.test(out)) {
          out = out.replace(
            re,
            `  private _${field}: ${tsType} = ${defVal};\n  get ${field}(): ${tsType} { return this._${field}; }\n  set ${field}(value: ${tsType}) { this._${field} = value; }`,
          );
        }
      }
      return out;
    });
  }
  for (const [clsName, field, tsType, initExpr] of [
    ["Object3D", "modelViewMatrix", "Matrix4", "new Matrix4()"],
    ["Material", "blendColor", "Color", "new Color(0, 0, 0)"],
    ["MeshBasicMaterial", "envMapRotation", "Euler", "new Euler()"],
    ["MeshStandardMaterial", "envMapRotation", "Euler", "new Euler()"],
  ]) {
    patchClassSection(clsName, (block) =>
      block.replace(
        new RegExp(
          `get ${escapeRe(field)}\\(\\): ${tsType} \\{\\n {4}const known = this\\._${escapeRe(field)};\\n {4}return known !== null \\? known : \\(this\\._${escapeRe(field)} = ${tsType}\\.over\\((?:memberNumbers|arrayNumbers)\\([^)]+\\)\\)\\);\\n {2}\\}`,
        ),
        `get ${field}(): ${tsType} {\n    const known = this._${field};\n    return known !== null ? known : (this._${field} = ${initExpr});\n  }`,
      ),
    );
  }

  // Redirect or guard the 7 Three.js classes whose constructors are not natively bound as standalone C++ types.
  const object3dId = nameIdOf("Object3D");
  const meshBasicMatId = nameIdOf("MeshBasicMaterial");
  const materialId = nameIdOf("Material");
  if (materialId >= 0) {
    patchClassSection("Material", (block) =>
      block.replace(
        `construct(${materialId}, 0)`,
        meshBasicMatId >= 0
          ? `construct(${meshBasicMatId}, 0)`
          : `(((): Handle => { throw new Error("TN_NATIVE_UNSUPPORTED Material"); })())`,
      ),
    );
  }
  const eventDispatcherId = nameIdOf("EventDispatcher");
  if (eventDispatcherId >= 0) {
    patchClassSection("EventDispatcher", (block) =>
      block.replace(
        `construct(${eventDispatcherId}, 0)`,
        object3dId >= 0
          ? `construct(${object3dId}, 0)`
          : `(((): Handle => { throw new Error("TN_NATIVE_UNSUPPORTED EventDispatcher"); })())`,
      ),
    );
  }
  const audioListenerId = nameIdOf("AudioListener");
  if (audioListenerId >= 0) {
    patchClassSection("AudioListener", (block) =>
      block.replace(
        `construct(${audioListenerId}, 0)`,
        object3dId >= 0
          ? `construct(${object3dId}, 0)`
          : `(((): Handle => { throw new Error("TN_NATIVE_UNSUPPORTED AudioListener"); })())`,
      ),
    );
  }
  for (const audioFn of ["makeAudio", "makePositionalAudio"]) {
    if (source.includes(`function ${audioFn}(`)) {
      section(`function ${audioFn}(`, "\n}\n", (block) =>
        block.replace(
          /pushObject\(listener\);\s*return construct\(\d+, \d+\);/,
          object3dId >= 0
            ? `void listener;\n  return construct(${object3dId}, 0);`
            : `void listener;\n  throw new Error("TN_NATIVE_UNSUPPORTED ${audioFn}");`,
        ),
      );
    }
  }
  const nodeId = nameIdOf("Node");
  if (nodeId >= 0) {
    patchClassSection("Node", (block) =>
      block.replace(
        `construct(${nodeId}, 0)`,
        `(((): Handle => { throw new Error("TN_NATIVE_UNSUPPORTED Node"); })())`,
      ),
    );
  }
  // The engine only hands out a Source, it never makes one. @types/three 0.188 made the constructor's
  // `data` optional, so the generator offers `new Source()`: keep the handle required, as in 0.187.
  const sourceId = nameIdOf("Source");
  if (sourceId >= 0) {
    patchClassSection("Source", (block) =>
      block
        .replace("constructor(made?: Handle)", "constructor(made: Handle)")
        .replace(`super(made ?? construct(${sourceId}, 0))`, "super(made)"),
    );
  }
  if (source.includes("function makeAnimationAction(")) {
    section("function makeAnimationAction(", "\n}\n", (block) =>
      block.replace(
        /pushObject\(mixer\);[\s\S]*?return construct\(\d+, \d+\);/,
        `void mixer;\n  void clip;\n  void localRoot;\n  void blendMode;\n  throw new Error("TN_NATIVE_UNSUPPORTED AnimationAction: use AnimationMixer.clipAction");`,
      ),
    );
  }
  if (source.includes("export class CanvasRenderingContext2D extends EngineObject {")) {
    section("export class CanvasRenderingContext2D extends EngineObject {", "\n}\n", (block) =>
      block.replace(
        /super\(made \?\? construct\(\d+, 0\)\);/,
        `super(made ?? (((): Handle => { throw new TypeError("Illegal constructor"); })()));`,
      ),
    );
  }

  // GLBs arrive as native handles without an existing TS wrapper. A base
  // Material would hide the actual colour and texture and fail checked casts.
  const typeId=source.match(/export class Material extends [\s\S]*?get type\(\): string \{ get\(this.handle, (\d+)\);/)?.[1];
  if(!typeId)throw new Error("TN_PLAYER_MATERIAL_TYPE");
  const ctorHandleCall = (clsName) => {
    const clsRe = new RegExp(`export class ${escapeRe(clsName)}(?:<[^>]*>)? extends [^{]+\\{([\\s\\S]*?)\\n\\}`);
    const body = clsRe.exec(source)?.[1];
    if (!body) return null;
    const ctors = [...body.matchAll(/^ {2}constructor\(([^)]*)\)\s*\{/gm)];
    const impl = ctors.at(-1);
    if (!impl) return null;
    const params = impl[1].split(",").map((s) => s.trim()).filter(Boolean);
    return `new ${clsName}(${[...Array(Math.max(0, params.length - 1)).fill("undefined"), "handle"].join(", ")})`;
  };
  const materialClasses = [
    "MeshStandardMaterial", "MeshPhysicalMaterial", "MeshBasicMaterial",
    "MeshStandardNodeMaterial", "MeshPhysicalNodeMaterial", "MeshBasicNodeMaterial",
    "MeshLambertMaterial", "MeshPhongMaterial", "SpriteMaterial", "SpriteNodeMaterial",
    "LineBasicMaterial", "PointsMaterial", "NodeMaterial",
  ];
  const materialBranches = materialClasses
    .map((cls) => [cls, ctorHandleCall(cls)])
    .filter(([, call]) => call !== null)
    .map(([cls, call]) => `      if(type===${JSON.stringify(cls)})return ${call};`)
    .join("\n");
  section("function adoptMaterial(", "\n}", block=>block.replace(
    "if (known === undefined) return new Material(handleOf(id));",
    `if (known === undefined) {
      const handle=handleOf(id);
      get(handle,${typeId});
      const type=resultText();
${materialBranches}
      return new Material(handle);
    }`));

  const objClasses = [
    "BundleGroup", "ClippingGroup", "IESSpotLight", "LightProbe", "ProjectorLight", "RectAreaLight",
    "Bone", "Group", "Mesh", "SkinnedMesh", "InstancedMesh", "BatchedMesh", "LOD",
    "Line", "LineLoop", "LineSegments", "Points", "Sprite", "Scene",
    "PerspectiveCamera", "OrthographicCamera", "Camera",
    "AmbientLight", "DirectionalLight", "PointLight", "SpotLight", "HemisphereLight",
  ];
  const objBranchesAdopt = objClasses
    .map((cls) => [cls, ctorHandleCall(cls)])
    .filter(([, call]) => call !== null)
    .map(([cls, call]) => `    if (type === ${JSON.stringify(cls)}) return ${call};`)
    .join("\n");
  const objTypeId = source.match(/export class Object3D extends [\s\S]*?get type\(\): string \{ get\(this\.handle, (\d+)\);/)?.[1];
  if (objTypeId && source.includes("function adoptObject3D(")) {
    section("function adoptObject3D(", "\n}", (block) =>
      block.replace(
        "if (known === undefined) return new Object3D(handleOf(id));",
        `if (known === undefined) {\n    const handle = handleOf(id);\n    get(handle, ${objTypeId});\n    const type = resultText();\n${objBranchesAdopt}\n    return new Object3D(handle);\n  }`,
      ),
    );
  }
  const objBranchesChild = objClasses
    .map((cls) => [cls, ctorHandleCall(cls)])
    .filter(([, call]) => call !== null)
    .map(([cls, call]) => `      else if (type === ${JSON.stringify(cls)}) child = ${call};`)
    .join("\n");
  if (source.includes("readModelChildren(): void {")) {
    section("  readModelChildren(): void {", "\n  }", (block) =>
      block.replace(
        /let child: Object3D;[\s\S]*?else child = new Object3D\(handle\);/,
        `let child: Object3D;\n      if (false) child = new Object3D(handle);\n${objBranchesChild}\n      else child = new Object3D(handle);`,
      ),
    );
  }
  // The pinned generator only lends required point arrays. Preserve omitted vs empty
  // profiles so the engine can select its own defaults (notably LatheGeometry).
  for (const name of ["Path", "Shape", "SplineCurve", "LatheGeometry", "CatmullRomCurve3"]) {
    section(`function make${name}(`, "\n}\n\n", (block) =>
      block
        .replaceAll("(points: Vector", "(points?: Vector")
        .replace("points.map(", "(points ?? []).map(")
        .replace("pushAllLent($points);", "if (points === undefined) pushUndefined(); else pushAllLent($points);"),
    );
  }
  for (const [name, fields, count] of [
    [
      "ExtrudeGeometry",
      [
        "curveSegments",
        "steps",
        "depth",
        "bevelEnabled",
        "bevelThickness",
        "bevelSize",
        "bevelOffset",
        "bevelSegments",
      ],
      1,
    ],
    [
      "RenderTarget",
      [
        "type",
        "minFilter",
        "magFilter",
        "format",
        "wrapS",
        "wrapT",
        "generateMipmaps",
        "depth",
        "count",
        "depthBuffer",
        "stencilBuffer",
      ],
      2,
    ],
  ]) {
    const flag = (key) =>
      ["bevelEnabled", "depthBuffer", "stencilBuffer", "generateMipmaps"].includes(key);
    const type =
      `{${fields.map((key) => `${key}?: ${flag(key) ? "boolean" : "number"}`).join("; ")}}`;
    const push =
      `let argc=${count};\n  ${fields
        .map(
          (key) =>
            `if(options?.${key} !== undefined) { pushText("${key}"); ${flag(key) ? "pushBool" : "pushNumber"}(options.${key}); argc+=2; }`,
        )
        .join("\n  ")}`;
    section(`function make${name}(`, "\n}\n\n", (block) =>
      block
        .replaceAll("options?: number[]", `options?: ${type}`)
        .replace("pushNumbers(options);", push)
        .replace(/return construct\((\d+), \d+\);/, "return construct($1, argc);"),
    );
  }
  // Reuse the generated typed-array dispatch when needsUpdate uploads edited pixels.
  section("function makeDataTexture(", "\n}\n", (block) =>
    block.replace(
      /^(function makeDataTexture\(data\?: ([^,]+),.*\n)( {2}if \(data === undefined\).*pushBytes.*;)/,
      "type TexturePixels = $2;\nfunction pushTexturePixels(data?: TexturePixels): void {\n$3\n}\n$1  pushTexturePixels(data);",
    ),
  );
  section("export class DataTexture extends Texture {", "\n}\n", (block) =>
    block.replace(/(super\(.*made \?\? makeDataTexture.*;)/, "$1\n    if (data != null) this.pixelImage().data = data;"),
  );
  // The engine allocates compressed storage from four numbers. Upload the actual
  // levels coarse first, matching three-native's browser facade.
  section("function makeCompressedTexture(", "\n}\n\n", (block) =>
    block.replace(/ {2}pushNumber\(type\);[\s\S]*?return construct\((\d+), 12\);/, "  return construct($1, 4);")
      .replace("constructor(levelCount?: number", 'constructor(mipmaps?: {width:number;height:number;data:Uint8Array}[]')
      .replace("makeCompressedTexture(levelCount,", "makeCompressedTexture(mipmaps?.length ?? 0,")
      .replace(/(super\(.*made \?\? makeCompressedTexture.*;)/, `$1
    if (!made) {
      this.mipmaps = mipmaps ?? [];
      ${["type","mapping","wrapS","wrapT","magFilter","minFilter","anisotropy","colorSpace"].map(k=>`if (${k} !== undefined) this.${k} = ${k};`).join("\n      ")}
      this.sendLevels();
      this.version = 0;
    }`),
  );
  // Bones are engine handles. The generator lends the matrix values until construction ends.
  section("function makeSkeleton(", "\n}\n\n", (block) =>
    block
      .replaceAll(/bones\??: number\[\]/g, "bones?: Bone[]")
      .replaceAll("boneInverses: Matrix4[]", "boneInverses?: Matrix4[]")
      .replace("boneInverses.map(", "(boneInverses ?? []).map(")
      .replace("pushNumbers(bones);", "pushBones(bones ?? []);"),
  );
  section("function makeAnimationClip(", "\n}\n\n", (block) =>
    block
      .replaceAll("tracks?: number[]", "tracks?: (NumberKeyframeTrack | QuaternionKeyframeTrack | VectorKeyframeTrack)[]")
      .replace("pushNumbers(tracks);", "if (tracks === undefined) pushUndefined(); else pushTracks(tracks);"),
  );
  section("function makeSprite(", "\n}\n\n", (block) =>
    block.replaceAll(": SpriteMaterial", ": SpriteMaterial | SpriteNodeMaterial"),
  );
  section("function makeMesh(", "\n}\n\n", (block) =>
    stageMesh(block
      .replace("material?: Material", "material?: Material | Material[]")
      .replace(
        "TMaterial extends Material = Material",
        "TMaterial extends Material | Material[] = Material | Material[]",
      )
      .replace("private _material: Material | null", "private _material: TMaterial | null")
      .replace(
        "function makeMesh(",
        "function pushMeshMaterial(value:Material | Material[] | undefined):void { if (Array.isArray(value)) pushMaterials(value); else pushObject(value); }\nfunction makeMesh(",
      )
      .replace(
        "this._material = adoptMaterial(resultObject());",
        "this._material = adoptMaterial(resultObject()) as TMaterial;",
      )
      .replace(
        "constructor(geometry?: TGeometry, material?: TMaterial, made?: Handle)",
        "constructor(geometry?: BufferGeometry, material?: Material | Material[], made?: Handle)",
      )
      .replace(
        "if (material !== undefined) this._material = material;",
        "if (material !== undefined) this._material = material as TMaterial;",
      )
      .replace("pushObject(material);", "pushMeshMaterial(material);")
      .replace(
        "set material(value: TMaterial) { pushObject(value);",
        "set material(value: TMaterial) { pushMeshMaterial(value);",
      )),
  );
  source = source.replace(
    "export class MeshStandardMaterial extends Material {",
    "$&\n  get isMeshPhysicalMaterial(): boolean { return this instanceof MeshPhysicalMaterial; }",
  );
  const tagged = source;
  source = source.replace(
    /get isInstancedBufferAttribute\(\): boolean \{ get\(this.handle, \d+\); return resultBool\(\); \}/,
    "get isInstancedBufferAttribute(): boolean { return this instanceof InstancedBufferAttribute; }",
  );
  if (source === tagged) throw new Error("TN_SCRIPTW_INSTANCED_TAG");
  // Three exposes these type tags on each instance, like isMesh.
  source = source.replace(
    /get (isMeshBasicMaterial|isMeshStandardMaterial|isMaterial)\(\): boolean \{ get\(this.handle, \d+\); return resultBool\(\); \}/g,
    "get $1(): true { return true; }",
  );
  source = source.replaceAll(
    "get normalScale(): Vector2 {",
    "set normalScale(value: Vector2) { this.normalScale.copy(value); }\n  get normalScale(): Vector2 {",
  );
  // Tag index attributes as unsigned ints and keep typed-array identity across ctor/getIndex reads.
  section("export class BufferGeometry extends EventDispatcher {", "\n}\n", (block) => {
    const indexGet = /( {2}getIndex\(\): BufferAttribute \| null \{\n {4}invoke\(this\.handle, \d+, 0\);\n {4})return adoptBufferAttribute\(resultObject\(\)\);/;
    if (!indexGet.test(block)) throw new Error("TN_SCRIPTW_BUFFER_GEOMETRY_GET_INDEX");
    return block.replace(
      indexGet,
      "$1const index = adoptBufferAttribute(resultObject());\n    if (index !== null) index._uint32 = true;\n    return index;",
    );
  });
  section("export class BufferAttribute extends EventDispatcher {", "\n}\n", (block) => {
    const ctor = /super\(made \?\? makeBufferAttribute\(array!, itemSize!, normalized\)\);/;
    if (!ctor.test(block)) throw new Error("TN_SCRIPTW_BUFFER_ATTRIBUTE_CTOR");
    return block.replace(
      ctor,
      `$&\n    if (!made) {\n      if (array instanceof Uint32Array) { this._uint32 = true; this._array = array; } else if (array instanceof Float32Array) { this._array = array; } else if (array instanceof Uint16Array || array instanceof Int32Array || array instanceof Uint8Array) { this._uint32 = true; } else if (array instanceof Int8Array || array instanceof Uint8ClampedArray || array instanceof Int16Array) { this._nonFloat32 = true; }\n      if (this._array !== undefined) this._arrayWrites = this.__arrayWrites;\n    }`,
    );
  });
  section("export class Float32BufferAttribute extends BufferAttribute {", "\n}\n", (block) => {
    const ctor = /super\(undefined, undefined, undefined, made \?\? makeFloat32BufferAttribute\([^\n]+?\)\);/;
    if (!ctor.test(block)) throw new Error("TN_SCRIPTW_FLOAT32_ATTRIBUTE_CTOR");
    return block.replace(ctor, `$&\n    if (!made && array instanceof Float32Array) { this._array = array; this._arrayWrites = this.__arrayWrites; }`);
  });
  section("export class InstancedBufferAttribute extends BufferAttribute {", "\n}\n", (block) => {
    const ctor = /super\(undefined, undefined, undefined, made \?\? makeInstancedBufferAttribute\(array!, itemSize!, normalized, meshPerAttribute\)\);/;
    if (!ctor.test(block)) throw new Error("TN_SCRIPTW_INSTANCED_ATTRIBUTE_CTOR");
    return block.replace(
      ctor,
      `$&\n    if (!made) {\n      if (array instanceof Uint32Array) { this._uint32 = true; this._array = array; } else if (array instanceof Float32Array) { this._array = array; } else if (array instanceof Uint16Array || array instanceof Int32Array || array instanceof Uint8Array) { this._uint32 = true; } else if (array instanceof Int8Array || array instanceof Uint8ClampedArray || array instanceof Int16Array) { this._nonFloat32 = true; }\n      if (this._array !== undefined) this._arrayWrites = this.__arrayWrites;\n    }`,
    );
  });
  // three's Frustum exposes its six mutable planes as an array; native aliases keep mutations live.
  if (!source.includes("  get planes(): Plane[] {")) {
    const namesMatch = source.match(/names\("((?:[^"\\]|\\.)*)"\)/);
    if (!namesMatch) throw new Error("TN_SCRIPTW_FRUSTUM_PLANES");
    const planesSlot = namesMatch[1].split("\\u0000").length;
    source = source.replace(/names\("((?:[^"\\]|\\.)*)"\)/, `names("$1\\u0000planes")`);
    section("export class Frustum extends EngineObject {", "\n}\n", (block) =>
      block.replace(
        "  clone(): this {",
        `  get planes(): Plane[] {
    get(this.handle, ${planesSlot});
    const ids = resultObjects();
    const planes: Plane[] = [];
    for (const id of ids) planes.push(present(adoptPlane(id), "Frustum.planes"));
    return planes;
  }
  clone(): this {`,
      ),
    );
  }
  // The native binding stores geometry groups as JSON text; web code reads an array.
  if (/ {2}get groups\(\): string \{/.test(source)) {
    section("export class BufferGeometry extends EventDispatcher {", "\n}\n", (block) =>
      block.replace(
        / {2}get groups\(\): string \{ get\(this\.handle, (\d+)\); return resultText\(\); \}\n {2}set groups\(value: string\) \{ pushText\(value\); set\(this\.handle, \d+\); \}/,
        (_match, slot) => `  get groups(): { start: number; count: number; materialIndex: number }[] {
    get(this.handle, ${slot});
    const text = resultText();
    const groups: { start: number; count: number; materialIndex: number }[] = [];
    let start = 0, count = 0, materialIndex = 0, at = 0;
    while (at < text.length) {
      const ch = text.charAt(at);
      if (ch === "{") { start = 0; count = 0; materialIndex = 0; at += 1; }
      else if (ch === "}") { groups.push({ start, count, materialIndex }); at += 1; }
      else if (ch === '"') {
        const keyEnd = text.indexOf('"', at + 1);
        const key = text.slice(at + 1, keyEnd);
        const colon = text.indexOf(":", keyEnd + 1);
        let end = colon + 1;
        while (end < text.length) {
          const digit = text.charAt(end);
          if (digit >= "0" && digit <= "9" || digit === "-" || digit === ".") end += 1;
          else break;
        }
        const value = Number(text.slice(colon + 1, end));
        if (key === "start") start = value;
        else if (key === "count") count = value;
        else if (key === "materialIndex") materialIndex = value;
        at = end;
      } else at += 1;
    }
    return groups;
  }
  set groups(value: readonly { readonly start: number; readonly count: number; readonly materialIndex?: number }[]) {
    let text = "[";
    for (let i = 0; i < value.length; i += 1) {
      if (i > 0) text += ",";
      const group = value[i]!;
      text += '{"count":' + group.count + ',"materialIndex":' + (group.materialIndex ?? 0) + ',"start":' + group.start + "}";
    }
    text += "]";
    pushText(text);
    set(this.handle, ${slot});
  }`,
      ),
    );
  }
  const importEnd = source.indexOf("\nnames(");
  const importHead = importEnd >= 0 ? source.slice(0, importEnd) : source.slice(0, 1500);
  const supportImportMatch = /from ["']\.\/support\.js["'];/.test(importHead)
    ? importHead.match(/import \{[^}]*\} from ["']\.\/support\.js["'];/)?.[0] ?? ""
    : "";
  const neededSupport = ["pushAttributes", "pushBones", "pushMaterials", "pushTracks"].filter(
    (name) => !new RegExp(`\\b${name}\\b`).test(supportImportMatch),
  );
  const supportPrefix = neededSupport.length > 0 ? `import { ${neededSupport.join(", ")} } from "./support.js";\n` : "";
  writeFileSync(path, `${supportPrefix}${source}`);
  // three's Vector3 methods accept any Vector3Like structurally; the generated JS bodies
  // already read x/y/z, so widen the parameter contract to match the web build.
  for (const supportPath of [join(gen, "support.ts"), join(gen, "..", "support.ts")]) {
    if (!existsSync(supportPath)) continue;
    let support = readFileSync(supportPath, "utf8").replace(/\bMesh\s*<[^<>]*>/g, "Mesh");
    if (!support.includes("type Vector3Like ="))
      support = "type Vector3Like = Vector3 | { readonly x: number; readonly y: number; readonly z: number };\n" + support;
    const start = support.indexOf("export class Vector3 extends SmallValue {");
    const end = support.indexOf("export class Vector4", start);
    if (start >= 0 && end > start) {
      const block = support.slice(start, end);
      const patched = block.replace(/\b(v|a|b|v1|v2|axis|normal|min|max|point): Vector3\b/g, "$1: Vector3Like")
        .replace("projectOnVector(v: Vector3Like)", "projectOnVector(v: Vector3)")
        .replace("angleTo(v: Vector3Like)", "angleTo(v: Vector3)");
      support = support.slice(0, start) + patched + support.slice(end);
    }
    support = support.replace("setFromAxisAngle(axis: Vector3, angle: number)", "setFromAxisAngle(axis: Vector3Like, angle: number)");
    writeFileSync(supportPath, support);
  }
}
