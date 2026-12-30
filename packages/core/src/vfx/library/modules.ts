import * as vendor from "../../../vendor/spell-effects/index.js";
/**
 * The vendored modules, each evaluated on its first use. A game bundles only the ones that its effects
 * name, and two effects of one module share its geometry cache.
 */
import { DONOR_THREE } from "./three.js";

function once<R>(load: () => R): () => R {
  let made: R | undefined;
  return () => {
    made ??= load();
    return made;
  };
}

export const animeFlame = /* @__PURE__ */ once(() => vendor.animeFlame(DONOR_THREE));
export const celestialArrowRain = /* @__PURE__ */ once(() =>
  vendor.celestialArrowRain(DONOR_THREE),
);
export const colorfulBigExplosion = /* @__PURE__ */ once(() =>
  vendor.colorfulBigExplosion(DONOR_THREE),
);
export const comicInk = /* @__PURE__ */ once(() => vendor.comicInk(DONOR_THREE));
export const crimsonSlashHit = /* @__PURE__ */ once(() => vendor.crimsonSlashHit(DONOR_THREE));
export const darkAnnihilationBeam = /* @__PURE__ */ once(() =>
  vendor.darkAnnihilationBeam(DONOR_THREE),
);
export const darkGravitySphere = /* @__PURE__ */ once(() => vendor.darkGravitySphere(DONOR_THREE));
export const darkLightning = /* @__PURE__ */ once(() => vendor.darkLightning(DONOR_THREE));
export const darkPillarBurst = /* @__PURE__ */ once(() => vendor.darkPillarBurst(DONOR_THREE));
export const darkchainDetonation = /* @__PURE__ */ once(() =>
  vendor.darkchainDetonation(DONOR_THREE),
);
export const doomsdayMeteor = /* @__PURE__ */ once(() => vendor.doomsdayMeteor(DONOR_THREE));
export const electricArrow = /* @__PURE__ */ once(() => vendor.electricArrow(DONOR_THREE));
export const energyBladeFlyingSlash = /* @__PURE__ */ once(() =>
  vendor.energyBladeFlyingSlash(DONOR_THREE),
);
export const energyShield = /* @__PURE__ */ once(() => vendor.energyShield(DONOR_THREE));
export const energySwordWave = /* @__PURE__ */ once(() => vendor.energySwordWave(DONOR_THREE));
export const energyTornado = /* @__PURE__ */ once(() => vendor.energyTornado(DONOR_THREE));
export const fierceSlash = /* @__PURE__ */ once(() => vendor.fierceSlash(DONOR_THREE));
export const fireGodSword = /* @__PURE__ */ once(() => vendor.fireGodSword(DONOR_THREE));
export const fireworksBloom = /* @__PURE__ */ once(() => vendor.fireworksBloom(DONOR_THREE));
export const fiveThunderLances = /* @__PURE__ */ once(() => vendor.fiveThunderLances(DONOR_THREE));
export const flameMagicBolt = /* @__PURE__ */ once(() => vendor.flameMagicBolt(DONOR_THREE));
export const hellfirePillar = /* @__PURE__ */ once(() => vendor.hellfirePillar(DONOR_THREE));
export const hyperdimensionalMeteorArrow = /* @__PURE__ */ once(() =>
  vendor.hyperdimensionalMeteorArrow(DONOR_THREE),
);
export const ice = /* @__PURE__ */ once(() => vendor.ice(DONOR_THREE));
export const icePillar = /* @__PURE__ */ once(() => vendor.icePillar(DONOR_THREE));
export const iceShard = /* @__PURE__ */ once(() => vendor.iceShard(DONOR_THREE));
export const indicator = /* @__PURE__ */ once(() => vendor.indicator(DONOR_THREE));
export const lightningFireTornado = /* @__PURE__ */ once(() =>
  vendor.lightningFireTornado(DONOR_THREE),
);
export const meteorStrike = /* @__PURE__ */ once(() => vendor.meteorStrike(DONOR_THREE));
export const plasmaDart = /* @__PURE__ */ once(() => vendor.plasmaDart(DONOR_THREE));
export const precisionSwordRain = /* @__PURE__ */ once(() =>
  vendor.precisionSwordRain(DONOR_THREE),
);
export const rainbowArrow = /* @__PURE__ */ once(() => vendor.rainbowArrow(DONOR_THREE));
export const rainbowBlackHole = /* @__PURE__ */ once(() => vendor.rainbowBlackHole(DONOR_THREE));
export const rainbowFlame = /* @__PURE__ */ once(() => vendor.rainbowFlame(DONOR_THREE));
export const rolling = /* @__PURE__ */ once(() => vendor.rolling(DONOR_THREE));
export const sacredRelic = /* @__PURE__ */ once(() => vendor.sacredRelic(DONOR_THREE));
export const starblade = /* @__PURE__ */ once(() => vendor.starblade(DONOR_THREE));
export const starfire = /* @__PURE__ */ once(() => vendor.starfire(DONOR_THREE));
export const stellarExplosion = /* @__PURE__ */ once(() => vendor.stellarExplosion(DONOR_THREE));
export const support = /* @__PURE__ */ once(() => vendor.support(DONOR_THREE));
export const thousandSlashes = /* @__PURE__ */ once(() => vendor.thousandSlashes(DONOR_THREE));
export const thunderstorm = /* @__PURE__ */ once(() => vendor.thunderstorm(DONOR_THREE));
export const watercolorRose = /* @__PURE__ */ once(() => vendor.watercolorRose(DONOR_THREE));
export const weaponSmear = /* @__PURE__ */ once(() => vendor.weaponSmear(DONOR_THREE));
export const xianxiaSwordRain = /* @__PURE__ */ once(() => vendor.xianxiaSwordRain(DONOR_THREE));
export const basePlain = /* @__PURE__ */ once(() => vendor.base(DONOR_THREE, {}));
export const baseArcaneArrowRain = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildArcaneArrowRainEffect: vendor.arcaneArrowRain(DONOR_THREE) }),
);
export const baseAzureSweep = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildAzureSweepEffect: vendor.azureSweep(DONOR_THREE) }),
);
export const baseBillowingAirburst = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildBillowingAirburstEffect: vendor.billowingAirburst(DONOR_THREE) }),
);
export const baseBlackHole = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildBlackHoleEffect: vendor.blackHole(DONOR_THREE) }),
);
export const baseFireball = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { upgradeFireball: vendor.fireball(DONOR_THREE) }),
);
export const baseGoldenChain = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildGoldenChainEffect: vendor.goldenChain(DONOR_THREE) }),
);
export const baseGrass = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildGrassEffect: vendor.grass(DONOR_THREE) }),
);
export const baseInkExplosion = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildInkExplosionEffect: vendor.inkExplosion(DONOR_THREE) }),
);
export const baseSpatialSweep = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildSpatialSweepEffect: vendor.spatialSweep(DONOR_THREE) }),
);
export const baseUtility = /* @__PURE__ */ once(() =>
  vendor.base(DONOR_THREE, { buildUtilityEffect: vendor.utility(DONOR_THREE) }),
);
