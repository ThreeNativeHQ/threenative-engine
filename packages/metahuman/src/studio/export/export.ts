import { strToU8, zipSync } from "fflate";
import { Box3, type Mesh, type Object3D, Vector3 } from "three";
import { OBJExporter } from "three/addons/exporters/OBJExporter.js";
import { OgawaWriter, POD_F32, POD_F64, POD_INT32, asBytes } from "../../hair/alembic-export.js";
import { epicNotice, zipDate } from "./export-terms.js";
import { posedSurface } from "./posed-surface.js";
import { type IStudioGlbInput, studioGlb } from "./rig-export.js";

/**
 * Writes a world-space OBJ of the current visible mesh pose, including normals and UVs.
 * @situation exchange the sculpted or animated studio pose with a mesh editor
 * @requires npm i @threenative/metahuman
 * @example const obj = studioObj(characterRoot, { epic: usesEpicAssets });
 */
export function studioObj(root: Object3D, { epic = false } = {}): string {
  const obj = new OBJExporter().parse(posedSurface(root));
  return epic ? `# ${epicNotice.replaceAll("\n", "\n# ")}\n${obj}` : obj;
}

// Schema names and sample layout follow Alembic 1.8.9 AbcGeom/OPolyMesh.cpp.
const polyMesh = "schema=AbcGeom_PolyMesh_v1;schemaBaseType=AbcGeom_GeomBase_v1";

/**
 * Writes a single posed polygon sample as an Ogawa Alembic archive in Unreal centimetres.
 * @situation send the visible studio meshes to an Alembic geometry-cache importer
 * @requires npm i @threenative/metahuman
 * @example const abc = studioAlembic(characterRoot);
 */
export function studioAlembic(root: Object3D, { epic = false } = {}): Uint8Array {
  const writer = new OgawaWriter();
  const surface = posedSurface(root);
  const point = new Vector3();
  const bounds = new Box3();
  const names = new Set<string>();
  const children = surface.children.map((node, meshIndex) => {
    const { geometry } = node as Mesh;
    const position = geometry.getAttribute("position");
    const count = geometry.index?.count ?? position.count;
    const faceIndices = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      // The metre-to-UE transform reverses handedness.
      const at = i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i;
      faceIndices[i] = geometry.index?.getX(at) ?? at;
    }
    const faceCounts = new Int32Array(count / 3).fill(3);
    const points = new Float32Array(position.count * 3);
    bounds.makeEmpty();
    for (let i = 0; i < position.count; i++) {
      // ThreeNative -> Blender (x,-z,y) -> Alembic UE (-y,-x,z) * 100.
      point.set(position.getZ(i) * 100, -position.getX(i) * 100, position.getY(i) * 100);
      point.toArray(points, i * 3);
      bounds.expandByPoint(point);
    }
    const props = [
      writer.leaf(
        ".selfBnds",
        POD_F64,
        6,
        asBytes(new Float64Array([...bounds.min, ...bounds.max])),
        false,
        "interpretation=box",
      ),
      writer.leaf("P", POD_F32, 3, asBytes(points), true, "geoScope=vtx;interpretation=point"),
      writer.leaf(".faceIndices", POD_INT32, 1, asBytes(faceIndices), true),
      writer.leaf(".faceCounts", POD_INT32, 1, asBytes(faceCounts), true),
    ];
    const uv = geometry.getAttribute("uv");
    if (uv) {
      const values = new Float32Array(position.count * 2);
      for (let i = 0; i < position.count; i++) {
        values[i * 2] = uv.getX(i);
        values[i * 2 + 1] = uv.getY(i);
      }
      props.push(
        writer.leaf(
          "uv",
          POD_F32,
          2,
          asBytes(values),
          true,
          "geoScope=vtx;interpretation=vector;isGeomParam=true;podName=float32_t;podExtent=2;arrayExtent=1",
        ),
      );
    }
    const normal = geometry.getAttribute("normal");
    const normals = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++)
      point.set(normal.getZ(i), -normal.getX(i), normal.getY(i)).toArray(normals, i * 3);
    props.push(
      writer.leaf(
        "N",
        POD_F32,
        3,
        asBytes(normals),
        true,
        "geoScope=vtx;interpretation=normal;isGeomParam=true;podName=float32_t;podExtent=3;arrayExtent=1",
      ),
    );
    let name = node.name.replace(/[^\w.-]/g, "_") || "Mesh";
    while (names.has(name)) name += `_${meshIndex}`;
    names.add(name);
    const prop = writer.compound(".geom", props, polyMesh);
    return writer.object(
      name,
      `${polyMesh};schemaObjTitle=AbcGeom_PolyMesh_v1:.geom`,
      writer.compound("", [prop]),
    );
  });
  const top = writer.object("", "", writer.compound("", []), children);
  const info = "_ai_Application=ThreeNative";
  return writer.finishBytes(
    top.pointer,
    epic ? `${info};_ai_Description=${epicNotice.replaceAll("\n", " ")}` : info,
  );
}

/**
 * Bundles a neutral animated GLB and the source voice recording with matching names.
 * @situation export facial speech motion together with the original audio
 * @requires npm i @threenative/metahuman
 * @example const { name, bytes } = await studioVoiceZip("take", { root, animations: [speech] }, { extension: "wav", bytes: wav });
 */
export async function studioVoiceZip(
  name: string,
  input: Omit<IStudioGlbInput, "mode">,
  audio: { extension: string; bytes: Uint8Array },
): Promise<{ name: string; bytes: Uint8Array }> {
  if (!/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(name)) throw Error("Invalid voice export name.");
  const extension = audio.extension.toLowerCase();
  if (!/^(wav|mp3|m4a|ogg|flac|aac|webm|opus|aif|aiff)$/.test(extension) || !audio.bytes.length)
    throw Error("Invalid voice audio payload.");
  if (!input.animations?.some((clip) => clip.tracks.length))
    throw Error("Voice export requires animation.");
  const recording = audio.bytes.slice();
  const glb = await studioGlb({ ...input, mode: "animation" });
  const files = { [`${name}.glb`]: glb, [`${name}.${extension}`]: recording };
  if (input.epic) files["README.txt"] = strToU8(epicNotice);
  return { name: `${name}-voice.zip`, bytes: zipSync(files, { level: 0, mtime: zipDate }) };
}
