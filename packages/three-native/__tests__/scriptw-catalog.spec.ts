import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import { makeTempDirSync } from "../../../test-support/temp-dir.js";
import { loadCatalog } from "../src/catalog.js";

const spike = "packages/runtime-native/spikes/scriptc";
const fork = process.env.SCRIPTW_SRC ?? join(homedir(), ".cache/scriptw-spike/src");
const generator = join(fork, "scripts/bindings/generate.mjs");

it("publishes write-only upload flags and a typed attribute map", () => {
  const { entries } = loadCatalog(process.cwd());
  for (const name of ["BufferAttribute", "Texture"]) {
    const entry = entries.find((e) => e.name === name);
    expect(
      entry?.kind === "class" && entry.fields.find((f) => f.name === "needsUpdate"),
    ).toMatchObject({ type: "boolean", mutable: true, writeOnly: true });
  }
  const geometry = entries.find((e) => e.name === "BufferGeometry");
  expect(
    geometry?.kind === "class" && geometry.fields.find((f) => f.name === "attributes")?.type,
  ).toContain("BufferAttribute");
});

it.skipIf(!existsSync(generator))(
  "generates the kit bindings with the pinned scriptw generator",
  async () => {
    const { generateModule } = await import(/* @vite-ignore */ generator);
    const config = JSON.parse(readFileSync(join(spike, "bindings.json"), "utf8"));
    const parts = readFileSync(join(spike, "parts.ts"), "utf8");
    const catalog = loadCatalog(process.cwd());
    const { declareConstructors } = await import(
      /* @vite-ignore */ join(fork, "scripts/bindings/declarations.mjs")
    );
    const { filled, aliases } = declareConstructors({
      ts,
      entries: catalog.entries,
      root: "packages/three-native/node_modules/@types/three",
    });
    expect(filled).toHaveLength(66);
    expect(
      catalog.entries.filter(
        (e) => e.kind === "class" && e.status.kind !== "unsupported" && e.constructor.length,
      ),
    ).toHaveLength(112);
    const events = catalog.entries.flatMap((e) =>
      e.kind === "class"
        ? e.methods.filter((m) =>
            /^(addEventListener|removeEventListener|hasEventListener|dispatchEvent)$/.test(m.name),
          )
        : [],
    );
    expect(events).toHaveLength(32);
    const { module: source, notBound } = generateModule({
      ts,
      config: { ...config, types: aliases },
      catalog,
      parts,
      supportNames: ["Vector4", "Matrix3", "MathUtils", "GeometryAttributes"],
    });
    expect(source).toContain(
      "function makeCanvasTexture(canvas: HTMLCanvasElement | OffscreenCanvas",
    );
    expect(source).toContain("function makeAnimationClip(name?: string, duration?: number");
    for (const name of ["Texture", "BufferAttribute"]) {
      const body = source.split(`class ${name} extends EventDispatcher {`)[1]?.split("\n}")[0];
      expect(body).toContain("set needsUpdate(value: boolean)");
      expect(body).not.toContain("get needsUpdate(");
    }
    // scriptw 1372cc9 cannot marshal object arrays (including AnimationClip.tracks) or unknown images.
    const incomplete = notBound.filter(({ name }: { name: string }) =>
      name.endsWith(".constructor"),
    );
    // Reject a new gap even when a different signature starts working.
    const known = new Set([
      // The parameters object, a Partial<> of the material itself (classes added in #1037).
      "MeshLambertNodeMaterial",
      "MeshPhongNodeMaterial",
      "AnimationClip",
      "Texture",
      "CatmullRomCurve3",
      "CubeTexture",
      "ExtrudeGeometry",
      "LatheGeometry",
      "Path",
      "RenderTarget",
      "Shape",
      "ShapeGeometry",
      "Skeleton",
      "TubeGeometry",
      "Source",
      "PropertyBinding",
      "MRTNode",
      "CompressedTexture",
      "SplineCurve",
    ]);
    expect(
      incomplete.filter(({ name }: { name: string }) => !known.has(name.split(".")[0] ?? "")),
    ).toEqual([]);
    expect(
      notBound.filter(({ name }: { name: string }) =>
        /\.(?:addEventListener|removeEventListener|hasEventListener|dispatchEvent|attributes|needsUpdate)$/.test(
          name,
        ),
      ),
    ).toEqual([]);
  },
);

