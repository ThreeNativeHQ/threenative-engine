export const researchFlag = "--allow-noncommercial-research";
export const researchProvenance = "SAFE-Hair research";
const terms = [
  "SAFE-Hair fitted strands are for internal noncommercial research only.",
  "Fitted strands may retain source data. Do not redistribute USC-HairSalon data or templates.",
  "USC-HairSalon · Liwen Hu, Chongyang Ma, Linjie Luo and Hao Li",
  "Single-View Hair Modeling Using a Hairstyle Database (2015)",
  "https://huliwenkidkid.github.io/liwenhu.github.io/",
  "https://huggingface.co/WANGAndyYucheng/SAFE-Hair",
  "https://huggingface.co/jonathandinu/face-parsing#license-and-citation",
].join("\n");

export function requireResearchOptIn(flag: string | undefined): void {
  if (flag !== researchFlag) throw new Error(`SAFE-Hair requires ${researchFlag}`);
}

export function researchExportTerms(flag: string | undefined): Record<string, string> {
  requireResearchOptIn(flag);
  return { "TERMS.txt": terms, "NONCOMMERCIAL-TERMS.txt": terms };
}
