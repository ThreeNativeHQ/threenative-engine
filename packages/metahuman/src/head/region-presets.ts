/**
 * Region-scoped anatomy and brow groom presets.
 * @requires npm i @threenative/metahuman
 * @situation show local shape presets without changing controls from another region
 * @example const selected = headRegionPresets.Nose[0];
 */
export const headRegionPresets = {
  Brows: [
    { name: "Fine", controls: { hairInnerWidth: -38, hairMidWidth: -48, hairOuterWidth: -36 } },
    {
      name: "Full",
      controls: { hairInnerWidth: 46, hairMidWidth: 44, hairOuterWidth: 26, hairStart: -18 },
    },
    {
      name: "Tapered",
      controls: { hairInnerWidth: 32, hairMidWidth: 8, hairOuterWidth: -41, hairEnd: 30 },
    },
  ],
  Nose: [
    {
      name: "Straight",
      controls: { dorsum: 26, supratip: -20, tipRound: -30, tipLift: -24, tipSpan: -16 },
    },
    {
      name: "Upturned",
      controls: { dorsum: -35, supratip: 28, tipLift: 67, rimLift: 33, septum: -30 },
    },
    { name: "Convex", controls: { dorsum: 67, supratip: -25, tipLift: -25, septum: 31 } },
    {
      name: "Narrow",
      controls: { bridgeSpan: -43, tipSpan: -48, wingFlare: -62, nostrilSpan: -26 },
    },
    { name: "Broad", controls: { bridgeSpan: 46, tipSpan: 53, wingFlare: 68, nostrilSpan: 26 } },
    {
      name: "Soft",
      controls: { tipSpan: 16, tipRound: -23, rimCover: 52, tipBase: 20, dorsum: -25 },
    },
  ],
} as const;
