/**
 * Published AIST 1997–98 survey statistics and measurement definitions.
 * @situation Document the provenance of anthropometric targets used in a character preset.
 * @requires npm i @threenative/metahuman
 * @example const statistics = AIST_BODY_SOURCES.statistics;
 */
export const AIST_BODY_SOURCES = {
  statistics: "https://www.airc.aist.go.jp/dhrt/97-98_Statistics.pdf#page=2",
  definitions: "https://www.airc.aist.go.jp/dhrt/97-98_ListOfMeasurement.pdf",
};
const stats = [
  [6, 107, 20.2, 1.1, 19.2, 26, 19.3, 19.9, 22.2],
  [11, 107, 53.5, 7.7, 37.2, 77.2, 41.5, 53.4, 66.1],
  [12, 107, 1586.3, 53.9, 1440, 1730, 1511.6, 1581, 1668.1],
  [93, 107, 1281.3, 47.7, 1143, 1413, 1215.6, 1278, 1352.9],
  [73, 107, 943.7, 41.9, 815, 1049, 883.9, 944, 1011.3],
  [106, 107, 993.4, 40.8, 882, 1095, 931.5, 994, 1054],
  [16, 106, 850, 38.3, 730, 949, 793.5, 848.5, 912.3],
  [94, 107, 788.9, 36.5, 685, 877, 734, 787, 853.7],
  [100, 107, 801.2, 37.4, 709, 901, 738.9, 802, 857.4],
  [87, 107, 428.9, 20.4, 372, 481, 397.3, 430, 459.7],
  [89, 107, 1592, 53.7, 1445, 1735, 1519.3, 1588, 1672.5],
  [104, 107, 669.4, 30.5, 605, 741, 623.6, 670, 723.7],
  [103, 107, 283.5, 14.9, 252, 318, 257.6, 284, 305.7],
  [79, 107, 218.7, 12.1, 185, 248, 200.3, 218, 240.7],
  [30, 107, 360.8, 16.9, 304, 399, 331.3, 361, 386.1],
  [105, 107, 237.7, 21.3, 195, 348, 205, 236, 268],
  [71, 107, 276.8, 14.2, 246, 323, 256.3, 275, 300],
  [70, 107, 56.9, 2.9, 50, 63, 52, 57, 61.7],
  [69, 107, 89.4, 5.2, 80, 101, 81.3, 89, 98],
  [62, 107, 829.9, 62, 678, 1075, 736.3, 825, 931.2],
  [63, 107, 658.7, 59.1, 543, 937, 576, 657, 748.8],
  [85, 107, 916.6, 53.1, 777, 1056, 831.5, 920, 1001.9],
  [95, 107, 542.7, 40.9, 457, 638, 477.3, 545, 617.1],
  [66, 106, 351.2, 26.3, 305, 413, 313.5, 348, 397.3],
  [101, 107, 253, 25.2, 203, 343, 213.2, 250, 294.4],
  [78, 107, 228, 13.8, 194, 266, 210, 228, 254.4],
  [102, 107, 258.1, 24.4, 205, 338, 221.3, 255, 297.7],
  [48, 107, 181.2, 6.2, 168, 199, 171, 181, 190.7],
  [49, 106, 155.7, 5, 144, 169, 148.3, 156, 164],
  [98, 106, 230.8, 6.5, 215, 247, 220.3, 232, 239.8],
  [81, 107, 167.8, 7.9, 146, 188, 155, 168, 178.7],
  [82, 107, 177.1, 8.6, 154, 202, 165.3, 177, 189],
  [80, 106, 73.6, 3.2, 66, 85, 69, 74, 79.8],
  [83, 106, 25.7, 1.4, 23, 29, 23.3, 26, 28],
  [90, 107, 75.6, 4.5, 66, 86, 69, 76, 83.7],
  [88, 107, 62.8, 4.1, 55, 74, 57, 63, 70],
  [76, 106, 231.5, 9.9, 210, 261, 217, 231, 249.5],
  [77, 105, 233.8, 10.7, 209.5, 258, 218, 234.5, 250.5],
  [75, 105, 93.2, 4.6, 79.5, 110, 86.6, 93.5, 100.4],
  [86, 105, 168.6, 8.4, 151.5, 191, 154.6, 169, 182.6],
  [74, 105, 148.5, 8, 132, 167, 137.1, 148.5, 163.2],
  [84, 105, 60.4, 3.3, 54, 70, 56, 60, 65.9],
  [67, 105, 77.9, 2.6, 72, 85, 73.5, 78, 81.9],
  [68, 105, 91.1, 4.5, 76.5, 107, 84.6, 91.5, 97.5],
  [96, 105, 10.7, 4.6, 0, 26, 3.2, 11, 17.8],
  [97, 105, 8.4, 5.4, -6, 21.5, -2.4, 9.5, 14],
  [99, 107, 219.2, 15.3, 173.2, 251.3, 192, 221.5, 239.6],
  [91, 107, 222.8, 16.5, 179.2, 255.6, 194, 223, 247.8],
  [92, 107, 233.5, 16, 196.4, 257.7, 204.9, 237.3, 255.1],
  [72, 107, 210.8, 16, 160.2, 245, 182, 212.7, 234.1],
] as const;
const items: Record<
  number,
  readonly [string, string, "direct" | "proxy" | "unsupported", string, string?]
