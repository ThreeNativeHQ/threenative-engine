export interface IKnitMark {
  readonly u: number;
  readonly v: number;
  readonly width: number;
  readonly length: number;
  readonly seed: number;
}

function validate(mark: IKnitMark) {
  if (
    ![mark.u, mark.v, mark.width, mark.length].every(
      (v) => Number.isFinite(v) && v >= 0 && v <= 1,
    ) ||
    !mark.width ||
    !mark.length ||
    !Number.isSafeInteger(mark.seed)
  )
    throw new Error("Invalid knit damage mark");
}

export function createKnitDamage() {
  const marks: (IKnitMark | undefined)[] = Array.from({ length: 128 });
  return {
    get marks(): readonly (IKnitMark | undefined)[] {
      return marks.map((mark) => mark && { ...mark });
    },
    add(mark: IKnitMark) {
      validate(mark);
      const slot = marks.indexOf(undefined);
      if (slot < 0) throw new Error("Hosiery supports up to 128 damage marks");
      marks[slot] = { ...mark };
      return slot;
    },
    remove(slot: number) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= marks.length)
        throw new Error("Invalid knit damage slot");
      marks[slot] = undefined;
    },
  };
}

function checkSize(width: number, height: number) {
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 2048 && (n & (n - 1)) === 0)
  ) {
    throw new Error("Knit atlases need power-of-two dimensions up to 2048");
  }
}

export function bakeKnitAtlas(
  width: number,
  height: number,
  state: readonly (IKnitMark | undefined)[],
) {
  checkSize(width, height);
  if (state.length > 128) throw new Error("Hosiery supports up to 128 damage marks");
  const marks = state.filter((mark) => mark !== undefined);
  marks.forEach(validate);
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const i = (y * width + x) * 4;
      const wale = Math.sin(u * Math.PI * 48 + 0.55 * Math.sin(v * Math.PI * 96));
      const course = Math.cos(v * Math.PI * 96);
      bytes[i] = 128 + 49 * wale;
      bytes[i + 1] = 128 + 49 * course;
      bytes[i + 2] = 220 + 35 * Math.abs(wale * course);
      let coverage = 255;
      for (const mark of marks) {
        const dx = Math.min(Math.abs(u - mark.u), 1 - Math.abs(u - mark.u));
        const dy = (v - mark.v) / mark.length;
        if (Math.abs(dy) >= 1 || dx > mark.width) continue;
        const jagged = 0.74 + 0.19 * Math.sin(v * 631 + (mark.seed % 97));
        const opening = (dx / (mark.width * jagged)) ** 2 + (dy * 3.7) ** 2 <= 1;
        const ladder =
          dy > 0 && dx < mark.width * 0.22 * (1 - dy) && Math.sin(v * Math.PI * 96) < 0.32;
        if (opening || ladder) {
          coverage = 0;
          break;
        }
      }
      bytes[i + 3] = coverage;
    }
  }
  return bytes;
}

export function knitMipmaps(bytes: Uint8Array, baseWidth: number, baseHeight: number) {
  checkSize(baseWidth, baseHeight);
  let width = baseWidth;
  let height = baseHeight;
  if (bytes.length !== width * height * 4) throw new Error("Invalid knit atlas byte count");
  const levels = [bytes.slice()];
  let source = levels[0] ?? bytes;
  while (width > 1 || height > 1) {
    const w = Math.max(1, width >> 1);
    const h = Math.max(1, height >> 1);
    const mip = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = (y * 2 * width + x * 2) * 4;
        const b = a + (width > 1 ? 4 : 0);
        const c = a + (height > 1 ? width * 4 : 0);
        const d = b + c - a;
        for (let channel = 0; channel < 4; channel++) {
          mip[(y * w + x) * 4 + channel] =
            ((source[a + channel] ?? 0) +
              (source[b + channel] ?? 0) +
              (source[c + channel] ?? 0) +
              (source[d + channel] ?? 0) +
              2) >>
            2;
        }
      }
    }
    levels.push(mip);
    source = mip;
    width = w;
    height = h;
  }
  return levels;
}
