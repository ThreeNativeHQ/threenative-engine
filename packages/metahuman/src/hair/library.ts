import { sha256Hex } from "../sha256.js";

export interface IProceduralLibraryEntry {
  kind: "procedural";
  strandSha256: string;
}

/** Only a trusted catalog can grant an exemption, and only for its exact bytes. */
export async function hideResearchHair(
  customStrands: Uint8Array,
  proceduralCatalog: readonly IProceduralLibraryEntry[],
): Promise<boolean> {
  const digest = await sha256Hex(customStrands);
  return !proceduralCatalog.some(
    (entry) => entry.kind === "procedural" && entry.strandSha256 === digest,
  );
}
