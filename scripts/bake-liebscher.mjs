// pnpm tsx scripts/bake-liebscher.mjs <parent of pinned checkouts> <new directory> [repo]
// Only local, reviewed source modules run in Chromium. No donor dependency ships with games.
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, meshopt } from "@gltf-transform/functions";
import { chromium } from "@playwright/test";
import { MeshoptEncoder } from "meshoptimizer";
import { openModelPreview } from "./lib/model-preview.ts";
import { assertValidSelfContainedGlb } from "./seed-cf-asset-library.ts";

const [, , root, out, selection] = process.argv;
const revisions = new Map([
  ["WeedsJS", "57807cb2974ddbe8e5281c88e56713352e596be2"],
  ["animaJS", "4cb310b469c8c917e209c82b7dc1855bd3d57631"],
  ["AlltagJS", "9866b1f56572d27fef1ef18699b199734b22a22c"],
  ["KonstruktJS", "775647dcb532eee16b64e0167267565c5227a1fd"],
  ["Fachwerk3D", "b6f151151affeccdda1370ce0d9a53eb6bd270c6"],
]);
const three = path.resolve(
  createRequire(
    new URL("../packages/procedural-environment/package.json", import.meta.url),
  ).resolve("three"),
  "../..",
);
const notices = {};
for (const [repo, rev] of revisions) {
  const cwd = path.resolve(root, repo);
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  if (git("rev-parse", "HEAD") !== rev || git("status", "--porcelain"))
    throw Error(`Expected clean ${repo} at ${rev}`);
  notices[repo] = git("show", "HEAD:LICENSE");
  if (repo === "KonstruktJS")
    notices[repo] += `\n${git("show", "HEAD:docs/SPLIT-RAIL-LICENSE.txt")}`;
  if (repo === "Fachwerk3D") notices[repo] += `\n${git("show", "HEAD:LICENSES.md")}`;
}
await mkdir(out);
const browser = await chromium.launch();
const preview = await openModelPreview();
try {
  const page = await browser.newPage();
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://bake.local") return route.abort();
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>',
      });
    if (url.pathname === "/animal.js")
      return route.fulfill({
        contentType: "text/javascript",
        body: await readFile(new URL("./liebscher-animal.mjs", import.meta.url)),
      });
    if (/^\/animaJS\/assets\/animals-[a-zA-Z]+\.glb$/.test(url.pathname))
      return route.fulfill({ body: await readFile(path.join(root, url.pathname)) });
    const [, folder, ...parts] = url.pathname.split("/");
    if ((folder !== "three" && !revisions.has(folder)) || !url.pathname.endsWith(".js"))
      return route.abort();
    return route.fulfill({
      contentType: "text/javascript",
      body: await readFile(
        path.join(folder === "three" ? three : path.join(root, folder), ...parts),
      ),
    });
  });
  await page.goto("http://bake.local/");
  const models = await page.evaluate(async () => {
    const { plantTaxa } = await import("/WeedsJS/src/geometry.js");
    const { animalSpecies } = await import("/animaJS/src/animals.js");
    const packs = [
      "farmBirds",
      "farmWater",
      "farmSmall",
      "workingDogs",
      "pasture",
      "rabbitry",
      "barnCats",
      "paddock",
      "dairy",
      "smallholding",
    ];
    const { kinds } = await import("/AlltagJS/src/plan.js");
    const { catalog } = await import("/KonstruktJS/demo/catalog.js");
    return [
      ...Object.keys(plantTaxa)
        .filter((key) => plantTaxa[key].kingdom === "Animalia")
        .map((key) => ["WeedsJS", key, key]),
      ...Object.values(animalSpecies)
        .filter((x) => packs.includes(x.pack))
        .map((x) => ["animaJS", x.key, x.name]),
      ...kinds.map((kind) => ["AlltagJS", kind, kind]),
      ...catalog.map(({ kind, name }) => ["KonstruktJS", kind, name]),
      ...["eckhaus", "giebelhaus", "muehlbach", "schmal", "stadt", "staffel", "zwerchhaus"].map(
        (kind) => ["Fachwerk3D", kind, `half timbered house ${kind}`],
      ),
    ];
  });
  if (selection && !revisions.has(selection)) throw Error(selection);
  const seen = new Set();
  for (const [repo, kind, name] of models) {
    if (selection && repo !== selection) continue;
    // The engine sources live vegetation separately.
    if (repo === "KonstruktJS" && ["livingWillow", "hedge"].includes(kind)) continue;
    const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    const prefix = repo === "WeedsJS" ? "weeds" : repo.toLowerCase();
    const slug = `${prefix}-${kind.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase()}`;
    if (seen.has(slug)) throw Error(slug);
    seen.add(slug);
    console.log(slug);
    const source = `https://github.com/maxliebscher/${repo}/tree/${revisions.get(repo)}`;
    const data = await page.evaluate(
      async ({ repo, kind, source, notice }) => {
        const { GLTFExporter } = await import("three/addons/exporters/GLTFExporter.js");
        let model;
        if (repo === "animaJS") {
          const { animal } = await import("/animal.js");
          model = await animal(kind);
        } else if (repo === "WeedsJS") {
          const { createPlantGeometry } = await import("/WeedsJS/src/geometry.js");
          const { Mesh, MeshStandardMaterial, DoubleSide } = await import("three");
          const geometry = createPlantGeometry(kind, { lod: "near" });
          const { roughness, metalness } = geometry.userData.material;
          const material = new MeshStandardMaterial({
            vertexColors: true,
            side: DoubleSide,
            roughness,
            metalness,
          });
          model = {
            group: new Mesh(geometry, material),
            dispose() {
              geometry.dispose();
              material.dispose();
            },
          };
        } else if (repo === "AlltagJS") {
          const { planObject } = await import("/AlltagJS/src/plan.js");
          const { loadObject } = await import("/AlltagJS/src/lazy.js");
          model = await loadObject(planObject(kind, { seed: 1981 }), { lod: "near" });
        } else if (repo === "KonstruktJS") {
          const { example, modelOptions, terrain } = await import("/KonstruktJS/demo/catalog.js");
          const { buildStructure } = await import("/KonstruktJS/src/index.js");
          const recipe = example(kind);
          model = buildStructure(
            kind,
            recipe.points,
            modelOptions(recipe),
            terrain(recipe.slope, kind, recipe.points),
          );
        } else {
          const { exampleHouse, buildHouse } = await import("/Fachwerk3D/index.js");
          // Four gallery entries are inline designs in Fachwerk3D index.html, not named presets.
          const designs = {
            zwerchhaus: { hasDormer: true, cols: 7, three: { infillArt: "paint" } },
            stadt: {
              cols: 5,
              floors: [{ style: "skelett" }, { style: "andreaskreuz", overhang: 20 }],
              three: { depthBays: 4, infillArt: "border" },
            },
            schmal: {
              cols: 3,
              floors: [{ style: "andreaskreuz" }],
              timberPreset: "red",
              three: {
                depthBays: 4,
                infillArt: "plain",
                roofTileStyle: "schiefer",
                roofTileColor: "#555b65",
              },
            },
            staffel: {
              cols: 6,
              floors: [{ material: "stone" }, { style: "wilder_mann", overhang: 0 }],
              gables: [{ shape: "stufe", mat: "brick", steps: 6 }],
              three: { depthBays: 4, infillArt: "plain" },
            },
          };
          model = buildHouse(designs[kind] ?? exampleHouse(kind), { detail: "street" });
        }
        // Three packs texture channels via drawImage, which cannot read a DataTexture directly.
        const { CanvasTexture } = await import("three");
        model.group.traverse((node) => {
          for (const material of [node.material].flat()) {
            for (const slot of ["map", "roughnessMap", "normalMap", "metalnessMap"]) {
              const map = material?.[slot];
              if (!map?.isDataTexture) continue;
              const { data, width, height } = map.image;
              const canvas = document.createElement("canvas");
              canvas.width = width;
              canvas.height = height;
              canvas
                .getContext("2d")
                .putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
              const texture = new CanvasTexture(canvas);
              const source = texture.source;
              texture.copy(map);
              texture.source = source;
              material[slot] = texture;
            }
          }
        });
        const exporter = new GLTFExporter();
        exporter.register((writer) => ({
          afterParse() {
            writer.json.asset.copyright = notice;
            writer.json.asset.extras = { source, kind };
          },
        }));
        const glb = await exporter.parseAsync(model.group, {
          binary: true,
          animations: model.animations ?? [],
          maxTextureSize: repo === "Fachwerk3D" ? 512 : Number.POSITIVE_INFINITY,
        });
        model.dispose();
        async function verifyPlayback() {
          const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
          const { AnimationMixer, Box3, Vector3 } = await import("three");
          const { scene, animations } = await new GLTFLoader().parseAsync(glb, "");
          if (animations.length !== 1 || animations[0].duration !== 2) throw Error(kind);
          const mixer = new AnimationMixer(scene);
          mixer.clipAction(animations[0]).play();
          const sizes = [];
          for (let i = 0; i < 8; i++) {
            mixer.setTime(i / 4);
            scene.updateMatrixWorld(true);
            sizes.push(new Box3().setFromObject(scene, true).getSize(new Vector3()).length());
          }
          const min = Math.min(...sizes);
          const max = Math.max(...sizes);
          if (!(min > 0 && max > min + 1e-5 && max < 1.6 * min))
            throw Error(`Invalid playback bounds for ${kind}`);
        }
        if (model.animations) await verifyPlayback();
        const reader = new FileReader();
        return new Promise((resolve, reject) => {
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(new Blob([glb]));
        });
      },
      { repo, kind, source, notice: notices[repo] },
    );
    let bytes = Buffer.from(data, "base64");
    if (repo === "Fachwerk3D") {
      const io = new NodeIO()
        .registerExtensions(ALL_EXTENSIONS)
        .registerDependencies({ "meshopt.encoder": MeshoptEncoder });
      await MeshoptEncoder.ready;
      const doc = await io.readBinary(bytes);
      await doc.transform(dedup(), meshopt({ encoder: MeshoptEncoder }));
      bytes = await io.writeBinary(doc);
    }
    assertValidSelfContainedGlb(slug, bytes);
    const png = await preview.render(bytes);
    if (!png) throw Error(`Blank preview: ${slug}`);
    await writeFile(path.join(out, `${slug}.glb`), bytes);
    await writeFile(path.join(out, `${slug}.png`), png);
    await writeFile(
      path.join(out, `${slug}.json`),
      JSON.stringify({
        slug,
        author: "maxliebscher",
        license: "MIT",
        prompt:
          repo === "animaJS"
            ? `Animated ${words} from animaJS`
            : `${words} from ${repo} (static model)`,
        tags: [
          repo.toLowerCase(),
          ...(repo === "animaJS" ? ["animal", "animated", "farm"] : []),
          ...(repo === "WeedsJS" ? ["animal", "reef", "marine"] : []),
          ...words.split(" "),
        ].join(","),
      }),
    );
  }
  if (!seen.size) throw Error("No models selected");
} finally {
  await browser.close();
  await preview.close();
}
