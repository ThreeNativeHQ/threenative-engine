export type GroundStance = "stride" | "squat" | "contrapposto" | "sitting";

// Side displacement and stride in leg lengths, then pitch and yaw in degrees.
export const legPlacement = {
  stride: [
    [0.018, 0.313, -4, -7],
    [-0.027, -0.376, 26, 5],
  ],
  squat: [
    [0.142, 0.116, 0, 6],
    [-0.142, 0.116, 0, -6],
  ],
  contrapposto: [
    [-0.074, -0.026, 0, -5],
    [-0.1, 0.156, 0, -10],
  ],
  sitting: [
    [0.06, 0.42, 34, -6],
    [-0.06, 0.4, 29, 6],
  ],
} as const;