> = {
  6: ["age", "Age", "unsupported", "Chronological age is not encoded in a mesh.", "years"],
  11: ["mass", "Mass", "unsupported", "The model has no density or tissue composition.", "kg"],
  12: ["height", "Stature", "direct", "Vertical floor-to-crown height in the standing pose."],
  93: [
    "suprasternal",
    "Suprasternal height",
    "proxy",
    "Anterior midline surface landmark at the base of the neck.",
  ],
  73: [
    "crest",
    "Iliac crest height",
    "proxy",
    "Mean height of lateral high-hip surface landmarks over the iliac crests.",
  ],
  106: [
    "waistHeight",
    "Waist level",
    "proxy",
    "Midway from the lateral crest to the estimated inferior rib margin.",
  ],
  16: ["asis", "Iliac spine height", "proxy", "Surface landmarks on the forward iliac ridges."],
  94: [
    "symphysis",
    "Symphyseal height",
    "proxy",
    "Midline surface landmark over the superior pubic junction.",
  ],
  100: [
    "trochanter",
    "Trochanter height",
    "proxy",
    "Lateral trochanter surface landmark near the hip hinge.",
  ],
  87: [
    "epicondyle",
    "Lateral knee height",
    "proxy",
    "Height of the lateral surface over the knee condyle.",
  ],
  89: [
    "maxHeight",
    "Extended stature",
    "unsupported",
    "A separate wall-stretched pose is required.",
  ],
  104: [
    "arm",
    "Upper limb length",
    "proxy",
    "Straight chord from the acromial landmark to the tip of the middle finger.",
  ],
  103: [
    "upperArm",
    "Upper arm length",
    "proxy",
    "Acromial surface landmark to elbow pivot used in place of the palpable radial head.",
  ],
  79: ["forearm", "Forearm length", "proxy", "Elbow pivot to the radial wrist surface landmark."],
  30: [
    "shoulders",
    "Acromial breadth",
    "proxy",
    "Straight distance between the two acromial surface landmarks.",
  ],
  105: [
    "waistWidth",
    "Minimum waist breadth",
    "direct",
    "Horizontal breadth at the smallest measured waist girth.",
  ],
  71: [
    "pelvis",
    "Crest breadth",
    "proxy",
    "Straight breadth across lateral high-hip tissue over the iliac crests.",
  ],
  70: [
    "elbowWidth",
    "Humeral condyle breadth",
    "proxy",
    "Width of the elbow section in the hinge direction, without caliper pressure or 90-degree flexion.",
  ],
  69: [
    "kneeWidth",
    "Femoral condyle breadth",
    "proxy",
    "Transverse width of the knee section, without caliper pressure or 90-degree flexion.",
  ],
  62: [
    "chest",
    "Chest girth",
    "proxy",
    "Horizontal taut tape at the chest apex level. Bra support and respiration are unmodeled.",
  ],
  63: [
    "waist",
    "Waist girth",
    "proxy",
    "Horizontal taut tape at the inferred crest-to-rib midpoint.",
  ],
  85: [
    "hip",
    "Hip girth",
    "direct",
    "Horizontal taut tape at maximum rearward buttock projection.",
  ],
  95: [
    "thigh",
    "Thigh girth",
    "direct",
    "Horizontal taut tape at the most medial upper-thigh projection.",
  ],
  66: [
    "calf",
    "Calf girth",
    "direct",
    "Largest horizontal tape section between the ankle and knee.",
  ],
  101: [
    "biceps",
    "Upper arm girth",
    "proxy",
    "Section perpendicular to the upper arm at the midpoint from acromion to elbow.",
  ],
  78: [
    "forearmMax",
    "Forearm girth",
    "direct",
    "Largest section normal to the elbow-to-wrist axis.",
  ],
  102: [
    "bicepsFlexed",
    "Flexed arm girth",
    "unsupported",
    "Requires a horizontal, actively flexed upper arm and a right-angle elbow.",
  ],
  48: [
    "headLength",
    "Head length",
    "proxy",
    "Glabellar landmark to the farthest midline occipital point.",
  ],
  49: ["headBreadth", "Head breadth", "direct", "Maximum transverse skull breadth excluding ears."],
  98: [
    "headHeight",
    "Head height",
    "proxy",
    "Vertical crown-to-menton span in the standing head orientation.",
  ],
  81: [
    "handCrease",
    "Hand length from crease",
    "proxy",
    "Wrist pivot beneath the palmar crease to the middle-finger tip.",
  ],
  82: [
    "handStylion",
    "Hand length from stylion",
    "proxy",
    "Straight radial styloid to middle-finger tip.",
  ],
  80: [
    "handWidth",
    "Hand breadth",
    "proxy",
    "Oblique distance across the second and fifth metacarpal heads.",
  ],
  83: [
    "handThickness",
    "Hand thickness",
    "direct",
    "Palm depth at the third metacarpal head normal to the palm plane.",
  ],
  90: ["ankleInner", "Medial ankle height", "proxy", "Floor to the medial malleolar prominence."],
  88: ["ankleOuter", "Lateral ankle height", "proxy", "Floor to the lateral malleolar prominence."],
  76: [
    "ballGirth",
    "Foot girth",
    "proxy",
    "Oblique vertical tape through the first and fifth metatarsal heads.",
  ],
  77: [
    "footLength",
    "Foot length",
    "direct",
    "Projected heel-to-longest-toe length along the heel-to-second-toe axis.",
  ],
  75: [
    "footWidth",
    "Foot breadth",
    "proxy",
    "Oblique outline span through the metatarsal head landmarks.",
  ],
  86: [
    "instep",
    "Medial instep",
    "proxy",
    "Heel to first metatarsal head projected onto the foot axis.",
  ],
  74: [
    "outerInstep",
    "Lateral instep",
    "proxy",
    "Heel to fifth metatarsal head projected onto the foot axis.",
  ],
  84: [
    "heel",
    "Heel breadth",
    "direct",
    "Outline breadth normal to the foot axis at 16 percent of foot length.",
  ],
  67: [
    "ballAngle",
    "Ball angle",
    "proxy",
    "Acute angle of the line across metatarsal heads to the foot axis.",
    "deg",
  ],
  68: ["ballWidth", "Ball breadth", "proxy", "Metatarsal span projected normal to the foot axis."],
  96: [
    "toeI",
    "First toe angle",
    "proxy",
    "Medial heel-to-ball tangent compared to the medial first-toe tangent.",
    "deg",
  ],
  97: [
    "toeV",
    "Fifth toe angle",
    "proxy",
    "Lateral heel-to-ball tangent compared to the lateral fifth-toe tangent.",
    "deg",
  ],
};
for (const [id, name] of [
  [99, "Triceps"],
  [91, "Subscapular"],
  [92, "Iliac"],
  [72, "Calf"],
] as const)
  items[id] = [
    `skinfold${id}`,
    `${name} skinfold`,
    "unsupported",
    "No caliper compression or underlying fat layer is modeled.",
    "log",
  ];
