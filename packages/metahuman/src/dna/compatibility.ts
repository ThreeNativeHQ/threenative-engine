/**
 * The 18 older FixedCompatibility rigs and their SHA-256 identity, plus the skin modernizer
 * used when a fixed rig is edited and re-exported.
 */
import { sha256Portable } from "../sha256.js";
import { Writer, requireDNA } from "./format.js";
import type { IDnaLayer } from "./format.js";
import type { IDnaSkin } from "./geometry.js";

/** SHA-256 of the 18 FixedCompatibility rig and surface layer bundles. */
export const fixedHashes: Readonly<Record<string, string>> = {
  ac7e42e239bf7c130c389be4074afc5a6e3bd613673b914dc082c2f5cbda1b99: "f_med_nrw",
  "844545db288edccaf25c4ea2825725366788c476032b74bba2aebaeec47130f5": "f_med_ovw",
  a4ba48e2134c43532282b172ce03384f18831178e1f48ab48e3c5c792027ce63: "f_med_unw",
  da0ad375260536227e48b8c7e5666cd1deee038041d0fefc5a14fabdea8f194e: "f_srt_nrw",
  "63f82d09132473d96f0851ee34f3d6ef14a7122c441d93dbd6ac455ed4aecd9a": "f_srt_ovw",
  "020bf8b646fb07da4341497a2cc690baa4441211d45aa6cd82079a2fe92dd841": "f_srt_unw",
  c1f84abc17316df8ec51c5387f9ca2166cffb5b2a25710d1f2485ffd2a47a228: "f_tal_nrw",
  "3d9e93c98a88873e73c31ddbdea48f939427a771bbb17ab404b2ed8fc3da2d4f": "f_tal_ovw",
  "8bc4da4711b59438aa95b25334ed5f83e037c2e58b01b729a2ad6f75c636a741": "f_tal_unw",
  "6dabca0a4494ee51071a4f31b3d252edac3c16fb8ea2275164ddb8bd5a3c96e0": "m_med_nrw",
  "8a508be50dd931145efb01d3646f25cc8e4fb34c00839f222435206fdcb6afa9": "m_med_ovw",
  ee84d8fecb2ad60c415f23b066afda2a9ac389b82979b68126218948bfff2275: "m_med_unw",
  e292ff9fcdaa51401c4309d4c68b499f10c4bcfb38b649320dd45f3eeb1130e5: "m_srt_nrw",
  a1024415403df6f542b4aeb221c8b25f344eb9b98e57fb7fc80a4c9a1c06113f: "m_srt_ovw",
  a26456ac9ef6c6e84d09bf90905d5c1041a3d0bdddcb25ced5f02812a5042201: "m_srt_unw",
  f8682f05f521c05f72030de92036757a29f0f4d22da99531059ac49693913da6: "m_tal_nrw",
  d09658ca18c04fcaaafa924b373fa1180638fda176db31110166239231fcaad3: "m_tal_ovw",
  "4c4be9538c79410579b97eca31cfe35f2263d942b28eb534f7902a71177fbaef": "m_tal_unw",
};

const FIXED_LAYER_KEYS = ["defn", "bhvr", "geom", "mlbh", "rbfb", "rbfe", "jbmd", "twsw"] as const;

export function fixedIdentity(
  layers: ReadonlyMap<string, IDnaLayer>,
  table: { readonly parts: Readonly<Record<string, number>> },
): string | null {
  let size = 0;
  for (const key of FIXED_LAYER_KEYS) {
    const part = layers.get(key);
    if (!part || part.revision !== table.parts[key]) return null;
    size += part.payload.length + 4;
  }
  const w = new Writer(size + 32);
  for (const key of FIXED_LAYER_KEYS) {
    const part = layers.get(key) as IDnaLayer;
    w.u32(part.payload.length);
    w.raw(part.payload);
  }
  const digest = sha256Portable(w.result());
  let key = "";
  for (const byte of digest) key += byte.toString(16).padStart(2, "0");
  return fixedHashes[key] ?? null;
}

/**
 * Sort and cap a legacy fixed-template skin to the current 12-influence export limit,
 * normalizing each vertex's weights once.
 */
export function modernSkin(source: IDnaSkin, count: number): IDnaSkin {
  const offsets = new Uint32Array(count + 1);
  const weights = new Float32Array(12 * count);
  const jointIds = new Uint16Array(12 * count);
  let end = 0;
  for (let i = 0; i < count; i += 1) {
    const begin = end;
    const sourceEnd = source.offsets[i + 1] as number;
    for (let j = source.offsets[i] as number; j < sourceEnd; j += 1) {
      const value = source.weights[j] as number;
      if (value <= 0 || (end - begin === 12 && (weights[end - 1] as number) >= value)) continue;
      if (end - begin < 12) end += 1;
      let cursor = end - 1;
      while (cursor > begin && (weights[cursor - 1] as number) < value) {
        weights[cursor] = weights[cursor - 1] as number;
        jointIds[cursor] = jointIds[cursor - 1] as number;
        cursor -= 1;
      }
      weights[cursor] = value;
      jointIds[cursor] = source.jointIds[j] as number;
    }
    let sum = 0;
    for (let k = begin; k < end; k += 1) sum += weights[k] as number;
    requireDNA(sum > 0, "A fixed skin vertex lost its joint influences.");
    for (let k = begin; k < end; k += 1) weights[k] = (weights[k] as number) / sum;
    offsets[i + 1] = end;
  }
  return {
    weights: weights.subarray(0, end),
    jointIds: jointIds.subarray(0, end),
    offsets,
  };
}
