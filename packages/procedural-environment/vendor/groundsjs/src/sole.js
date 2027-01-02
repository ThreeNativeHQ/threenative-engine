// GroundsJS, https://github.com/maxliebscher/GroundsJS
// SPDX-FileCopyrightText: 2026 Max Liebscher
// SPDX-License-Identifier: Apache-2.0
// Modified to share a barred boot impression between the soil and its detail map.
// Distances in sole widths. The inner edge curves into the arch, the
// outer edge stays nearly straight. A recessed shank joins the two pads.
const clamp = (t) => Math.max(0, Math.min(1, t))
function smooth(t) {
  t = clamp(t)
  return t * t * (3 - 2 * t)
}
export function sole(a, b, side) {
  const inner = b * side
  const fore = smooth((a + 0.18) / 0.32)
  const half =
    0.414 + 0.086 * fore - 0.075 * ((a - 0.18) * 2) ** 2 * fore - 0.045 * (1 - fore) * ((a + 0.35) * 6) ** 2
  const arch = Math.max(0, 1 - ((a + 0.105) * 5.5) ** 2)
  const edge = Math.max(inner, -inner + 0.126 * arch * arch) - half
  const nose = a > 0 ? 0.411 : 0.34
  const x = (Math.abs(a) - 0.5) * 2.9 + nose
  const z = edge + nose
  return Math.sqrt(Math.max(0, x) ** 2 + Math.max(0, z) ** 2) + Math.min(0, Math.max(x, z)) - nose
}

export function pressure(a, d, mud) {
  const heel = 1 - smooth((a + 0.221) / (0.042 + 0.041 * mud))
  const ball = smooth((a + 0.092) / 0.164)
  const load = 0.34 + 0.66 * heel + ball * (0.64 - 0.11 * smooth((a - 0.29) / 0.14))
  return load * smooth((0.012 + 0.027 * mud - d) / (0.115 + 0.129 * mud))
}

export function lip(a, b, side, d) {
  const outside = smooth(0.5 + side * b)
  const push = smooth((a - 0.31) * 6)
  return (0.023 + 0.15 * outside + 0.05 * push) * smooth(1 - Math.abs(d - 0.086) / 0.149)
}

// Signed relief in fractions of the step depth. The last centimetre
// slides forward and outward as the heel lifts. Keep both ends of each
// tread channel inside the outsole so a continuous edge is left in mud.
export function boot(a, b, side, mud, grit = .5) {
  const slip = smooth((a - .29) / .22)
  a -= slip * (.024 + .021 * mud)
  b -= side * slip * .052
  // The toe drags a few short furrows through the last tread bar.
  const drag = slip * smooth((a - .321) / .094) * Math.max(0, 1 - 4 * b * b)
  const smear = drag * (.5 + .5 * Math.cos(38 * b + 1.9 * slip))
  const d = sole(a, b, side) + (.024 + .018 * mud) * (grit - .5) + .043 * smear
  if (d > .26) return 0
  const heel = 1 - smooth((a + .232) / .06)
  const fore = smooth((a + .085) / .078)
  const pad = .67 + .33 * (heel + fore)
  const load = .58 * pressure(a, d, mud * .44) + .42 * pad * smooth((.012 - d) / .082)
  const edge = lip(a, b, side, d) + (.15 + .18 * slip) * smooth(1 - Math.abs(d - .082) / .133)
  const row = a < -.15 ? (a + .417) / .114 : (a - .04 + .071 * Math.abs(b)) / .114
  const bar = 1 - smooth((Math.abs(row - Math.round(row)) - .084) / .15)
  const groove = bar * (heel + fore) * smooth((-.036 - d) / .072) * (1 - .86 * slip)
  return edge * (1 - load) - load * (1 - (.36 + .10 * grit) * groove - .35 * smear)
}