it.skipIf(!process.env.SCRIPTW_SRC || !process.env.TN_ENGINE_LIBS)(
  "compares the generated consumer with upstream Three.js",
  () => {
    const out = makeTempDirSync("tn-scriptw-catalog-");
    try {
      const fixture = join(out, "catalog.ts");
      const game = `
import { CompressedTexture, Bone, Skeleton, Matrix4, AnimationClip, AnimationMixer, MeshStandardMaterial, QuaternionKeyframeTrack, VectorKeyframeTrack, BoxGeometry, DataTexture, DataUtils, EventDispatcher, MeshBasicMaterial, Object3D, RenderTarget, Texture, Scene, FogExp2, Material, Color, Mesh, LineCurve, Path, Shape, ShapeGeometry, SplineCurve, CatmullRomCurve3, Vector3, TubeGeometry, ExtrudeGeometry, Float32BufferAttribute, Vector2, LatheGeometry, HalfFloatType, EquirectangularReflectionMapping, RepeatWrapping, LinearFilter, SRGBColorSpace } from "three";
const geometry = new BoxGeometry();
const position = geometry.attributes.position!;
const half = [1.75, -0.75].map(DataUtils.toHalfFloat);
const before = position.version;
position.needsUpdate = false;
position.needsUpdate = true;
const texture = new DataTexture(new Uint8Array([10,20,30,255]),1,1);
const scene = new Scene();
scene.background = new Color(1,0,0);
scene.background = texture;
const fog = new FogExp2(0x123456, 0.1);
scene.fog = fog;
scene.userData.solid = true;
scene.userData.speed = 7;
const material = new MeshBasicMaterial();
console.log(\`fields \${scene.background === texture} \${scene.fog === fog} \${texture.image.width} \${texture.image.height} \${scene.userData.solid === true} \${scene.userData.speed === 7} \${material.onBeforeCompile === Material.prototype.onBeforeCompile}\`);
scene.background = null;
scene.fog = null;
const shape = new Shape();
shape.moveTo(0,0);
shape.lineTo(1,0);
shape.lineTo(0,1);
shape.closePath();
const profile = [new Vector2(0,0), new Vector2(3,0), new Vector2(3,4)];
const path = new Path(profile);
const line = new LineCurve(new Vector2(0,0),new Vector2(0,4));
line.v2.x = 3;
const face = new ShapeGeometry(new Shape(profile),14);
const spline = new SplineCurve(profile);
const rail = new CatmullRomCurve3([new Vector3(0,0,0), new Vector3(0,1,0), new Vector3(0,2,0)]);
const tube = new TubeGeometry(rail,6,0.25,4,false);
console.log(\`profiles \${path.getLength()} \${path.currentPoint.y} \${face.attributes.position!.count} \${spline.getPoint(0.5).x} \${tube.attributes.position!.count} \${new Path().currentPoint.y} \${line.getLength()} \${new LatheGeometry().attributes.position!.count}\`);
path.currentPoint.x = 1;
path.lineTo(4,4);
console.log(\`extended \${path.getLength()} \${path.currentPoint.x}\`);
const zero = new Path([new Vector2(),new Vector2()]);
console.log(\`lengths \${new Path().getLength()} \${zero.getLength()}\`);
const prism = new ExtrudeGeometry(shape, {depth: 2, bevelEnabled: false});
const spin = new LatheGeometry([new Vector2(1,0),new Vector2(1,1)],8);
const target = new RenderTarget(4,4,{type:HalfFloatType,depthBuffer:false});
const imageBeforeResize = target.texture.image;
target.setSize(7,9);
console.log(\`resize \${target.texture.image.width} \${target.texture.image.height} \${target.texture.image===imageBeforeResize}\`);
const basic = new MeshBasicMaterial();
const single = new Mesh(geometry,basic);
console.log(\`mesh \${single.geometry===geometry} \${single.material===basic} \${basic.isMeshBasicMaterial} \${new MeshStandardMaterial().isMeshStandardMaterial}\`);
const many = new Mesh(geometry,[material, new MeshBasicMaterial()]);
const slots = many.material;
const attr = new Float32BufferAttribute([0,1,2,3],2);
console.log(\`geometry \${prism.getAttribute("position").count} \${spin.getAttribute("position").count} \${target.texture.type} \${Array.isArray(slots) ? slots.length : 0} \${attr.count} \${attr.array[3]} \${geometry.morphAttributes.position === undefined}\`);
const initial = texture.version;
texture.needsUpdate = true;
texture.needsUpdate = false;
const clip = new AnimationClip("walk",2);
const base = new Texture();
const configured = new Texture(null,EquirectangularReflectionMapping,RepeatWrapping,RepeatWrapping,LinearFilter,LinearFilter,undefined,undefined,4,SRGBColorSpace);
console.log(\`sampler \${configured.mapping} \${configured.wrapS} \${configured.wrapT} \${configured.magFilter} \${configured.minFilter} \${configured.anisotropy} \${configured.colorSpace} \${configured.version} \${configured.source.version}\`);
let count = 0;
function onEvent(): void { count++; }
function checkDispatcher(dispatcher:EventDispatcher):void {
 dispatcher.addEventListener("probe",onEvent);
 dispatcher.addEventListener("probe",onEvent);
 if(!dispatcher.hasEventListener("probe",onEvent))throw new Error("missing listener");
 dispatcher.dispatchEvent({type:"probe"});
 dispatcher.removeEventListener("probe",onEvent);
 if(dispatcher.hasEventListener("probe",onEvent))throw new Error("retained listener");
 dispatcher.dispatchEvent({type:"probe"});
}
const blocks = new Uint8Array(32);
const levels = [{width:4,height:4,data:blocks.subarray(16)},{width:2,height:2,data:new Uint8Array(16)}];
const compressed = new CompressedTexture(levels,4,4,36492,1009,300,1000,1000,1006,1008,2,"srgb");
compressed.needsUpdate = true;
levels[0]!.data = new Uint8Array(16);
compressed.needsUpdate = true;
console.log(\`bc7 \${compressed.image.width} \${compressed.image.height} \${compressed.format} \${compressed.flipY} \${compressed.generateMipmaps} \${compressed.wrapS} \${compressed.anisotropy} \${compressed.colorSpace} \${compressed.version} \${compressed.mipmaps===levels}\`);
const hip = new Bone();
const knee = new Bone();
hip.add(knee);
hip.position.x = 2;
knee.position.y = 3;
hip.updateMatrixWorld(true);
const rig = new Skeleton([hip,knee]);
hip.position.x = 5;
knee.position.y = 7;
rig.pose();
console.log(\`skeleton \${hip.position.x} \${knee.position.y}\`);
const posed = new Skeleton([hip,knee],[new Matrix4().makeTranslation(-4,0,0),new Matrix4().makeTranslation(-4,-6,0)]);
posed.pose();
new Skeleton().update();
console.log(\`inverses \${hip.position.x} \${knee.position.y}\`);
const root = new Object3D();
const motion = new AnimationClip("jump",-1,[
 new VectorKeyframeTrack(".position",[0,2],[0,0,0,0,4,0]),
 new QuaternionKeyframeTrack(".quaternion",[0,2],[0,0,0,1,1,0,0,0]),
]);
const mixer = new AnimationMixer(root);
mixer.clipAction(motion).play();
mixer.update(1);
console.log(\`motion \${motion.duration} \${root.position.y} \${Math.round(root.quaternion.x*1000)} \${motion.clone().blendMode} \${new AnimationClip("add",1,[],2501).blendMode}\`);
checkDispatcher(root);
checkDispatcher(new AnimationMixer(root));
checkDispatcher(position);
checkDispatcher(geometry);
checkDispatcher(new MeshBasicMaterial());
checkDispatcher(new RenderTarget(2,2));
checkDispatcher(base);
base.addEventListener("dispose",onEvent);
base.dispose();
base.removeEventListener("dispose",onEvent);
root.addEventListener("childadded",onEvent);
const original=new Object3D();
root.add(original);
original.removeFromParent();
console.log(\`detached \${original.parent===null} \${root.children.length}\`);
console.log(\`catalog \${half[0]} \${half[1]} \${position.count} \${geometry.attributes.normal!.count} \${geometry.attributes.uv!.count} \${position.version-before} \${texture.version-initial} \${clip.name} \${clip.duration} \${count} \${base.hasEventListener("dispose",onEvent)}\`);
`;
      writeFileSync(
        fixture,
        `${game}
levels[0]!.data = new Uint8Array(15);
let rejected = false;
try { compressed.needsUpdate = true; } catch { rejected = true; }
if (!rejected) throw new Error("missing BC7 block validation");
`,
      );
      const reference = execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          ts.transpile(game, { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext }),
        ],
        { cwd: "packages/core", encoding: "utf8" },
      ).trim();
      const result = execFileSync(
        process.execPath,
        [join(spike, "run.mjs"), "--fixture", fixture],
        { env: { ...process.env, SPIKE_OUT: out }, encoding: "utf8" },
      );
      expect(result.trim().split("\n")).toEqual(expect.arrayContaining(reference.split("\n")));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  120000,
);

