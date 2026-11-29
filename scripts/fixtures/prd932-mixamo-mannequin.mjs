// Rename the shipped Quaternius CC0 mannequin's joints. glTF skins and clip channels use
// node indices, so keeping the BIN chunk and indices intact preserves weights and animation.
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const names = new Map([
  ["pelvis", "Hips"],
  ["spine_01", "Spine"],
  ["spine_02", "Spine1"],
  ["spine_03", "Spine2"],
  ["neck_01", "Neck"],
  ["Head", "Head"],
  ["root", "Root"],
]);
const limbs = new Map([
  ["clavicle", "Shoulder"],
  ["upperarm", "Arm"],
  ["lowerarm", "ForeArm"],
  ["hand", "Hand"],
  ["thigh", "UpLeg"],
  ["calf", "Leg"],
  ["foot", "Foot"],
  ["ball", "ToeBase"],
  ["ball_leaf", "ToeEnd"],
]);

function renamed(name) {
  const centre = names.get(name);
  if (centre !== undefined) return centre;
  const side = name.endsWith("_l") ? "Left" : "Right";
  const limb = name.slice(0, -2);
  const joint = limbs.get(limb);
  if (joint !== undefined) return side + joint;
  const finger = /^(thumb|index|middle|ring|pinky)_0([1-4])(?:_leaf)?$/.exec(limb);
  if (!finger) throw new Error(`Unmapped mannequin bone: ${name}`);
  return `${side}Hand${finger[1][0].toUpperCase()}${finger[1].slice(1)}${finger[2]}`;
}

export async function mixamoMannequin() {
  const input = await readFile(
    new URL(
      "../../packages/create-threenative/template-assets/assets/mannequin.glb",
      import.meta.url,
    ),
  );
  const end = 20 + input.readUInt32LE(12);
  const gltf = JSON.parse(input.toString("utf8", 20, end));
  const joints = new Set(gltf.skins.flatMap((skin) => skin.joints));
  for (const joint of joints) {
    gltf.nodes[joint].name = `mixamorig:${renamed(gltf.nodes[joint].name)}`;
  }
  gltf.asset.copyright = "Quaternius — Universal Animation Library (CC0)";
  const json = Buffer.from(JSON.stringify(gltf));
  const padding = Buffer.alloc((4 - (json.length % 4)) % 4, 0x20);
  const header = Buffer.from(input.subarray(0, 20));
  header.writeUInt32LE(json.length + padding.length, 12);
  const output = Buffer.concat([header, json, padding, input.subarray(end)]);
  output.writeUInt32LE(output.length, 8);
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2];
  if (!target)
    throw new Error("Usage: node scripts/fixtures/prd932-mixamo-mannequin.mjs <output.glb>");
  await writeFile(target, await mixamoMannequin());
}
