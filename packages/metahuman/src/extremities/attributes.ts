type Channel = "field" | "vein" | "style" | "relief";
type Attributes = Partial<Record<Channel, Float32Array>>;

/**
 * Pack hand and foot data into the same four vertex attributes in neutral space.
 * @requires npm i @threenative/metahuman
 * @situation Share field, vein, style and relief slots across disjoint extremities.
 * @override handMask: identify the hand region explicitly on a custom body chart.
 * @example const shared = packExtremityAttributes(neutral, handFields, footFields);
 */
export function packExtremityAttributes(
  neutral: Float32Array,
  hand: Attributes,
  foot: Attributes,
  handMask?: Uint8Array,
): Record<Channel, Float32Array> {
  const count = neutral.length / 3;
  if (
    !Number.isInteger(count) ||
    !neutral.every(Number.isFinite) ||
    (handMask && handMask.length !== count)
  )
    throw new RangeError("Invalid extremity attribute chart");
  const pack = (key: Channel) => {
    const h = hand[key];
    const f = foot[key];
    if (!h && !f) return new Float32Array(0);
    const stride = count ? (h ?? (f as Float32Array)).length / count : 0;
    if (
      !Number.isInteger(stride) ||
      stride < 1 ||
      stride > 4 ||
      (h && f && h.length !== f.length) ||
      (h && !h.every(Number.isFinite)) ||
      (f && !f.every(Number.isFinite))
    )
      throw new RangeError(`Invalid packed attribute ${key}`);
    const out = new Float32Array(count * stride);
    for (let i = 0; i < count; i++) {
      const region = handMask
        ? handMask[i]
        : (neutral[3 * i + 1] as number) >= 0.45 && Math.abs(neutral[3 * i] as number) >= 0.22;
      const input = region ? h : f;
      if (input) out.set(input.subarray(i * stride, (i + 1) * stride), i * stride);
    }
    return out;
  };
  return { field: pack("field"), vein: pack("vein"), style: pack("style"), relief: pack("relief") };
}