const raw = stats.map(([id, n, mean, sd, min, max, p5, median, p95]) => {
  const [key, label, status, method, unit = "mm"] = items[id] as NonNullable<
    (typeof items)[number]
  >;
  return { id, key, label, status, method, unit, n, mean, sd, min, max, p5, median, p95 };
});
const linear = (a: number, b: number, t: number) => a + (b - a) * t;
const percentile = (r: (typeof raw)[number], p: number) =>
  p < 50 ? linear(r.p5, r.median, (p - 5) / 45) : linear(r.median, r.p95, (p - 50) / 45);
export interface IBodySurveyOptions {
  readonly height?: number;
  readonly percentile?: number;
  readonly angles?: "median" | "percentile";
}

/**
 * Return survey targets by AIST item ID in the units of the published table.
 * @situation Fit a preset to the published young female cohort's stature and proportions.
 * @requires npm i @threenative/metahuman
 * @override options.percentile: select a published percentile of stature instead of specifying height in millimetres.
 * @example const waistMillimetres = surveyBodyTargets({ height: 1581 })[63];
 */
export function surveyBodyTargets(
  options: IBodySurveyOptions = {},
): Readonly<Record<number, number | null>> {
  const { height = 1540, percentile: p, angles = "median" } = options;
  const h = raw.find((r) => r.id === 12) as (typeof raw)[number];
  if (p !== undefined && (!Number.isFinite(p) || p < 5 || p > 95))
    throw new RangeError("Percentile must be between 5 and 95");
  if (p === undefined && (!Number.isFinite(height) || height < h.p5 || height > h.p95))
    throw new RangeError("Height outside the published 5th to 95th percentile range");
  const q =
    p ??
    (height < h.median
      ? linear(5, 50, (height - h.p5) / (h.median - h.p5))
      : linear(50, 95, (height - h.median) / (h.p95 - h.median)));
  return Object.fromEntries(
    raw.map((r) => [
      r.id,
      r.status === "unsupported"
        ? null
        : r.unit === "deg" && p === undefined && angles === "median"
          ? r.median
          : percentile(r, q),
    ]),
  );
}
const targets = surveyBodyTargets();
/**
 * Fifty AIST survey items, with statistics, status, measurement descriptions and baseline targets.
 * @situation Display which anthropometric dimensions the body mesh can approximate.
 * @requires npm i @threenative/metahuman
 * @example const stature = aistBodySurvey.find(item => item.id === 12);
 */
export const aistBodySurvey = Object.freeze(
  raw.map((r) => Object.freeze({ ...r, target: targets[r.id] })),
);
