import { headIndex } from "../indexed.js";
// Paint in the skin atlas with x increasing from the bridge to the temple.
// Red is the base powder, green is the second pigment (usually the liner).
import { bell, pause, sat, smooth, sq } from "./surface.js";
const size = 2048;
const { min, max } = Math;
const band = (y: number, top: number, bottom: number, up: number, down: number) =>
  smooth(top - up, top + up, y) * smooth(bottom + down, bottom - down, y);
const looks = [
  "ThinLiner",
  "FullThinLiner",
  "SoftSmokey",
  "PandaSmudge",
  "CatEye",
  "ClassicBar",
  "DoubleMod",
  "DramaticSmudge",
];
// The UV seam is inside the eye. Fade the pigment before it reaches the
// waterline and arc each stroke outwards as the eyelids meet.
function paint(id: string, x: number, column: Uint8Array) {
  const t = sat((x - 1160) / 190);
  const arch = 4 * t * (1 - t);
  const tail = sat((x - 1320) / 100);
  const rise = 29 * sq(sat((1190 - x) / 42));
  const root = 769 - 2 * arch + rise + 5 * tail;
  const breadth = smooth(1170, 1215, x) * smooth(1398, 1318, x);
  const weight = smooth(1159, 1193, x) * smooth(1382, 1320, x);
  const shade = bell((x - 1285) / 111);
  const lid = 747 - 7 * arch;
  const point = sat((x - 1150) / 52);
  // Wrap around the tear duct. A gap at the lower wet edge keeps the
  // powder from tinting the inner rim on open and blinking lids.
  const inner = 1 - point;
  const rim = 791 + 7 * inner - 6 * tail;
  const skinTop = 769 + 29 * inner ** 2.6;
  const wet = 1 - smooth(1324, 1357, x);
  const rounded = wet * smooth(1153, 1168, x);
  const crease = 740 - 40 * arch;
  const upper = 681 + 75 * sq((x - 1270) / 128) + 46 * inner ** 3;
  const lower = 826 - 30 * sq((x - 1296) / 115) + 22 * inner ** 2 - 69 * tail * tail;
  const wing = 763 - tail * tail * 36;
  for (let y = 575; y < 945; y++) {
    let base = 0;
    let accent = 0;
    const brush = band(y, root - 3 - 12 * breadth, root, 11, 4) * weight;
    const lowerLine = band(y, rim - 3 - 12 * tail, 797 + 3 * arch - 23 * tail, 4, 12);
    const corner = bell((x - 1351) / 29) * bell((y - 776) / 18);
    const skin = 1 - wet * band(y, skinTop, rim - 2, 2, 3);
    const lidSkin = 1 - rounded * band(y, 769 + 12 * inner, rim, 6, 6);
    switch (id) {
      case "ThinLiner":
      case "FullThinLiner":
      case "SoftSmokey": {
        const full = id === "FullThinLiner";
        const soft = id === "SoftSmokey";
        const upperShade = bell((y - lid) / (y > lid ? 29 : 68));
        const smoke = bell((x - 1350) / 69) * bell((y - 754) / 54);
        const under = bell((y - 795) / 20) * bell((x - 1310) / 69);
        base = soft
          ? min(0.84, 0.77 * shade * upperShade + 0.21 * smoke + 0.26 * under)
          : 0.113 * shade * upperShade + 0.087 * smoke + 0.115 * under;
        accent = full
          ? max(
              brush,
              lowerLine * smooth(1130, 1340, x) * smooth(1395, 1350, x),
              corner,
              0.77 * bell((x - 1367) / 27) * bell((y - 762) / 14),
            )
          : brush;
        break;
      }
      case "PandaSmudge": {
        const depth = y < 765 ? 89 : 70;
        const powder = bell((x - 1286) / 132) * bell((y - 765) / depth);
        base = min(0.99, 1.03 * powder) * smooth(1070, 1190, x) * smooth(1470, 1365, x) * lidSkin;
        break;
      }
      case "CatEye": {
        const blend = bell((y - crease) / 40) * bell((x - 1270) / 133);
        const wingShade = bell((x - 1338) / 43) * bell((y - 745) / 52);
        base =
          (0.65 * blend * smooth(743, 715, y) +
            0.47 * wingShade +
            0.48 * bell((y - 793) / 15) * shade +
            0.52 * bell((x - 1180) / 27) * bell((y - 747) / 24)) *
          lidSkin;
        const wingWidth = 22 * (1 - 0.92 * tail);
        const swept =
          band(y, wing - wingWidth - 5 * tail, wing + wingWidth, 8, 5) *
          smooth(1295, 1345, x) *
          smooth(1430, 1410, x);
        accent = max(band(y, root - 1 - 21 * breadth, root - 3, 7, 3) * weight, swept) * lidSkin;
        break;
      }
      case "ClassicBar": {
        const shadow = bell((x - 1313) / 77) * bell((y - 731) / 40);
        base = shadow * smooth(771, 752, y);
        accent = max(
          brush,
          0.54 * corner,
          0.56 * lowerLine * smooth(1160, 1330, x) * smooth(1370, 1320, x),
        );
        break;
      }
      case "DramaticSmudge":
      case "DoubleMod": {
        const start = smooth(1146, 1154, x);
        const dual = id === "DoubleMod";
        const halo =
          band(y, upper - 4, lower + 4, 19 * point + 8, 9 * point + 4) *
          start *
          smooth(1435, 1395, x);
        const dark =
          band(y, upper + 10 * point, lower - 6 * point, 18 * point + 3, 10 * point + 2) *
          start *
          smooth(1415, 1390, x);
        const innerLine =
          band(y, rim - 2, rim + 3 + 10 * point, 2, 5) * start * smooth(1266, 1190, x);
        base = halo;
        if (dual) {
          const sweep = wing + 14 * tail;
          const stripe =
            band(y, skinTop - 2 - 16 * point, skinTop, 1.5, 2) *
            smooth(1148, 1154, x) *
            smooth(1360, 1335, x);
          const flick =
            band(y, sweep - 17 * (1 - tail), lower - 5, 1.6, 14 - 12 * tail) *
            smooth(1310, 1340, x) *
            smooth(1413, 1406, x);
          const fold =
            band(y, upper - 48 * tail, crease - 12 * tail, 29, 5) *
            smooth(1190, 1280, x) *
            smooth(1440, 1380, x);
          accent =
            max(
              stripe,
              flick,
              fold,
              0.88 * innerLine,
              dark * smooth(770, 785, y - 17 * inner) * smooth(1374, 1340, x),
              corner,
            ) * skin;
          base =
            max(0.55 * halo, bell((x - 1346) / 72) * bell((y - 766) / 69)) *
            skin *
            smooth(1148, 1208, x);
          accent *= 1 - 0.16 * bell((x - 1265) / 80) * bell((y - 793) / 9);
        } else {
          base =
            max(halo, 0.89 * bell((x - 1370) / 46) * bell((y - 757) / 42)) *
            skin *
            (1 - 0.5 * bell((x - 1265) / 81) * bell((y - 795) / 14));
          const fade = 1 - 0.32 * bell((x - 1265) / 81) * bell((y - 795) / 14);
          accent = max(0.82 * innerLine, dark) * skin * fade;
        }
        break;
      }
    }
    column[y * 2] = Math.round(
      255 *
        sat(base) *
        smooth(575, 605, y) *
        smooth(945, 910, y) *
        smooth(1060, 1110, x) *
        smooth(1500, 1440, x),
    );
    column[y * 2 + 1] = Math.round(255 * sat(accent));
  }
}
export async function eyeMask(id: string) {
  if (!looks.includes(id)) throw Error("Unknown eye makeup.");
  const data = new Uint8Array(2 * size * size);
  const column = new Uint8Array(2 * size);
  let start = performance.now();
  for (let x = 1060; x < 1500; x++) {
    paint(id, x, column);
    for (let y = 575; y < 945; y++) {
      const a = 2 * (y * size + x);
      const b = 2 * (y * size + size - 1 - x);
      data[a] = data[b] = headIndex(column, 2 * y);
      data[a + 1] = data[b + 1] = headIndex(column, 2 * y + 1);
    }
    if (performance.now() - start > 8) {
      await pause();
      start = performance.now();
    }
  }
  return { size, channels: 2, data };
}