it.skipIf(!process.env.SCRIPTW_SRC || !process.env.TN_ENGINE_LIBS)(
  "draws to Skia and uploads canvas pixels through the generated ABI",
  () => {
    const out = makeTempDirSync("tn-scriptw-canvas-");
    try {
      const fixture = join(out, "canvas.ts");
      writeFileSync(
        fixture,
        `
import { CanvasTexture, Texture, EquirectangularReflectionMapping, RepeatWrapping, LinearFilter, SRGBColorSpace } from "three";
const canvas = document.createElement("canvas");
canvas.width = 16;
canvas.height = 8;
const context = canvas.getContext("2d")!;
context.fillStyle = "#ff0000";
context.fillRect(0,0,16,8);
const texture = new CanvasTexture(canvas);
const image = new Texture(canvas,EquirectangularReflectionMapping,RepeatWrapping,RepeatWrapping,LinearFilter,LinearFilter,undefined,undefined,4,SRGBColorSpace);
if(image.image!==canvas || image.version!==0 || image.source.version!==0 || image.mapping!==EquirectangularReflectionMapping || image.wrapS!==RepeatWrapping || image.wrapT!==RepeatWrapping || image.minFilter!==LinearFilter || image.anisotropy!==4 || image.colorSpace!==SRGBColorSpace)throw new Error("texture initialization");
const first = texture.version;
const red = texture.uploadedPixels();
context.clearRect(0,0,16,8);
context.fillStyle = "#00ff00";
context.fillRect(0,0,8,8);
texture.needsUpdate = true;
const green = texture.uploadedPixels();
image.needsUpdate=false;
if(image.version!==0)throw new Error("false upload");
image.needsUpdate=true;
if(Number(image.version)!==1 || image.uploadedPixels()[1]!==255 || image.uploadedPixels()[63]!==0)throw new Error("canvas texture upload");
console.log(\`canvas \${first} \${texture.version} \${canvas.width} \${canvas.height} \${red[0]} \${green[0]} \${green[1]} \${green[63]}\`);
`,
      );
      const result = execFileSync(
        process.execPath,
        [join(spike, "run.mjs"), "--canvas", "--fixture", fixture],
        { env: { ...process.env, SPIKE_OUT: out }, encoding: "utf8" },
      );
      expect(result.trim().split("\n")).toContain("canvas 1 2 16 8 255 0 255 0");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  120000,
);
