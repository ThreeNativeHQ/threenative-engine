export type GameState = {
  buoysRounded: number;
  elapsed: number;
  /** Bearing to the next mark, in radians to starboard of the bow. The HUD arrow points along it. */
  markBearing: number;
  /** Metres to the next mark, over the ground. */
  markDistance: number;
  /** Way on, in metres per second. */
  speed: number;
  paused: boolean;
  submergedFraction: number;
  status: "sailing" | "won" | "lost";
  uiReady: boolean;
  /** The breeze left, 1 to 0 over the passage. At 0 the passage is lost. */
  wind: number;
  /** The way the wind blows, in radians to starboard of the bow. The HUD arrow points along it. */
  windBearing: number;
  /** The named point of sail the ship is on. */
  pointOfSail: string;
  /** The speed share the current heading keeps: 1 downwind, 0 head to wind. */
  headingFactor: number;
  shipZ: number;
};
