// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/darkAnnihilationBeam.js
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const exports = {};
const THREE = three;

Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
//#region \0rolldown/runtime.js
	var __create = Object.create;
	var __defProp = Object.defineProperty;
	var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
	var __getOwnPropNames = Object.getOwnPropertyNames;
	var __getProtoOf = Object.getPrototypeOf;
	var __hasOwnProp = Object.prototype.hasOwnProperty;
	var __copyProps = (to, from, except, desc) => {
		if (from && typeof from === "object" || typeof from === "function") {
			for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
				key = keys[i];
				if (!__hasOwnProp.call(to, key) && key !== except) {
					__defProp(to, key, {
						get: ((k) => from[k]).bind(null, key),
						enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
					});
				}
			}
		}
		return to;
	};
	var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
		value: mod,
		enumerable: true
	}) : target, mod));

//#endregion
three = __toESM(three, 1);

//#region src/effects/option-values.js
/** @param {unknown} value @param {number} min @param {number} max @param {number} fallback */
	function finiteRange(value, min, max, fallback) {
		return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
	}

//#endregion
//#region src/effects/dark-annihilation-beam-runtime.js
	const DARK_ANNIHILATION_BEAM_DEFAULTS = Object.freeze({
		primaryColor: "#ff0868",
		coreColor: "#fff6fc",
		outerAuraColor: "#6d1cff",
		voidInkColor: "#040008",
		scale: 1,
		beamRadius: 1,
		orbScale: 1,
		impactScale: 1,
		glowIntensity: 1,
		inkTurbulence: 1,
		particleDensity: 1,
		beamDuration: 4,
		speed: 1,
		seed: 420817,
		emitterPos: [
			-11.8,
			8.16,
			0
		],
		targetPos: [
			10.8,
			.04,
			0
		],
		impactNormal: [
			0,
			1,
			0
		],
		groundY: null,
		showGroundImpact: true,
		followLag: 0,
		rockScale: 1,
		quality: "high",
		onComplete: null
	});
	const DARK_ANNIHILATION_BEAM_TIMING = Object.freeze({
		chargeEnd: 2,
		launchDuration: .18,
		impactStart: 2.18,
		sustainEnd: 6,
		end: 1,
		duration: 7
	});
	const DARK_ANNIHILATION_BEAM_LAYERS = Object.freeze([
		{
			id: "singularity-core",
			name: "深淵奇點核心球",
			phase: "0.00–6.95s",
			role: "Welded displaced abyssal pitch-black sphere with razor crimson event horizon & blazing hairline veins (closes last after beam ends)"
		},
		{
			id: "singularity-accretion",
			name: "暗蝕吸積漩渦盤",
			phase: "0.04–6.84s",
			role: "Tilted relativistic black-hole accretion vortex disc with obsidian dust lanes & crimson photon ring"
		},
		{
			id: "void-magic-sigil-rings",
			name: "星軌暗蝕砲口術式環",
			phase: "0.18–6.80s",
			role: "3-tier dark-etched sequential orbital cannon sigils folding down sequentially after the beam cuts off"
		},
		{
			id: "orbital-void-crystals",
			name: "懸浮黑曜尖碑與導能束",
			phase: "0.12–6.76s",
			role: "8 razor-slender glossy jet-black obsidian spires orbiting in outer crown with convergent energy tethers"
		},
		{
			id: "charge-gravity-waves",
			name: "撕裂坍縮引力氣浪",
			phase: "0.28–2.44s",
			role: "Torn noise-eroded imploding gravity arcs snapping inward during charge & directional shredded launch wave"
		},
		{
			id: "inward-streams",
			name: "內吸暗能流線",
			phase: "0.05–6.64s",
			role: "Instanced tapered curved spiral dark-ink & plasma ribbons rushing into singularity & sustaining reactor feed"
		},
		{
			id: "charge-rings",
			name: "赤道高速聚力軌環",
			phase: "0.14–2.48s",
			role: "Single-batch instanced razor-thin counter-rotating gravitational rings constricting then bursting outward on launch"
		},
		{
			id: "charge-tendrils",
			name: "聚力暗墨捲焰",
			phase: "0.08–6.84s",
			role: "Instanced silhouette-hugging ragged dark-ink coronal flames roaring around the singularity rim"
		},
		{
			id: "precursor-thread",
			name: "鎖定先導暗渦線",
			phase: "1.60–2.24s",
			role: "Surface-launched aim-lock laser thread & ragged swirling dark-crimson ground convergence vortex"
		},
		{
			id: "beam-white-core",
			name: "死滅光白熾脈衝核",
			phase: "2.00–6.24s",
			role: "Welded fluid-undulating incandescent white plasma core cutting off first during outro"
		},
		{
			id: "beam-magenta-mantle",
			name: "緋紅紫焰內層護套",
			phase: "2.00–6.32s",
			role: "Concentric blazing crimson-magenta supersonic flame tongues wrapping the white core"
		},
		{
			id: "beam-void-sheath",
			name: "鋸齒黑墨虛空外殼",
			phase: "2.00–6.46s",
			role: "FrontSide linear-rDist cutaway massive jagged charcoal ink sheath collapsing cleanly before emitter shutdown"
		},
		{
			id: "beam-outer-aura",
			name: "深紅靛青宇宙背光暈",
			phase: "2.00–6.38s",
			role: "High-contrast upper crimson-vermilion & lower royal-violet/indigo cosmic backlight framing the dark ink"
		},
		{
			id: "beam-helix-ribbons",
			name: "雙螺旋高壓外流能絲",
			phase: "2.02–6.26s",
			role: "Twin crisp 3D corkscrew crimson-white plasma filaments whipping rapidly outside the black sheath"
		},
		{
			id: "beam-shock-collars",
			name: "破碎音爆激波弧刃",
			phase: "2.00–6.24s",
			role: "Instanced fragmented conical Mach arc-blades racing down the beam without obstructing silhouette"
		},
		{
			id: "beam-orbital-blades",
			name: "高速掠空月牙劍風",
			phase: "2.06–6.28s",
			role: "Instanced razor-thin additive swept crescent slash-streaks spiraling cleanly outside the dark sheath"
		},
		{
			id: "beam-ink-clots",
			name: "翼緣撕裂炭墨碎團",
			phase: "2.02–6.50s",
			role: "Flank-locked Cartesian multi-lobe torn pitch-black charcoal ink splatters shearing off both borders"
		},
		{
			id: "beam-void-lightning",
			name: "高壓裂空電弧",
			phase: "0.42–6.66s",
			role: "Instanced 18-segment orthogonal-jitter solid white-crimson anime lightning arcs around orb & outer beam"
		},
		{
			id: "beam-void-rifts",
			name: "次元撕裂暗縫星屑",
			phase: "0.35–6.96s",
			role: "Instanced crooked jagged dimensional space-crack tears + additive soft-core twinkling cosmic stardust"
		},
		{
			id: "beam-star-flares",
			name: "電影級變形焦點星芒",
			phase: "1.62–6.46s",
			role: "Anamorphic horizontal lens-streak star-flares focused on launch muzzle ignition & target impact nexus"
		},
		{
			id: "muzzle-recoil-burst",
			name: "砲口立體反衝漏斗",
			phase: "1.98–6.44s",
			role: "3D back-swept flared volumetric recoil funnel & torn shock crown closing right after beam cutoff"
		},
		{
			id: "impact-contact-core",
			name: "落點白熾暗墨爆冠",
			phase: "2.15–6.48s",
			role: "High-contrast blinding white-crimson contact nucleus wrapped in razor-jagged pitch-black anime ink splash tongues"
		},
		{
			id: "impact-cataclysm-pillars",
			name: "落點暗焰噴發槍柱",
			phase: "2.16–6.42s",
			role: "Instanced sharp stylized dark-tipped crimson energy geyser lances erupting from the active impact nexus"
		},
		{
			id: "impact-ground-waves",
			name: "貼地音爆裂風弧環",
			phase: "2.15–6.44s",
			role: "Rotating fragmented supersonic anime ground-shock arc blades & tight contact plasma glow (zero drifting cracks)"
		},
		{
			id: "impact-sparks-streaks",
			name: "高速濺射電漿火星",
			phase: "0.20–6.96s",
			role: "Instanced velocity-stretched directional sparks (above-ground charge pull + high-arc ballistic spray)"
		},
		{
			id: "impact-dark-shards",
			name: "貼地翻捲焦煙岩屑",
			phase: "2.16–6.98s",
			role: "Cel-shaded billowing dark volcanic blast-dust skirt under-lit by magma + dark faceted basalt splinters"
		},
		{
			id: "impact-ground-boulders",
			name: "破地鑿裂玄武巨岩",
			phase: "2.16–6.72s",
			role: "Instanced chiseled dark cel-shaded basalt monoliths & uplifted earth slabs violently tearing up along both canyon banks"
		},
		{
			id: "impact-flying-rubble",
			name: "轟飛斷裂岩塊雨",
			phase: "2.16–6.82s",
			role: "Instanced sharp chiseled dark stone slabs & shards blasted sky-high on ballistic arcs with ground bounce along the trail"
		},
		{
			id: "impact-scorch-trail",
			name: "鎖地碎板熔岩裂溝",
			phase: "2.16–7.00s",
			role: "Single seamless welded ground-scar ribbon with world-locked 2-scale Voronoi shattered basalt crust plates & molten rift"
		}
	]);
	function mulberry32(seed) {
		let a = seed >>> 0;
		return () => {
			a = a + 1831565813 | 0;
			let t = Math.imul(a ^ a >>> 15, 1 | a);
			t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
			return ((t ^ t >>> 14) >>> 0) / 4294967296;
		};
	}
	function clamp(v, min, max) {
		return Math.min(max, Math.max(min, v));
	}
	function smoothstep(a, b, x) {
		const t = clamp((x - a) / (b - a), 0, 1);
		return t * t * (3 - 2 * t);
	}
	let sharedTexCache = null;
	let sharedTexRefCount = 0;
	function acquireSharedTextures(THREE) {
		if (!sharedTexCache) {
			const N = 256;
			const rng = mulberry32(1244634139);
			const grid0 = new Uint8Array(N * N);
			const grid1 = new Uint8Array(N * N);
			for (let i = 0; i < N * N; i++) {
				grid0[i] = Math.floor(rng() * 256);
				grid1[i] = Math.floor(rng() * 256);
			}
			const noiseData = new Uint8Array(N * N * 4);
			for (let y = 0; y < N; y++) {
				const yOff = (y + 17 & 255) * N;
				const row = y * N;
				for (let x = 0; x < N; x++) {
					const idx = (row + x) * 4;
					noiseData[idx] = grid0[row + x];
					noiseData[idx + 1] = grid0[yOff + (x + 37 & 255)];
					noiseData[idx + 2] = grid1[row + x];
					noiseData[idx + 3] = 255;
				}
			}
			const noiseTex = new THREE.DataTexture(noiseData, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
			noiseTex.wrapS = THREE.RepeatWrapping;
			noiseTex.wrapT = THREE.RepeatWrapping;
			noiseTex.minFilter = THREE.LinearFilter;
			noiseTex.magFilter = THREE.LinearFilter;
			noiseTex.generateMipmaps = false;
			noiseTex.flipY = false;
			noiseTex.colorSpace = THREE.NoColorSpace;
			noiseTex.needsUpdate = true;
			const VN = 128;
			const CELLS = 8;
			const cellOx = /* @__PURE__ */ new Float32Array(64);
			const cellOy = /* @__PURE__ */ new Float32Array(64);
			const vrng = mulberry32(2447445413);
			for (let i = 0; i < 64; i++) {
				cellOx[i] = .14 + .72 * vrng();
				cellOy[i] = .14 + .72 * vrng();
			}
			const vorData = /* @__PURE__ */ new Uint8Array(65536);
			const invScale = CELLS / VN;
			for (let ty = 0; ty < VN; ty++) {
				const fy = (ty + .5) * invScale;
				const ny = Math.floor(fy);
				const fracY = fy - ny;
				for (let tx = 0; tx < VN; tx++) {
					const fx = (tx + .5) * invScale;
					const nx = Math.floor(fx);
					const fracX = fx - nx;
					let md = 8;
					let mrx = 0, mry = 0;
					let mgx = 0, mgy = 0;
					let cellId = 0;
					for (let dj = -1; dj <= 1; dj++) {
						const cyRow = (ny + dj & 7) * CELLS;
						for (let di = -1; di <= 1; di++) {
							const cx = nx + di & 7;
							const ox = cellOx[cyRow + cx];
							const oy = cellOy[cyRow + cx];
							const rx = di + ox - fracX;
							const ry = dj + oy - fracY;
							const d = rx * rx + ry * ry;
							if (d < md) {
								md = d;
								mrx = rx;
								mry = ry;
								mgx = di;
								mgy = dj;
								cellId = ox;
							}
						}
					}
					let edgeD = 8;
					for (let dj = -1; dj <= 1; dj++) {
						const ggy = mgy + dj;
						const cyRow = (ny + ggy & 7) * CELLS;
						for (let di = -1; di <= 1; di++) {
							const ggx = mgx + di;
							const cx = nx + ggx & 7;
							const rx = ggx + cellOx[cyRow + cx] - fracX;
							const ry = ggy + cellOy[cyRow + cx] - fracY;
							const dx = rx - mrx;
							const dy = ry - mry;
							const d2 = dx * dx + dy * dy;
							if (d2 > 1e-4) {
								const invLen = 1 / Math.sqrt(d2);
								const proj = .5 * ((mrx + rx) * dx + (mry + ry) * dy) * invLen;
								if (proj < edgeD) edgeD = proj;
							}
						}
					}
					const idx = (ty * VN + tx) * 4;
					vorData[idx] = Math.min(255, Math.max(0, Math.round(edgeD / .85 * 255)));
					vorData[idx + 1] = Math.min(255, Math.max(0, Math.round(cellId * 255)));
					vorData[idx + 2] = Math.min(255, Math.max(0, Math.round(Math.sqrt(Math.max(0, md)) * 255)));
					vorData[idx + 3] = 255;
				}
			}
			const voronoiTex = new THREE.DataTexture(vorData, VN, VN, THREE.RGBAFormat, THREE.UnsignedByteType);
			voronoiTex.wrapS = THREE.RepeatWrapping;
			voronoiTex.wrapT = THREE.RepeatWrapping;
			voronoiTex.minFilter = THREE.LinearFilter;
			voronoiTex.magFilter = THREE.LinearFilter;
			voronoiTex.generateMipmaps = false;
			voronoiTex.flipY = false;
			voronoiTex.colorSpace = THREE.NoColorSpace;
			voronoiTex.needsUpdate = true;
			sharedTexCache = {
				noiseTex,
				voronoiTex
			};
		}
		sharedTexRefCount++;
		return sharedTexCache;
	}
	function releaseSharedTextures() {
		if (sharedTexRefCount <= 0) return;
		sharedTexRefCount--;
		if (sharedTexRefCount === 0 && sharedTexCache) {
			sharedTexCache.noiseTex.dispose();
			sharedTexCache.voronoiTex.dispose();
			sharedTexCache = null;
		}
	}
	const GLSL_SM = `
float sm(float a, float b, float x) {
  float t = clamp((x - a) / max(0.0001, b - a), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
`;
	const GLSL_GROUND_HELPERS = `
float groundFadeMask(float wy, float a, float b) {
  return mix(1.0, sm(a, b, wy - uGroundY), uUseGroundPlane);
}
float clampAboveGround(float wy, float clearance) {
  return mix(wy, max(uGroundY + clearance, wy), uUseGroundPlane);
}
`;
	const GLSL_HASH13 = `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
`;
	const GLSL_VNOISE3_VERT = `
float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(hash13(i + vec3(0,0,0)), hash13(i + vec3(1,0,0)), f.x),
      mix(hash13(i + vec3(0,1,0)), hash13(i + vec3(1,1,0)), f.x),
      f.y
    ),
    mix(
      mix(hash13(i + vec3(0,0,1)), hash13(i + vec3(1,0,1)), f.x),
      mix(hash13(i + vec3(0,1,1)), hash13(i + vec3(1,1,1)), f.x),
      f.y
    ),
    f.z
  );
}
`;
	const GLSL_FBM3_VERT = `
float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.54;
  v += a * vnoise3(p); p = p * 2.04 + vec3(13.7, 7.3, 21.1); a *= 0.5;
  v += a * vnoise3(p); p = p * 2.03 + vec3(5.9, 17.4, 3.8);  a *= 0.5;
  v += a * vnoise3(p);
  return v / 0.945;
}
`;
	const GLSL_HASH12 = `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;
	const GLSL_VNOISE2_VERT = `
float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i + vec2(0,0)), hash12(i + vec2(1,0)), f.x),
    mix(hash12(i + vec2(0,1)), hash12(i + vec2(1,1)), f.x),
    f.y
  );
}
`;
	const GLSL_FBM2_VERT = `
float fbm2(vec2 p) {
  float v = 0.0;
  v += 0.56 * vnoise2(p);
  v += 0.28 * vnoise2(p * 2.07 + vec2(9.1, 4.7));
  v += 0.16 * vnoise2(p * 4.11 + vec2(2.3, 15.9));
  return v;
}
`;
	const GLSL_NOISE_TEX_DECL = "uniform sampler2D uNoiseTex;\n";
	const GLSL_VNOISE2_FRAG = `
float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture2D(uNoiseTex, (i + f + 0.5) * (1.0 / 256.0)).r;
}
`;
	const GLSL_FBM2_FRAG = `
float fbm2(vec2 p) {
  float v = 0.56 * vnoise2(p);
  v += 0.28 * vnoise2(p * 2.07 + vec2(9.1, 4.7));
  v += 0.16 * vnoise2(p * 4.11 + vec2(2.3, 15.9));
  return v;
}
`;
	const GLSL_VNOISE3_FRAG = `
float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = (i.xy + vec2(37.0, 17.0) * i.z) + f.xy;
  vec2 rg = texture2D(uNoiseTex, (uv + 0.5) * (1.0 / 256.0)).rg;
  return mix(rg.r, rg.g, f.z);
}
`;
	const GLSL_FBM3_FRAG = `
float fbm3(vec3 p) {
  float v = 0.54 * vnoise3(p);
  p = p * 2.04 + vec3(13.7, 7.3, 21.1);
  v += 0.27 * vnoise3(p);
  p = p * 2.03 + vec3(5.9, 17.4, 3.8);
  v += 0.135 * vnoise3(p);
  return v * 1.058201;
}
`;
	function buildVertHelpers(body) {
		let out = GLSL_SM;
		const needFbm3 = /\bfbm3\b/.test(body);
		const needV3 = needFbm3 || /\bvnoise3\b/.test(body);
		const needH3 = needV3 || /\bhash13\b/.test(body);
		const needFbm2 = /\bfbm2\b/.test(body);
		const needV2 = needFbm2 || /\bvnoise2\b/.test(body);
		const needH2 = needV2 || /\bhash12\b/.test(body);
		if (needH3) out += GLSL_HASH13;
		if (needV3) out += GLSL_VNOISE3_VERT;
		if (needFbm3) out += GLSL_FBM3_VERT;
		if (needH2) out += GLSL_HASH12;
		if (needV2) out += GLSL_VNOISE2_VERT;
		if (needFbm2) out += GLSL_FBM2_VERT;
		if (/\b(groundFadeMask|clampAboveGround)\b/.test(body)) out += GLSL_GROUND_HELPERS;
		return out;
	}
	function buildFragHelpers(body) {
		let out = GLSL_SM;
		const needFbm3 = /\bfbm3\b/.test(body);
		const needV3 = needFbm3 || /\bvnoise3\b/.test(body);
		const needFbm2 = /\bfbm2\b/.test(body);
		const needV2 = needFbm2 || /\bvnoise2\b/.test(body);
		const needH2 = /\bhash12\b/.test(body);
		if (needV2 || needV3) out += GLSL_NOISE_TEX_DECL;
		if (needH2) out += GLSL_HASH12;
		if (needV2) out += GLSL_VNOISE2_FRAG;
		if (needFbm2) out += GLSL_FBM2_FRAG;
		if (needV3) out += GLSL_VNOISE3_FRAG;
		if (needFbm3) out += GLSL_FBM3_FRAG;
		if (/\b(groundFadeMask|clampAboveGround)\b/.test(body)) out += GLSL_GROUND_HELPERS;
		return out;
	}
	const GLSL_SHARED_UNIFORMS = `
uniform float uTime;
uniform float uCharge;       // 0..1 during 0..2s
uniform float uCompress;     // 0..1 during 1.56..2.00s
uniform float uExtend;       // 0..1 during 1.98..2.18s, holds 1.0 until end
uniform float uBeamActive;   // 0..1 full beam envelope
uniform float uImpactActive; // 0..1 ground impact envelope
uniform float uOutro;        // 0..1 during 1.0s staggered collapse
uniform float uSustainEnd;   // 2.0 + beamDuration (default 6.0)
uniform float uOutroTime;    // uTime - (uSustainEnd - 6.0); equals uTime at default 4.0s
uniform float uBeamLength;
uniform float uLenScale;     // clamp(uBeamLength / 12.0, 0.35, 5.0) — preserves crisp detail density at ANY distance!
uniform float uGroundY;      // world-space ground elevation (supports any dungeon/rooftop elevation!)
uniform float uUseGroundPlane; // 1.0 = fade/clamp above uGroundY, 0.0 = mid-air / space shot
uniform float uBeamRadius;
uniform float uOrbScale;
uniform float uImpactScale;
uniform float uInkTurb;
uniform float uEmissionPass; // 0 = base scene pass, 1 = selective Level-2 glow emission pass
uniform vec3 uBeamAxis;      // world-space unit vector from emitter -> target
uniform vec3 uEmitterLocal;
uniform vec3 uTargetLocal;
uniform vec3 uPrimaryColor;
uniform vec3 uCoreColor;
uniform vec3 uOuterAuraColor;
uniform vec3 uVoidInkColor;
`;
	function createObsidianSpireGeometry(THREE) {
		const positions = new Float32Array([
			0,
			1.85,
			0,
			.17,
			.62,
			.14,
			-.13,
			.7,
			.16,
			-.18,
			.55,
			-.13,
			.14,
			.6,
			-.17,
			.22,
			-.18,
			.16,
			-.18,
			-.12,
			.2,
			-.21,
			-.22,
			-.15,
			.18,
			-.16,
			-.18,
			.1,
			-.82,
			.08,
			-.09,
			-.78,
			.1,
			-.1,
			-.85,
			-.08,
			.09,
			-.8,
			-.09,
			0,
			-1.25,
			0
		]);
		const indices = [
			0,
			1,
			4,
			0,
			2,
			1,
			0,
			3,
			2,
			0,
			4,
			3,
			1,
			5,
			8,
			1,
			8,
			4,
			2,
			6,
			5,
			2,
			5,
			1,
			3,
			7,
			6,
			3,
			6,
			2,
			4,
			8,
			7,
			4,
			7,
			3,
			5,
			9,
			12,
			5,
			12,
			8,
			6,
			10,
			9,
			6,
			9,
			5,
			7,
			11,
			10,
			7,
			10,
			6,
			8,
			12,
			11,
			8,
			11,
			7,
			9,
			13,
			12,
			10,
			13,
			9,
			11,
			13,
			10,
			12,
			13,
			11
		];
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
		g.setIndex(indices);
		g.computeVertexNormals();
		return g;
	}
	function createWatertightRockChunkGeometry(THREE) {
		const positions = new Float32Array([
			.18,
			.54,
			.12,
			-.58,
			.34,
			.28,
			.64,
			.12,
			.34,
			.42,
			.22,
			-.46,
			-.46,
			.14,
			-.52,
			.08,
			-.26,
			.56,
			-.52,
			-.34,
			-.06,
			.46,
			-.32,
			-.18,
			-.12,
			-.44,
			-.36
		]);
		const indices = [
			0,
			1,
			5,
			0,
			5,
			2,
			0,
			2,
			3,
			0,
			3,
			4,
			0,
			4,
			1,
			1,
			6,
			5,
			5,
			6,
			8,
			5,
			8,
			7,
			5,
			7,
			2,
			2,
			7,
			3,
			3,
			7,
			8,
			3,
			8,
			4,
			4,
			8,
			6,
			4,
			6,
			1
		];
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
		g.setIndex(indices);
		g.computeVertexNormals();
		return g;
	}
	function createTectonicSlabGeometry(THREE) {
		const ringTop = [
			[
				.66,
				.52,
				.14
			],
			[
				.34,
				.7,
				-.58
			],
			[
				-.46,
				.64,
				-.44
			],
			[
				-.68,
				.4,
				.24
			],
			[
				-.18,
				.48,
				.62
			],
			[
				.48,
				.38,
				.5
			]
		];
		const ringMid = [
			[
				.96,
				-.06,
				.18
			],
			[
				.48,
				.04,
				-.86
			],
			[
				-.72,
				-.08,
				-.68
			],
			[
				-.94,
				-.04,
				.36
			],
			[
				-.26,
				.06,
				.88
			],
			[
				.68,
				-.1,
				.74
			]
		];
		const ringBot = [
			[
				.84,
				-.92,
				.14
			],
			[
				.38,
				-.88,
				-.76
			],
			[
				-.62,
				-.94,
				-.6
			],
			[
				-.82,
				-.9,
				.3
			],
			[
				-.22,
				-.88,
				.78
			],
			[
				.58,
				-.92,
				.64
			]
		];
		const verts = [
			...ringTop,
			...ringMid,
			...ringBot
		];
		const positions = new Float32Array(verts.length * 3);
		for (let i = 0; i < verts.length; i++) {
			positions[i * 3] = verts[i][0];
			positions[i * 3 + 1] = verts[i][1];
			positions[i * 3 + 2] = verts[i][2];
		}
		const indices = [
			0,
			1,
			2,
			0,
			2,
			5,
			2,
			3,
			5,
			3,
			4,
			5,
			12,
			14,
			13,
			12,
			17,
			14,
			14,
			17,
			15,
			15,
			17,
			16
		];
		const N = 6;
		for (let i = 0; i < N; i++) {
			const j = (i + 1) % N;
			indices.push(i, 6 + i, 6 + j, i, 6 + j, j);
			indices.push(6 + i, 12 + i, 12 + j, 6 + i, 12 + j, 6 + j);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
		g.setIndex(indices);
		g.computeVertexNormals();
		return g;
	}
	function createFracturedShardGeometry(THREE) {
		const verts = [
			[
				.88,
				.22,
				.12
			],
			[
				.24,
				.26,
				-.78
			],
			[
				-.72,
				.18,
				-.46
			],
			[
				-.64,
				.14,
				.52
			],
			[
				.34,
				.16,
				.68
			],
			[
				.7,
				-.24,
				.08
			],
			[
				.16,
				-.2,
				-.62
			],
			[
				-.58,
				-.26,
				-.36
			],
			[
				-.52,
				-.22,
				.42
			],
			[
				.26,
				-.24,
				.54
			]
		];
		const positions = new Float32Array(verts.length * 3);
		for (let i = 0; i < verts.length; i++) {
			positions[i * 3] = verts[i][0];
			positions[i * 3 + 1] = verts[i][1];
			positions[i * 3 + 2] = verts[i][2];
		}
		const indices = [
			0,
			1,
			2,
			0,
			2,
			3,
			0,
			3,
			4,
			5,
			7,
			6,
			5,
			8,
			7,
			5,
			9,
			8
		];
		const N = 5;
		for (let i = 0; i < N; i++) {
			const j = (i + 1) % N;
			indices.push(i, 5 + i, 5 + j, i, 5 + j, j);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
		g.setIndex(indices);
		g.computeVertexNormals();
		return g;
	}
	function createSigilDiscWithRimGeometry(THREE, rimSegs = 32) {
		const positions = [
			-1,
			0,
			-1,
			1,
			0,
			-1,
			1,
			0,
			1,
			-1,
			0,
			1
		];
		const isRim = [
			0,
			0,
			0,
			0
		];
		const indices = [
			0,
			2,
			1,
			0,
			3,
			2
		];
		const baseV = 4;
		const rRim = .9;
		const hRim = .068;
		for (let i = 0; i <= rimSegs; i++) {
			const ang = i / rimSegs * Math.PI * 2;
			const cx = Math.cos(ang) * rRim;
			const cz = Math.sin(ang) * rRim;
			positions.push(cx, -.068, cz, cx, hRim, cz);
			isRim.push(1, 1);
		}
		for (let i = 0; i < rimSegs; i++) {
			const a = baseV + i * 2;
			indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
		g.setAttribute("aIsRim", new THREE.Float32BufferAttribute(isRim, 1));
		g.setIndex(indices);
		return g;
	}
	function createContinuousTrenchRibbonGeometry(THREE, bodySegs = 120, capSegs = 8, widthSegs = 8) {
		const rows = [];
		for (let k = 0; k <= capSegs; k++) rows.push({
			zone: -1,
			param: k / capSegs * (Math.PI * .5)
		});
		for (let i = 1; i < bodySegs; i++) rows.push({
			zone: 0,
			param: i / bodySegs
		});
		for (let k = 0; k <= capSegs; k++) rows.push({
			zone: 1,
			param: k / capSegs * (Math.PI * .5)
		});
		const cols = widthSegs + 1;
		const positions = new Float32Array(rows.length * cols * 3);
		for (let r = 0; r < rows.length; r++) {
			const { zone, param } = rows[r];
			for (let c = 0; c < cols; c++) {
				const w = c / widthSegs * 2 - 1;
				const idx = (r * cols + c) * 3;
				positions[idx] = w;
				positions[idx + 1] = zone;
				positions[idx + 2] = param;
			}
		}
		const indices = [];
		for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < widthSegs; c++) {
			const a = r * cols + c;
			const b = a + cols;
			indices.push(a, b, a + 1, a + 1, b, b + 1);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
		g.setIndex(indices);
		return g;
	}
	function createSleekWindSlashGeometry(THREE, arcSegs = 16) {
		const positions = [];
		const uvs = [];
		const indices = [];
		const arcSpan = 1.15;
		for (let i = 0; i <= arcSegs; i++) {
			const u = i / arcSegs;
			const ang = (u - .5) * arcSpan;
			const taper = Math.sin(u * Math.PI);
			const rInner = 1 - .015 * taper;
			const rOuter = 1 + .048 * taper;
			const ySweep = (u - .5) * 3.1;
			positions.push(Math.cos(ang) * rInner, ySweep - .04 * taper, Math.sin(ang) * rInner, Math.cos(ang) * rOuter, ySweep + .09 * taper, Math.sin(ang) * rOuter);
			uvs.push(u, 0, u, 1);
		}
		for (let i = 0; i < arcSegs; i++) {
			const a = i * 2;
			indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
		g.setIndex(indices);
		return g;
	}
	function createCrossedPlumeGeometry(THREE, ySegs = 10) {
		const positions = [];
		const uvs = [];
		const indices = [];
		for (let plane = 0; plane < 2; plane++) {
			const baseV = positions.length / 3;
			const ang = plane * Math.PI * .5;
			const ca = Math.cos(ang), sa = Math.sin(ang);
			for (let j = 0; j <= ySegs; j++) {
				const v = j / ySegs;
				const w = .62 * (1 - v * .14);
				const bow = Math.sin(v * Math.PI) * .15;
				for (let i = 0; i <= 1; i++) {
					const u = i;
					const xLocal = (u - .5) * 2 * w;
					positions.push(xLocal * ca + bow * sa, v, xLocal * sa - bow * ca);
					uvs.push(u, v);
				}
			}
			for (let j = 0; j < ySegs; j++) {
				const a = baseV + j * 2;
				indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
			}
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
		g.setIndex(indices);
		return g;
	}
	function createBeamTubeGeometry(THREE, radialSegs, axialSegs) {
		const g = new THREE.CylinderGeometry(1, 1, 1, radialSegs, axialSegs, true);
		g.translate(0, .5, 0);
		return g;
	}
	function createHelixRibbonsGeometry(THREE, turns = 3.2, lengthSegs = 108, widthSegs = 2) {
		const positions = [];
		const uvs = [];
		const strandIds = [];
		const indices = [];
		for (let strand = 0; strand < 2; strand++) {
			const baseVertex = positions.length / 3;
			const phaseOffset = strand * Math.PI;
			for (let i = 0; i <= lengthSegs; i++) {
				const s = i / lengthSegs;
				const angle = s * turns * Math.PI * 2 + phaseOffset;
				for (let j = 0; j <= widthSegs; j++) {
					const w = j / widthSegs;
					positions.push(angle, s, w - .5);
					uvs.push(w, s);
					strandIds.push(strand);
				}
			}
			const rowStride = widthSegs + 1;
			for (let i = 0; i < lengthSegs; i++) for (let j = 0; j < widthSegs; j++) {
				const a = baseVertex + i * rowStride + j;
				const b = a + rowStride;
				indices.push(a, b, a + 1, a + 1, b, b + 1);
			}
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
		g.setAttribute("aStrand", new THREE.Float32BufferAttribute(strandIds, 1));
		g.setIndex(indices);
		return g;
	}
	function createShockCollarGeometry(THREE, radialSegs = 24) {
		const positions = [];
		const uvs = [];
		const indices = [];
		const profile = [
			{
				r: 1.56,
				y: .16
			},
			{
				r: 1.82,
				y: -.1
			},
			{
				r: 2.12,
				y: -.46
			}
		];
		for (let rIdx = 0; rIdx < profile.length; rIdx++) {
			const v = rIdx / (profile.length - 1);
			const { r, y } = profile[rIdx];
			for (let i = 0; i <= radialSegs; i++) {
				const u = i / radialSegs;
				const ang = u * Math.PI * 2;
				positions.push(Math.cos(ang) * r, y, Math.sin(ang) * r);
				uvs.push(u, v);
			}
		}
		const stride = radialSegs + 1;
		for (let rIdx = 0; rIdx < profile.length - 1; rIdx++) for (let i = 0; i < radialSegs; i++) {
			const a = rIdx * stride + i;
			const b = a + stride;
			indices.push(a, b, a + 1, a + 1, b, b + 1);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
		g.setIndex(indices);
		g.computeVertexNormals();
		return g;
	}
	function createMuzzleFunnelGeometry(THREE, radialSegs = 48, rings = 6) {
		const positions = [];
		const uvs = [];
		const indices = [];
		for (let rIdx = 0; rIdx <= rings; rIdx++) {
			const v = rIdx / rings;
			const r = .72 + Math.pow(v, .85) * 2.5;
			const y = .82 - Math.pow(v, 1.2) * 1.92;
			for (let i = 0; i <= radialSegs; i++) {
				const u = i / radialSegs;
				const ang = u * Math.PI * 2;
				positions.push(Math.cos(ang) * r, y, Math.sin(ang) * r);
				uvs.push(u, v);
			}
		}
		const stride = radialSegs + 1;
		for (let rIdx = 0; rIdx < rings; rIdx++) for (let i = 0; i < radialSegs; i++) {
			const a = rIdx * stride + i;
			const b = a + stride;
			indices.push(a, b, a + 1, a + 1, b, b + 1);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
		g.setIndex(indices);
		g.computeVertexNormals();
		return g;
	}
	function createRibbonStripGeometry(THREE, lengthSegs = 18) {
		const positions = [];
		const uvs = [];
		const indices = [];
		for (let i = 0; i <= lengthSegs; i++) {
			const u = i / lengthSegs;
			positions.push(u, -.5, 0, u, .5, 0);
			uvs.push(u, 0, u, 1);
		}
		for (let i = 0; i < lengthSegs; i++) {
			const a = i * 2;
			indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
		g.setIndex(indices);
		return g;
	}
	function createSelectiveLevel2Glow(THREE, rendererRef) {
		let width = 0;
		let height = 0;
		let disposed = false;
		const gl = rendererRef && rendererRef.getContext ? rendererRef.getContext() : null;
		const isWebGL2 = Boolean(rendererRef && rendererRef.capabilities && rendererRef.capabilities.isWebGL2);
		const rtType = Boolean(gl && (isWebGL2 ? gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float") : gl.getExtension("OES_texture_half_float") && gl.getExtension("OES_texture_half_float_linear") && gl.getExtension("EXT_color_buffer_half_float"))) ? THREE.HalfFloatType : THREE.UnsignedByteType;
		const lastRenderStats = {
			baseCalls: 0,
			baseTriangles: 0,
			totalCalls: 0,
			totalTriangles: 0
		};
		const makeRT = (w, h, depth) => {
			const rt = new THREE.WebGLRenderTarget(w, h, {
				type: rtType,
				depthBuffer: depth,
				stencilBuffer: false,
				minFilter: THREE.LinearFilter,
				magFilter: THREE.LinearFilter
			});
			rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
			return rt;
		};
		const baseRT = makeRT(2, 2, true);
		const emitRT = makeRT(2, 2, true);
		const blurs = [
			[makeRT(2, 2, false), makeRT(2, 2, false)],
			[makeRT(2, 2, false), makeRT(2, 2, false)],
			[makeRT(2, 2, false), makeRT(2, 2, false)]
		];
		const screenScene = new THREE.Scene();
		const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
		const quadGeo = new THREE.PlaneGeometry(2, 2);
		const quad = new THREE.Mesh(quadGeo);
		quad.frustumCulled = false;
		screenScene.add(quad);
		const screenVS = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
		const extractBlurHMat = new THREE.ShaderMaterial({
			depthTest: false,
			depthWrite: false,
			uniforms: {
				source: { value: emitRT.texture },
				stepSize: { value: new THREE.Vector2() }
			},
			vertexShader: screenVS,
			fragmentShader: `
      uniform sampler2D source;
      uniform vec2 stepSize;
      varying vec2 vUv;
      vec3 sampleExtract(vec2 uv) {
        vec3 c = texture2D(source, uv).rgb;
        if (!(c.r >= 0.0 && c.r < 65000.0)) c.r = 0.0;
        if (!(c.g >= 0.0 && c.g < 65000.0)) c.g = 0.0;
        if (!(c.b >= 0.0 && c.b < 65000.0)) c.b = 0.0;
        c = min(c, vec3(12.0));
        float l = max(c.r, max(c.g, c.b));
        return c * smoothstep(0.12, 0.55, l);
      }
      void main() {
        vec3 c = sampleExtract(vUv) * 0.227027;
        c += (sampleExtract(vUv + stepSize * 1.384615) + sampleExtract(vUv - stepSize * 1.384615)) * 0.316216;
        c += (sampleExtract(vUv + stepSize * 3.230769) + sampleExtract(vUv - stepSize * 3.230769)) * 0.070270;
        gl_FragColor = vec4(c, 1.0);
      }
    `
		});
		const blurMat = new THREE.ShaderMaterial({
			depthTest: false,
			depthWrite: false,
			uniforms: {
				source: { value: null },
				stepSize: { value: new THREE.Vector2() }
			},
			vertexShader: screenVS,
			fragmentShader: `
      uniform sampler2D source;
      uniform vec2 stepSize;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(source, vUv).rgb * 0.227027;
        c += (texture2D(source, vUv + stepSize * 1.384615).rgb + texture2D(source, vUv - stepSize * 1.384615).rgb) * 0.316216;
        c += (texture2D(source, vUv + stepSize * 3.230769).rgb + texture2D(source, vUv - stepSize * 3.230769).rgb) * 0.070270;
        gl_FragColor = vec4(c, 1.0);
      }
    `
		});
		const wideBlurMat = new THREE.ShaderMaterial({
			depthTest: false,
			depthWrite: false,
			uniforms: {
				source: { value: null },
				stepSize: { value: new THREE.Vector2() }
			},
			vertexShader: screenVS,
			fragmentShader: `
      uniform sampler2D source;
      uniform vec2 stepSize;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(source, vUv).rgb * 0.196482;
        c += (texture2D(source, vUv + stepSize * 1.407333).rgb + texture2D(source, vUv - stepSize * 1.407333).rgb) * 0.296907;
        c += (texture2D(source, vUv + stepSize * 3.294215).rgb + texture2D(source, vUv - stepSize * 3.294215).rgb) * 0.094470;
        c += (texture2D(source, vUv + stepSize * 5.201000).rgb + texture2D(source, vUv - stepSize * 5.201000).rgb) * 0.010381;
        gl_FragColor = vec4(c, 1.0);
      }
    `
		});
		const compositeMat = new THREE.ShaderMaterial({
			depthTest: false,
			depthWrite: false,
			uniforms: {
				baseImage: { value: baseRT.texture },
				tightGlow: { value: blurs[0][1].texture },
				mediumGlow: { value: blurs[1][1].texture },
				wideGlow: { value: blurs[2][1].texture },
				weights: { value: new THREE.Vector3(.6, .24, .08) }
			},
			vertexShader: screenVS,
			fragmentShader: `
      uniform sampler2D baseImage, tightGlow, mediumGlow, wideGlow;
      uniform vec3 weights;
      varying vec2 vUv;
      void main() {
        vec3 baseCol = texture2D(baseImage, vUv).rgb;
        vec3 glowCol = texture2D(tightGlow, vUv).rgb * weights.x
                     + texture2D(mediumGlow, vUv).rgb * weights.y
                     + texture2D(wideGlow, vUv).rgb * weights.z;
        vec3 c = baseCol + glowCol;
        float peak = max(c.r, max(c.g, c.b));
        if (peak > 1.22) {
          float mapped = 1.22 + (peak - 1.22) / (1.0 + (peak - 1.22) * 0.90);
          c *= mapped / peak;
        }
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }
    `
		});
		const blackMat = new THREE.MeshBasicMaterial({
			color: 0,
			side: THREE.DoubleSide
		});
		const blackBg = new THREE.Color(0);
		const sizeScratch = new THREE.Vector2();
		const vpScratch = new THREE.Vector4();
		const scScratch = new THREE.Vector4();
		const frustumScratch = new THREE.Frustum();
		const projScreenScratch = new THREE.Matrix4();
		const camWorldPosScratch = new THREE.Vector3();
		const propSphereScratch = new THREE.Sphere();
		const savedObjects = [];
		const activeBeamsScratch = [];
		const culledBeamsScratch = [];
		const effectOwnedSet = /* @__PURE__ */ new Set();
		let curMaxGlow = 0;
		let curFrameId = -1;
		let savedCount = 0;
		let maxBeamCamDist = Infinity;
		function isInScene(obj, scene) {
			let cur = obj;
			while (cur) {
				if (cur === scene) return true;
				cur = cur.parent;
			}
			return false;
		}
		function collectHook(hook, scene) {
			if (!hook || !hook.isVisible() || !isInScene(hook.group, scene)) return;
			hook.syncWorldUniforms(curFrameId);
			const sph = hook.getBoundingSphere();
			if (sph && !frustumScratch.intersectsSphere(sph)) {
				culledBeamsScratch.push(hook);
				return;
			}
			activeBeamsScratch.push(hook);
			if (sph) {
				const farDist = camWorldPosScratch.distanceTo(sph.center) + sph.radius;
				if (farDist > maxBeamCamDist) maxBeamCamDist = farDist;
			} else maxBeamCamDist = Infinity;
			const g = hook.getGlowIntensity();
			if (g > curMaxGlow) curMaxGlow = g;
		}
		function addOwnedCb(o) {
			effectOwnedSet.add(o);
		}
		function isOpaqueMaterial(mat) {
			if (!mat) return false;
			if (Array.isArray(mat)) return mat.length > 0 && mat.every((m) => m && !m.transparent);
			return !mat.transparent;
		}
		function maskSceneForEmitCb(obj) {
			if (!obj.visible) return;
			if (effectOwnedSet.has(obj)) {
				if (obj.userData && obj.userData.dabSkipEmit) {
					const rec = savedObjects[savedCount] || (savedObjects[savedCount] = {});
					savedCount++;
					rec.obj = obj;
					rec.visible = obj.visible;
					rec.material = obj.material;
					obj.visible = false;
				}
				return;
			}
			if (obj.isMesh || obj.isLine || obj.isLineSegments || obj.isPoints || obj.isSprite) {
				const rec = savedObjects[savedCount] || (savedObjects[savedCount] = {});
				savedCount++;
				rec.obj = obj;
				rec.visible = obj.visible;
				rec.material = obj.material;
				if (obj.isMesh && isOpaqueMaterial(obj.material) && !obj.userData?.noGlowOcclude) {
					if (maxBeamCamDist < Infinity && obj.geometry && !obj.isInstancedMesh && !obj.isSkinnedMesh) {
						if (obj.geometry.boundingSphere === null) obj.geometry.computeBoundingSphere();
						const bs = obj.geometry.boundingSphere;
						if (bs) {
							propSphereScratch.copy(bs).applyMatrix4(obj.matrixWorld);
							if (!frustumScratch.intersectsSphere(propSphereScratch) || camWorldPosScratch.distanceTo(propSphereScratch.center) - propSphereScratch.radius > maxBeamCamDist) {
								obj.visible = false;
								return;
							}
						}
					}
					obj.material = blackMat;
				} else obj.visible = false;
			}
		}
		function ensureSize(renderer) {
			renderer.getDrawingBufferSize(sizeScratch);
			const w = Math.max(2, Math.floor(sizeScratch.x));
			const h = Math.max(2, Math.floor(sizeScratch.y));
			if (w === width && h === height) return;
			width = w;
			height = h;
			baseRT.setSize(w, h);
			const w2 = Math.max(2, Math.floor(w / 2));
			const h2 = Math.max(2, Math.floor(h / 2));
			emitRT.setSize(w2, h2);
			const scales = [
				2,
				4,
				8
			];
			for (let i = 0; i < 3; i++) {
				const bw = Math.max(2, Math.floor(w / scales[i]));
				const bh = Math.max(2, Math.floor(h / scales[i]));
				blurs[i][0].setSize(bw, bh);
				blurs[i][1].setSize(bw, bh);
			}
		}
		function runPass(renderer, mat, rt) {
			quad.material = mat;
			renderer.setRenderTarget(rt);
			renderer.render(screenScene, screenCamera);
			lastRenderStats.totalCalls += renderer.info.render.calls;
			lastRenderStats.totalTriangles += renderer.info.render.triangles;
		}
		let postWarmed = false;
		async function prewarmPipeline(renderer, scene, camera, beamHook) {
			if (disposed) return;
			ensureSize(renderer);
			const prevTarget = renderer.getRenderTarget();
			const prevAuto = renderer.autoClear;
			const prevScissor = renderer.getScissorTest();
			try {
				if (!postWarmed) {
					postWarmed = true;
					extractBlurHMat.uniforms.source.value = emitRT.texture;
					blurMat.uniforms.source.value = blurs[0][0].texture;
					wideBlurMat.uniforms.source.value = blurs[1][1].texture;
					const passes = [
						[extractBlurHMat, blurs[0][0]],
						[blurMat, blurs[0][1]],
						[wideBlurMat, blurs[2][0]],
						[compositeMat, prevTarget]
					];
					for (const [mat, rt] of passes) {
						let passPromise = null;
						try {
							quad.material = mat;
							renderer.setScissorTest(false);
							renderer.setRenderTarget(rt);
							if (typeof renderer.compileAsync === "function") passPromise = renderer.compileAsync(screenScene, screenCamera);
							else renderer.compile(screenScene, screenCamera);
						} finally {
							renderer.setRenderTarget(prevTarget);
							renderer.autoClear = prevAuto;
							renderer.setScissorTest(prevScissor);
						}
						if (passPromise) await passPromise;
						if (disposed) return;
					}
				}
				if (beamHook && beamHook.group) {
					const wasGroupVis = beamHook.group.visible;
					let compilePromise = null;
					try {
						beamHook.group.visible = true;
						beamHook.setAllMeshesVisible(true);
						beamHook.setEmissionPass(0);
						renderer.setScissorTest(false);
						renderer.setRenderTarget(baseRT);
						if (typeof renderer.compileAsync === "function") compilePromise = renderer.compileAsync(beamHook.group, camera, scene || beamHook.group);
						else renderer.compile(beamHook.group, camera, scene || beamHook.group);
					} finally {
						beamHook.restoreGating();
						beamHook.group.visible = wasGroupVis;
						renderer.setRenderTarget(prevTarget);
						renderer.autoClear = prevAuto;
						renderer.setScissorTest(prevScissor);
					}
					if (compilePromise) await compilePromise;
				}
			} finally {
				renderer.setRenderTarget(prevTarget);
				renderer.autoClear = prevAuto;
				renderer.setScissorTest(prevScissor);
			}
		}
		function render(renderer, scene, camera, fallbackGroup, fallbackGlowIntensity, fallbackEmissionUniform, fallbackVisible, ownersSet) {
			if (disposed) return lastRenderStats;
			lastRenderStats.baseCalls = 0;
			lastRenderStats.baseTriangles = 0;
			lastRenderStats.totalCalls = 0;
			lastRenderStats.totalTriangles = 0;
			camera.updateMatrixWorld();
			camWorldPosScratch.setFromMatrixPosition(camera.matrixWorld);
			projScreenScratch.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
			frustumScratch.setFromProjectionMatrix(projScreenScratch);
			activeBeamsScratch.length = 0;
			culledBeamsScratch.length = 0;
			curMaxGlow = 0;
			maxBeamCamDist = 0;
			curFrameId = renderer.info ? renderer.info.render.frame : -1;
			if (ownersSet && ownersSet.size > 0) for (const hook of ownersSet) collectHook(hook, scene);
			if (activeBeamsScratch.length === 0) maxBeamCamDist = Infinity;
			for (let i = 0; i < culledBeamsScratch.length; i++) culledBeamsScratch[i].root.visible = false;
			const useFallback = activeBeamsScratch.length === 0 && culledBeamsScratch.length === 0 && fallbackVisible;
			if (useFallback) curMaxGlow = fallbackGlowIntensity;
			try {
				if (curMaxGlow <= .001 || activeBeamsScratch.length === 0 && !useFallback) {
					if (fallbackEmissionUniform) fallbackEmissionUniform.value = 0;
					for (let i = 0; i < activeBeamsScratch.length; i++) activeBeamsScratch[i].setEmissionPass(0);
					renderer.render(scene, camera);
					lastRenderStats.baseCalls = renderer.info.render.calls;
					lastRenderStats.baseTriangles = renderer.info.render.triangles;
					lastRenderStats.totalCalls = lastRenderStats.baseCalls;
					lastRenderStats.totalTriangles = lastRenderStats.baseTriangles;
					return lastRenderStats;
				}
				ensureSize(renderer);
				const prevTarget = renderer.getRenderTarget();
				const prevAuto = renderer.autoClear;
				const prevScissor = renderer.getScissorTest();
				const prevBg = scene.background;
				const prevToneMapping = renderer.toneMapping;
				const prevColorSpace = renderer.outputColorSpace;
				const prevShadowEnabled = renderer.shadowMap ? renderer.shadowMap.enabled : false;
				renderer.getViewport(vpScratch);
				renderer.getScissor(scScratch);
				effectOwnedSet.clear();
				for (let i = 0; i < activeBeamsScratch.length; i++) {
					const meshes = activeBeamsScratch[i].meshes;
					for (let j = 0; j < meshes.length; j++) effectOwnedSet.add(meshes[j]);
				}
				if (useFallback && fallbackGroup) fallbackGroup.traverse(addOwnedCb);
				savedCount = 0;
				try {
					renderer.setScissorTest(false);
					renderer.autoClear = true;
					for (let i = 0; i < activeBeamsScratch.length; i++) activeBeamsScratch[i].setEmissionPass(0);
					if (fallbackEmissionUniform) fallbackEmissionUniform.value = 0;
					renderer.setRenderTarget(baseRT);
					renderer.render(scene, camera);
					lastRenderStats.baseCalls = renderer.info.render.calls;
					lastRenderStats.baseTriangles = renderer.info.render.triangles;
					lastRenderStats.totalCalls += lastRenderStats.baseCalls;
					lastRenderStats.totalTriangles += lastRenderStats.baseTriangles;
					if (renderer.shadowMap) renderer.shadowMap.enabled = false;
					scene.background = blackBg;
					scene.traverse(maskSceneForEmitCb);
					for (let i = 0; i < activeBeamsScratch.length; i++) activeBeamsScratch[i].setEmissionPass(1);
					if (fallbackEmissionUniform) fallbackEmissionUniform.value = 1;
					renderer.setRenderTarget(emitRT);
					renderer.render(scene, camera);
					lastRenderStats.totalCalls += renderer.info.render.calls;
					lastRenderStats.totalTriangles += renderer.info.render.triangles;
					scene.background = prevBg;
					for (let i = 0; i < savedCount; i++) {
						const rec = savedObjects[i];
						rec.obj.visible = rec.visible;
						rec.obj.material = rec.material;
					}
					savedCount = 0;
					for (let i = 0; i < activeBeamsScratch.length; i++) activeBeamsScratch[i].setEmissionPass(0);
					if (fallbackEmissionUniform) fallbackEmissionUniform.value = 0;
					extractBlurHMat.uniforms.source.value = emitRT.texture;
					extractBlurHMat.uniforms.stepSize.value.set(1 / blurs[0][0].width, 0);
					runPass(renderer, extractBlurHMat, blurs[0][0]);
					blurMat.uniforms.source.value = blurs[0][0].texture;
					blurMat.uniforms.stepSize.value.set(0, 1 / blurs[0][1].height);
					runPass(renderer, blurMat, blurs[0][1]);
					blurMat.uniforms.source.value = blurs[0][1].texture;
					blurMat.uniforms.stepSize.value.set(1 / blurs[1][0].width, 0);
					runPass(renderer, blurMat, blurs[1][0]);
					blurMat.uniforms.source.value = blurs[1][0].texture;
					blurMat.uniforms.stepSize.value.set(0, 1 / blurs[1][1].height);
					runPass(renderer, blurMat, blurs[1][1]);
					wideBlurMat.uniforms.source.value = blurs[1][1].texture;
					wideBlurMat.uniforms.stepSize.value.set(1 / blurs[2][0].width, 0);
					runPass(renderer, wideBlurMat, blurs[2][0]);
					wideBlurMat.uniforms.source.value = blurs[2][0].texture;
					wideBlurMat.uniforms.stepSize.value.set(0, 1 / blurs[2][1].height);
					runPass(renderer, wideBlurMat, blurs[2][1]);
					compositeMat.uniforms.weights.value.set(.6 * curMaxGlow, .24 * curMaxGlow, .08 * curMaxGlow);
					quad.material = compositeMat;
					renderer.toneMapping = THREE.NoToneMapping;
					renderer.setRenderTarget(prevTarget);
					renderer.setViewport(vpScratch);
					renderer.setScissor(scScratch);
					renderer.setScissorTest(prevScissor);
					renderer.render(screenScene, screenCamera);
					lastRenderStats.totalCalls += renderer.info.render.calls;
					lastRenderStats.totalTriangles += renderer.info.render.triangles;
				} finally {
					if (savedCount > 0) {
						scene.background = prevBg;
						for (let i = 0; i < savedCount; i++) {
							const rec = savedObjects[i];
							rec.obj.visible = rec.visible;
							rec.obj.material = rec.material;
						}
						savedCount = 0;
					}
					for (let i = 0; i < activeBeamsScratch.length; i++) activeBeamsScratch[i].setEmissionPass(0);
					if (fallbackEmissionUniform) fallbackEmissionUniform.value = 0;
					if (renderer.shadowMap) renderer.shadowMap.enabled = prevShadowEnabled;
					renderer.toneMapping = prevToneMapping;
					renderer.outputColorSpace = prevColorSpace;
					renderer.setRenderTarget(prevTarget);
					renderer.setViewport(vpScratch);
					renderer.setScissor(scScratch);
					renderer.setScissorTest(prevScissor);
					renderer.autoClear = prevAuto;
					effectOwnedSet.clear();
				}
			} finally {
				for (let i = 0; i < culledBeamsScratch.length; i++) culledBeamsScratch[i].root.visible = true;
				culledBeamsScratch.length = 0;
				activeBeamsScratch.length = 0;
			}
			return lastRenderStats;
		}
		function dispose() {
			if (disposed) return;
			disposed = true;
			savedObjects.length = 0;
			activeBeamsScratch.length = 0;
			culledBeamsScratch.length = 0;
			effectOwnedSet.clear();
			baseRT.dispose();
			emitRT.dispose();
			for (const [h, v] of blurs) {
				h.dispose();
				v.dispose();
			}
			quadGeo.dispose();
			extractBlurHMat.dispose();
			blurMat.dispose();
			wideBlurMat.dispose();
			compositeMat.dispose();
			blackMat.dispose();
		}
		return {
			render,
			prewarm: prewarmPipeline,
			dispose,
			getLastStats: () => ({ ...lastRenderStats })
		};
	}
	const sharedGlowPipelines = /* @__PURE__ */ new WeakMap();
	const activeBeamHooks = /* @__PURE__ */ new Set();
	function readVec3Like(src, targetArr) {
		if (!src) return;
		if (typeof src.x === "number") {
			targetArr[0] = src.x;
			targetArr[1] = src.y;
			targetArr[2] = src.z;
		} else if (Array.isArray(src) || ArrayBuffer.isView(src)) {
			targetArr[0] = Number(src[0]) || 0;
			targetArr[1] = Number(src[1]) || 0;
			targetArr[2] = Number(src[2]) || 0;
		}
	}
	function createDarkAnnihilationBeamCore(threeOrOptions = three, maybeOptions) {
		const isThreeNamespace = Boolean(threeOrOptions && typeof threeOrOptions.Group === "function" && typeof threeOrOptions.ShaderMaterial === "function");
		const THREE = isThreeNamespace ? threeOrOptions : three;
		const userOptions = (isThreeNamespace ? maybeOptions : threeOrOptions) || {};
		const settings = {
			...DARK_ANNIHILATION_BEAM_DEFAULTS,
			...userOptions,
			emitterPos: [...DARK_ANNIHILATION_BEAM_DEFAULTS.emitterPos],
			targetPos: [...DARK_ANNIHILATION_BEAM_DEFAULTS.targetPos],
			impactNormal: [...DARK_ANNIHILATION_BEAM_DEFAULTS.impactNormal]
		};
		readVec3Like(userOptions.emitterPos, settings.emitterPos);
		readVec3Like(userOptions.targetPos, settings.targetPos);
		readVec3Like(userOptions.impactNormal, settings.impactNormal);
		const goalEmitter = [...settings.emitterPos];
		const goalTarget = [...settings.targetPos];
		const rand = mulberry32(settings.seed);
		const group = new THREE.Group();
		group.name = "dark-annihilation-beam";
		const root = new THREE.Group();
		root.name = "dab-root";
		group.add(root);
		const emitterGroup = new THREE.Group();
		emitterGroup.name = "dab-emitter";
		root.add(emitterGroup);
		const beamGroup = new THREE.Group();
		beamGroup.name = "dab-beam";
		root.add(beamGroup);
		const impactGroup = new THREE.Group();
		impactGroup.name = "dab-impact";
		root.add(impactGroup);
		const disposables = [];
		const layers = /* @__PURE__ */ new Map();
		const instancedEntries = [];
		const sharedTex = acquireSharedTextures(THREE);
		const trackGeo = (g) => {
			disposables.push(g);
			return g;
		};
		const trackMat = (m) => {
			disposables.push(m);
			return m;
		};
		function registerLayer(id, obj) {
			obj.name = "dab-" + id;
			obj.frustumCulled = false;
			if (!layers.has(id)) layers.set(id, []);
			layers.get(id).push(obj);
			return obj;
		}
		const vEmitter = new THREE.Vector3();
		const vTarget = new THREE.Vector3();
		const vImpactNormal = new THREE.Vector3(0, 1, 0);
		const vDir = new THREE.Vector3();
		const vUp = new THREE.Vector3(0, 1, 0);
		const qBeam = new THREE.Quaternion();
		const qImpact = new THREE.Quaternion();
		const vScratchWorldTarget = new THREE.Vector3();
		const vScratchLocal = new THREE.Vector3();
		const vBasisT = new THREE.Vector3();
		const vBasisN = new THREE.Vector3();
		const vBasisB = new THREE.Vector3();
		const mScratchInv = new THREE.Matrix4();
		const nScratchMat = new THREE.Matrix3();
		const worldBoundsSphere = new THREE.Sphere();
		const vBoundsMin = new THREE.Vector3();
		const vBoundsMax = new THREE.Vector3();
		const vBoundsCenter = new THREE.Vector3();
		const vBoundsScale = new THREE.Vector3();
		const trailMin = [
			settings.targetPos[0],
			settings.targetPos[1],
			settings.targetPos[2]
		];
		const trailMax = [
			settings.targetPos[0],
			settings.targetPos[1],
			settings.targetPos[2]
		];
		const TRAIL_N = 128;
		let trailDt = .055;
		const trailTexData = /* @__PURE__ */ new Float32Array(512);
		const trailTex = new THREE.DataTexture(trailTexData, TRAIL_N, 1, THREE.RGBAFormat, THREE.FloatType);
		trailTex.minFilter = THREE.NearestFilter;
		trailTex.magFilter = THREE.NearestFilter;
		trailTex.wrapS = THREE.ClampToEdgeWrapping;
		trailTex.wrapT = THREE.ClampToEdgeWrapping;
		trailTex.generateMipmaps = false;
		trailTex.flipY = false;
		trailTex.colorSpace = THREE.NoColorSpace;
		disposables.push(trailTex);
		const u = {
			uTime: { value: 0 },
			uCharge: { value: 0 },
			uCompress: { value: 0 },
			uExtend: { value: 0 },
			uBeamActive: { value: 0 },
			uImpactActive: { value: 0 },
			uOutro: { value: 0 },
			uSustainEnd: { value: 6 },
			uOutroTime: { value: 0 },
			uBeamLength: { value: 24 },
			uLenScale: { value: 2 },
			uGroundY: { value: .04 },
			uUseGroundPlane: { value: 1 },
			uBeamRadius: { value: settings.beamRadius },
			uOrbScale: { value: settings.orbScale },
			uImpactScale: { value: settings.impactScale },
			uInkTurb: { value: settings.inkTurbulence },
			uEmissionPass: { value: 0 },
			uNoiseTex: { value: sharedTex.noiseTex },
			uBeamAxis: { value: new THREE.Vector3(1, 0, 0) },
			uEmitterLocal: { value: new THREE.Vector3().fromArray(settings.emitterPos) },
			uTargetLocal: { value: new THREE.Vector3().fromArray(settings.targetPos) },
			uPrimaryColor: { value: new THREE.Color(settings.primaryColor) },
			uCoreColor: { value: new THREE.Color(settings.coreColor) },
			uOuterAuraColor: { value: new THREE.Color(settings.outerAuraColor) },
			uVoidInkColor: { value: new THREE.Color(settings.voidInkColor) }
		};
		const rockU = {
			...u,
			uTrailTex: { value: trailTex },
			uTrailHead: { value: 0 },
			uTrailDt: { value: .055 },
			uImpactBasis: { value: new THREE.Matrix3() },
			uRockScale: { value: settings.rockScale },
			uVoronoiTex: { value: sharedTex.voronoiTex }
		};
		let lastSyncFrame = -2;
		function syncWorldUniforms(frameId = -1) {
			if (frameId >= 0 && frameId === lastSyncFrame) return;
			if (frameId >= 0) lastSyncFrame = frameId;
			beamGroup.updateWorldMatrix(true, false);
			u.uBeamAxis.value.set(0, 1, 0).transformDirection(beamGroup.matrixWorld).normalize();
			if (settings.groundY === false) u.uUseGroundPlane.value = 0;
			else if (typeof settings.groundY === "number" && Number.isFinite(settings.groundY)) {
				u.uUseGroundPlane.value = 1;
				u.uGroundY.value = settings.groundY;
			} else {
				impactGroup.updateWorldMatrix(true, false);
				vScratchWorldTarget.setFromMatrixPosition(impactGroup.matrixWorld);
				u.uUseGroundPlane.value = 1;
				u.uGroundY.value = vScratchWorldTarget.y - .04;
			}
		}
		function onBeforeRenderSync(renderer) {
			syncWorldUniforms(renderer && renderer.info ? renderer.info.render.frame : -1);
		}
		function getBoundingSphere() {
			const ep = settings.emitterPos;
			const tp = settings.targetPos;
			vBoundsMin.set(Math.min(ep[0], tp[0], trailMin[0]), Math.min(ep[1], tp[1], trailMin[1]), Math.min(ep[2], tp[2], trailMin[2]));
			vBoundsMax.set(Math.max(ep[0], tp[0], trailMax[0]), Math.max(ep[1], tp[1], trailMax[1]), Math.max(ep[2], tp[2], trailMax[2]));
			vBoundsCenter.addVectors(vBoundsMin, vBoundsMax).multiplyScalar(.5);
			const halfDiag = vBoundsMin.distanceTo(vBoundsMax) * .5;
			const margin = (7.2 + (Number(settings.rockScale) || 1) * 1.6) * clamp(settings.beamRadius, .4, 2.2);
			root.updateWorldMatrix(true, false);
			vBoundsCenter.applyMatrix4(root.matrixWorld);
			vBoundsScale.setFromMatrixScale(root.matrixWorld);
			const maxS = Math.max(Math.abs(vBoundsScale.x), Math.abs(vBoundsScale.y), Math.abs(vBoundsScale.z));
			worldBoundsSphere.set(vBoundsCenter, (halfDiag + margin) * maxS);
			return worldBoundsSphere;
		}
		function syncPlacement() {
			vEmitter.fromArray(settings.emitterPos);
			vTarget.fromArray(settings.targetPos);
			vDir.subVectors(vTarget, vEmitter);
			const len = Math.max(.5, vDir.length());
			vDir.divideScalar(len);
			qBeam.setFromUnitVectors(vUp, vDir);
			vImpactNormal.fromArray(settings.impactNormal);
			if (vImpactNormal.lengthSq() < 1e-6) vImpactNormal.set(0, 1, 0);
			else vImpactNormal.normalize();
			qImpact.setFromUnitVectors(vUp, vImpactNormal);
			vBasisT.set(1, 0, 0).applyQuaternion(qImpact);
			vBasisN.set(0, 1, 0).applyQuaternion(qImpact);
			vBasisB.set(0, 0, 1).applyQuaternion(qImpact);
			rockU.uImpactBasis.value.set(vBasisT.x, vBasisN.x, vBasisB.x, vBasisT.y, vBasisN.y, vBasisB.y, vBasisT.z, vBasisN.z, vBasisB.z);
			emitterGroup.position.copy(vEmitter);
			beamGroup.position.copy(vEmitter);
			beamGroup.quaternion.copy(qBeam);
			impactGroup.position.copy(vTarget);
			impactGroup.quaternion.copy(qImpact);
			u.uBeamLength.value = len;
			u.uLenScale.value = clamp(len / 12, .35, 5);
			u.uEmitterLocal.value.copy(vEmitter);
			u.uTargetLocal.value.copy(vTarget);
			root.scale.setScalar(settings.scale);
			lastSyncFrame = -2;
			syncWorldUniforms(-1);
		}
		syncPlacement();
		function makeShaderMat(vsBody, fsBody, opts = {}) {
			const fsWithCS = fsBody.replace(/\}\s*$/, "\n#include <colorspace_fragment>\n}");
			const usesDeriv = /\b(dFdx|dFdy|fwidth)\b/.test(fsBody);
			const matOpts = {
				uniforms: opts.rockUniforms ? rockU : u,
				vertexShader: GLSL_SHARED_UNIFORMS + buildVertHelpers(vsBody) + vsBody,
				fragmentShader: GLSL_SHARED_UNIFORMS + buildFragHelpers(fsWithCS) + fsWithCS,
				transparent: opts.transparent ?? true,
				depthWrite: opts.depthWrite ?? false,
				depthTest: opts.depthTest ?? true,
				side: opts.side ?? THREE.FrontSide,
				blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
				toneMapped: false
			};
			if (usesDeriv) matOpts.extensions = { derivatives: true };
			const m = new THREE.ShaderMaterial(matOpts);
			return trackMat(m);
		}
		function makeInstancedGeo(baseGeo, maxCount, fixedCount = false) {
			const g = new THREE.InstancedBufferGeometry();
			g.setIndex(baseGeo.index);
			for (const k of Object.keys(baseGeo.attributes)) g.setAttribute(k, baseGeo.attributes[k]);
			const seeds = new Float32Array(maxCount * 4);
			for (let i = 0; i < seeds.length; i++) seeds[i] = rand();
			g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 4));
			g.instanceCount = maxCount;
			baseGeo.dispose();
			trackGeo(g);
			instancedEntries.push({
				geo: g,
				maxCount,
				fixedCount
			});
			return g;
		}
		{
			const geo = trackGeo(new THREE.SphereGeometry(1, 32, 24));
			const mat = makeShaderMat(`
      varying vec3 vUnit;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 unit = normalize(position);
        float boil = fbm3(unit * 3.0 + vec3(uTime * 1.5, -uTime * 2.2, uTime * 0.9));
        float fine = vnoise3(unit * 7.2 - vec3(uTime * 3.6, uTime * 2.6, 0.0));
        float chargeGrow = sm(0.0, 0.32, uTime) * (0.76 + 0.56 * sm(0.14, 1.58, uTime));
        float heartbeat = 1.0 + 0.06 * sin(uTime * 14.0) * uCharge;
        float squeeze = mix(1.0, 0.72, uCompress);
        float fireRecoil = 1.0 + 0.18 * sm(1.97, 2.06, uTime) * (1.0 - sm(2.06, 2.38, uTime))
                         + 0.08 * uBeamActive * (0.5 + 0.5 * sin(uTime * 26.0));
        float outroCollapse = 1.0 - sm(6.56, 6.95, uOutroTime);
        float radius = (1.32 * chargeGrow * heartbeat * squeeze * fireRecoil) * outroCollapse;
        float disp = (boil - 0.5) * 0.22 * uInkTurb + (fine - 0.5) * 0.07;
        vec3 displaced = unit * max(0.001, radius * (1.0 + disp * (0.62 + 0.44 * uBeamActive)));
        vUnit = unit;
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * unit);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec3 vUnit;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = sm(0.0, 0.12, uTime) * (1.0 - sm(6.62, 6.96, uOutroTime));
        if (vis <= 0.04) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndv = clamp(dot(N, V), 0.0, 1.0);

        float eventHorizon = pow(1.0 - ndv, 4.4);
        float tightCorona  = pow(1.0 - ndv, 7.5);

        float swirl = fbm3(vUnit * 3.6 + vec3(-uTime * 2.1, uTime * 2.8, uTime * 1.3));
        float ridge1 = abs(fbm3(vUnit * 7.4 + vec3(uTime * 1.9, -uTime * 2.6, 2.3)) - 0.5);
        float pocketMask = sm(0.52, 0.72, swirl);
        float pressure = sm(0.75, 2.0, uTime) * 0.78 + uCompress * 0.95 + uBeamActive * 0.68;
        float crackOuter = (1.0 - sm(0.006, 0.023 + uCompress * 0.011, ridge1)) * pocketMask * pressure;
        float crackCore  = (1.0 - sm(0.002, 0.009, ridge1)) * pocketMask * pressure;

        float nozzle = sm(0.56, 0.94, dot(N, uBeamAxis)) * (uCompress * 0.82 + uBeamActive * 1.10) * (1.0 - sm(6.02, 6.32, uOutroTime));

        vec3 rimCol = mix(uPrimaryColor * 1.48, uOuterAuraColor, 0.18);
        vec3 col = uVoidInkColor * (0.55 + 0.45 * swirl);
        col += rimCol * (eventHorizon * (1.20 + 0.68 * uCharge + 0.58 * uBeamActive));
        col += uCoreColor * tightCorona * (0.72 + 0.65 * uCompress);
        col += uPrimaryColor * 1.58 * crackOuter + uCoreColor * 1.18 * crackCore;
        col = mix(col, mix(uPrimaryColor * 1.35, uCoreColor * 1.15, sm(0.68, 0.95, dot(N, uBeamAxis))), clamp(nozzle, 0.0, 0.96));

        float erode = sm(6.58, 6.95, uOutroTime) * 1.15;
        if (swirl < erode) discard;
        float erodeEdge = (1.0 - sm(erode, erode + 0.065, swirl)) * step(6.58, uOutroTime);
        col += uPrimaryColor * erodeEdge * 0.90;

        if (uEmissionPass > 0.5) {
          vec3 emit = rimCol * (pow(1.0 - ndv, 4.8) * (0.98 + 0.48 * uCharge + 0.48 * uBeamActive))
                    + uCoreColor * tightCorona * 0.68
                    + uPrimaryColor * crackOuter * 0.98 + uCoreColor * crackCore * 0.88
                    + mix(uPrimaryColor, uCoreColor, 0.65) * nozzle * 0.94
                    + uPrimaryColor * erodeEdge * 0.65;
          gl_FragColor = vec4(emit, vis);
        } else {
          gl_FragColor = vec4(col, vis);
        }
      }
    `, {
				transparent: true,
				depthWrite: true,
				side: THREE.FrontSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 5;
			mesh.onBeforeRender = onBeforeRenderSync;
			emitterGroup.add(registerLayer("singularity-core", mesh));
		}
		{
			const geo = trackGeo(new THREE.PlaneGeometry(7.6, 7.6, 1, 1));
			const mat = makeShaderMat(`
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv * 2.0 - 1.0;
        float grow = sm(0.04, 0.52, uTime);
        float squeeze = mix(1.0, 0.72, uCompress);
        float fireFlare = 1.0 + 0.18 * sm(1.98, 2.15, uTime) * (1.0 - sm(2.15, 2.65, uTime)) + 0.06 * uBeamActive;
        float outroShrink = 1.0 - sm(6.50, 6.84, uOutroTime);
        float s = grow * squeeze * fireFlare * outroShrink;
        vec3 p = position * s;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = sm(0.04, 0.35, uTime) * (1.0 - sm(6.50, 6.84, uOutroTime));
        if (vis <= 0.002) discard;
        float gFade = groundFadeMask(vWorldPos.y, 0.10, 0.90);
        if (gFade <= 0.005) discard;
        vec3 V = normalize(cameraPosition - vWorldPos);
        float faceFade = sm(0.08, 0.28, abs(dot(normalize(vWorldNormal), V)));

        float r = length(vUv);
        if (r > 1.0 || r < 0.42) discard;
        float ang = atan(vUv.y, vUv.x);

        float logR = log(max(0.28, r));
        // Monotonic phase accumulation (NEVER uTime * bumpCurve -> ZERO backward spin jump at 2.00s launch!)
        float surgePhase = sm(1.55, 2.15, uTime) * 3.8 + max(0.0, uTime - 2.00) * 1.6;
        float spiralA = ang - logR * 5.2 - uTime * 4.4 - surgePhase;
        float spiralB = ang - logR * 9.5 - uTime * 7.0;
        float n1 = fbm2(vec2(cos(spiralA) * 2.4 + r * 3.0, sin(spiralA) * 2.4 - uTime * 1.4));
        float n2 = vnoise2(vec2(cos(spiralB) * 5.0, sin(spiralB) * 5.0) + r * 6.0);
        float lanes = sm(0.28, 0.78, n1 * 0.65 + n2 * 0.35);

        float innerPhoton = exp(-pow((r - 0.48) / 0.046, 2.0)) * (0.72 + 0.45 * uCompress + 0.28 * uBeamActive);
        float discBody = sm(0.43, 0.54, r) * pow(max(0.0, 1.0 - r), 1.55);
        float alpha = clamp((discBody * (0.34 + 0.68 * lanes) + innerPhoton * 0.68), 0.0, 1.0) * vis * gFade * faceFade * 0.72;
        if (alpha < 0.015) discard;

        vec3 outerViolet = mix(uOuterAuraColor * 1.25, vec3(0.24, 0.46, 1.0), sm(0.55, 0.95, r) * 0.42);
        vec3 plasmaCol = mix(uPrimaryColor * 1.40, outerViolet, sm(0.35, 0.82, r));
        vec3 col = mix(uVoidInkColor, plasmaCol, sm(0.24, 0.68, lanes));
        col = mix(col, uCoreColor * 1.15, clamp(innerPhoton * 0.82, 0.0, 0.92));

        if (uEmissionPass > 0.5) {
          vec3 emit = plasmaCol * sm(0.38, 0.78, lanes) * discBody * 0.82 + uCoreColor * innerPhoton * 0.86;
          gl_FragColor = vec4(emit, alpha * 0.90);
        } else {
          gl_FragColor = vec4(col, alpha * 0.88);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.rotation.set(1.16, -.3, .24);
			mesh.renderOrder = 11;
			emitterGroup.add(registerLayer("singularity-accretion", mesh));
		}
		{
			const geo = makeInstancedGeo(createSigilDiscWithRimGeometry(THREE, 32), 3);
			geo.setAttribute("aTier", new THREE.InstancedBufferAttribute(new Float32Array([
				0,
				1,
				2
			]), 1));
			const mat = makeShaderMat(`
      attribute float aTier;
      attribute float aIsRim;
      varying vec2 vPos;
      varying float vRimY;
      varying float vIsRim;
      varying float vTier;
      varying float vVis;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vTier = aTier;
        vIsRim = aIsRim;
        vRimY = position.y / 0.068;
        float unlockT = 0.18 + aTier * 0.36;
        float appear = sm(unlockT, unlockT + 0.28, uTime);
        float shutStart = 6.46 + (2.0 - aTier) * 0.06;
        float vanish = 1.0 - sm(shutStart, shutStart + 0.22, uOutroTime);
        vVis = appear * vanish;

        // Compact heroic cannon halo array cleanly BEHIND the black singularity sphere (never slices across the orb face!)
        float baseR = aTier < 0.5 ? 2.35 : (aTier < 1.5 ? 3.12 : 3.92);
        float yOff  = aTier < 0.5 ? -0.62 : (aTier < 1.5 ? -1.24 : -1.86);
        float compressScale = mix(1.0, 0.80, uCompress);
        float fireExpand = 1.0 + 0.20 * sm(1.98, 2.12, uTime) * (1.0 - sm(2.12, 2.60, uTime))
                         + 0.06 * uBeamActive * sin(uTime * 18.0 + aTier * 2.1);
        // Monotonic forward/reverse spin (ZERO backward whip when uCompress releases at 2.00s!)
        float spinDir = aTier < 0.5 ? 1.35 : (aTier < 1.5 ? -0.95 : 0.65);
        float spin = (uTime + sm(1.55, 2.15, uTime) * 1.45 + max(0.0, uTime - 2.00) * 0.72) * spinDir;
        float cs = cos(spin), sn = sin(spin);

        float R = baseR * (0.72 + 0.28 * appear) * compressScale * fireExpand * uOrbScale * (0.4 + 0.6 * vanish);
        vec2 rp = mat2(cs, -sn, sn, cs) * position.xz;
        vPos = position.xz;
        float rimH = position.y * (0.36 + aTier * 0.06) * uOrbScale * appear * vanish;
        vec3 p = vec3(rp.x * R, yOff + rimH + uCompress * 0.30 - uBeamActive * 0.20, rp.y * R);
        if (vVis <= 0.001) p = vec3(0.0);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec2 vPos;
      varying float vRimY;
      varying float vIsRim;
      varying float vTier;
      varying float vVis;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        if (vVis <= 0.002) discard;
        float gFade = groundFadeMask(vWorldPos.y, 0.08, 0.80);
        if (gFade <= 0.005) discard;
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(normalize(vWorldNormal), V));
        float ang = atan(vPos.y, vPos.x);
        float segMask = sm(0.08, 0.36, sin(ang * (3.0 + vTier * 2.0)) * 0.5 + 0.5);
        float nodeCount = vTier < 0.5 ? 4.0 : (vTier < 1.5 ? 6.0 : 8.0);
        float aMod = abs(fract((ang + 3.14159265) / 6.2831853 * nodeCount) - 0.5) * 6.2831853 / nodeCount;

        float glowMask = 0.0;
        float totalAlpha = 0.0;
        float diamonds = 0.0;
        float ringMain = 0.0;

        if (vIsRim > 0.5) {
          // P1-B FIXED: Razor-slender edge-on hairline collar strictly cross-faded for grazing views (ZERO chunky LED drum at 3/4 views!)
          float edgeOnly = 1.0 - sm(0.14, 0.44, ndv);
          if (edgeOnly <= 0.01) discard;
          float ay = abs(vRimY);
          float fwY = clamp(fwidth(ay), 0.02, 0.22);
          float bandBody = 1.0 - sm(0.65, 1.0, ay);
          float centerLine = 1.0 - sm(0.0, max(0.28, fwY * 1.4), ay);
          float rimTicks = sm(0.45, 0.78, sin(ang * (20.0 + vTier * 6.0)) * 0.5 + 0.5);
          diamonds = (1.0 - sm(0.012, 0.032, aMod)) * (1.0 - sm(0.18, 0.58, ay));
          ringMain = centerLine * (0.45 + 0.55 * segMask);
          glowMask = clamp(ringMain * 0.92 + rimTicks * 0.28 * centerLine + diamonds * 0.95, 0.0, 1.0);
          totalAlpha = clamp(bandBody * 0.42 * (0.45 + 0.55 * segMask) + glowMask, 0.0, 0.90) * vVis * gFade * edgeOnly * 0.80;
        } else {
          // Sleek engraved anime magic sigil disc (smooth cross-fade with razor hairline edge-on collar)
          float faceFade = sm(0.06, 0.28, ndv);
          if (faceFade <= 0.01) discard;
          float r = length(vPos);
          if (r > 1.0 || r < 0.62) discard;

          float darkBand  = sm(0.72, 0.78, r) * (1.0 - sm(0.92, 0.98, r));
          ringMain  = 1.0 - sm(0.009, 0.025, abs(r - 0.90));
          float ringInner = 1.0 - sm(0.006, 0.018, abs(r - 0.77));
          float fineTicks = (1.0 - sm(0.02, 0.08, abs(sin(ang * (18.0 + vTier * 6.0))))) * sm(0.78, 0.81, r) * (1.0 - sm(0.87, 0.90, r));
          float runeArcs  = (1.0 - sm(0.007, 0.020, abs(r - 0.835))) * step(0.36, fract(sin(floor((ang + 3.14159) * 12.0) * 17.3 + vTier * 5.0) * 437.5));
          float dNode = abs(r - 0.90) + aMod * 0.85;
          diamonds = 1.0 - sm(0.022, 0.052, dNode);

          glowMask = clamp(ringMain * (0.45 + 0.55 * segMask) + ringInner * 0.62 + fineTicks * 0.68 + runeArcs * 0.75 + diamonds * 1.15, 0.0, 1.0);
          totalAlpha = clamp(darkBand * 0.52 * (0.4 + 0.6 * segMask) + glowMask, 0.0, 0.96) * vVis * gFade * faceFade * (vTier > 1.5 ? 0.78 : 0.90);
        }
        if (totalAlpha < 0.02) discard;

        vec3 energyCol = vTier > 1.5 ? mix(uOuterAuraColor * 1.35, uPrimaryColor * 1.25, 0.52) : mix(uPrimaryColor * 1.38, uOuterAuraColor, 0.22);
        energyCol = mix(energyCol, uCoreColor * 1.15, clamp(diamonds * 0.82 + ringMain * 0.30 + uCompress * 0.25, 0.0, 1.0));
        vec3 col = mix(uVoidInkColor, energyCol, clamp(glowMask * 1.15, 0.0, 1.0));

        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(energyCol * glowMask * 0.82, totalAlpha);
        } else {
          gl_FragColor = vec4(col, totalAlpha);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 10;
			beamGroup.add(registerLayer("void-magic-sigil-rings", mesh));
		}
		{
			const geo = makeInstancedGeo(createObsidianSpireGeometry(THREE), 8);
			geo.setAttribute("aIdx", new THREE.InstancedBufferAttribute(new Float32Array([
				0,
				1,
				2,
				3,
				4,
				5,
				6,
				7
			]), 1));
			const mat = makeShaderMat(`
      attribute vec4 aSeed;
      attribute float aIdx;
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      varying float vLife;
      void main() {
        float appear = sm(0.14 + aIdx * 0.045, 0.46 + aIdx * 0.045, uTime);
        // Closes AFTER the laser beam cuts off (6.44..6.76s -> logical cannon power-down sequence!)
        float vanish = 1.0 - sm(6.44 + aSeed.x * 0.12, 6.76, uOutroTime);
        vLife = appear * vanish;
        vLocalPos = position;

        // Monotonic orbit angle (ZERO backward teleport snap when uCompress releases at 2.00s!)
        float ang = (aIdx / 8.0) * 6.2831853 + uTime * 1.05 + sm(1.55, 2.15, uTime) * 1.35 + max(0.0, uTime - 2.00) * 0.55;
        // Keep cleanly in outer perimeter crown (2.55..3.35) so black orb center stays 100% sovereign!
        float orbitR = mix(3.35, 2.55, sm(0.20, 1.60, uTime));
        orbitR = mix(orbitR, 2.18, uCompress);
        orbitR = mix(orbitR, 2.75 + 0.14 * sin(uTime * 19.0 + aIdx * 1.7), sm(1.98, 2.16, uTime));
        orbitR *= uOrbScale;

        float axialY = mix(-0.45 + sin(aIdx * 2.1 + uTime * 2.2) * 0.30, 0.25, uCompress)
                     + sm(1.98, 2.16, uTime) * (0.98 + 0.16 * sin(aIdx * 3.0));
        vec3 center = vec3(cos(ang) * orbitR, axialY, sin(ang) * orbitR);

        // Aim razor obsidian needle tips sharply toward target / beam nozzle!
        float aimLock = sm(1.05, 1.90, uTime);
        float flareOut = mix(0.24, 0.10, aimLock) + 0.18 * uBeamActive;
        vec3 radDir = vec3(cos(ang), 0.0, sin(ang));
        vec3 tanDir = vec3(-sin(ang), 0.0, cos(ang));
        vec3 tipDir = normalize(mix(vec3(0.0, 1.0, 0.0) + radDir * 0.28, vec3(0.0, 1.0, 0.0) + radDir * flareOut, aimLock));
        vec3 sideA = normalize(cross(tipDir, tanDir));
        vec3 sideB = cross(sideA, tipDir);

        float sz = (0.44 + aSeed.y * 0.16) * appear * vanish * uOrbScale;
        vec3 oriented = (sideA * position.x + tipDir * position.y + sideB * position.z) * sz;
        vec3 p = center + oriented;
        if (vLife <= 0.002) p = vec3(0.0);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec3 vWorldPos;
      varying vec3 vLocalPos;
      varying float vLife;
      void main() {
        if (vLife <= 0.005) discard;
        vec3 fn = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(vec3(-0.35, 0.85, 0.55));
        float keyL = max(0.0, dot(fn, L));
        float spec = pow(max(0.0, dot(reflect(-L, fn), V)), 28.0);
        float sharpRim = pow(1.0 - clamp(abs(dot(fn, V)), 0.0, 1.0), 3.4);

        // 90% glossy pitch-black volcanic obsidian + razor-thin crimson arcane energy seam & sharp apex glint!
        float energyVein = (1.0 - sm(0.012, 0.042, abs(vLocalPos.x))) * sm(-0.6, 1.6, vLocalPos.y);
        float tipPoint = sm(1.38, 1.85, vLocalPos.y);
        float power = sm(0.45, 1.95, uTime) * 0.72 + uCompress * 0.90 + uBeamActive * 0.95;

        vec3 obsidian = mix(uVoidInkColor, vec3(0.055, 0.022, 0.085), keyL * 0.45) + vec3(0.32, 0.16, 0.40) * spec * 0.55;
        vec3 edgeEmit = mix(uPrimaryColor * 1.45, uCoreColor * 1.15, tipPoint * 0.75) * (sharpRim * 0.62 + energyVein * 0.72 + tipPoint * 0.85) * power;

        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(edgeEmit * 0.85 * vLife, vLife);
        } else {
          gl_FragColor = vec4(obsidian + edgeEmit, vLife);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.FrontSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 14;
			mesh.userData.dabSkipEmit = true;
			beamGroup.add(registerLayer("orbital-void-crystals", mesh));
			const tetherGeo = makeInstancedGeo(createRibbonStripGeometry(THREE, 8), 8);
			tetherGeo.setAttribute("aIdx", new THREE.InstancedBufferAttribute(new Float32Array([
				0,
				1,
				2,
				3,
				4,
				5,
				6,
				7
			]), 1));
			const tetherMat = makeShaderMat(`
      attribute vec4 aSeed;
      attribute float aIdx;
      varying vec2 vUv;
      varying float vLife;
      void main() {
        vUv = uv;
        float appear = sm(0.55 + aIdx * 0.04, 0.95 + aIdx * 0.04, uTime);
        float vanish = 1.0 - sm(6.36, 6.64, uOutroTime);
        vLife = appear * vanish * (0.48 + 0.52 * max(uCompress, uBeamActive));

        float ang = (aIdx / 8.0) * 6.2831853 + uTime * 1.05 + sm(1.55, 2.15, uTime) * 1.35 + max(0.0, uTime - 2.00) * 0.55;
        float orbitR = mix(3.35, 2.55, sm(0.20, 1.60, uTime));
        orbitR = mix(orbitR, 2.18, uCompress);
        orbitR = mix(orbitR, 2.75 + 0.14 * sin(uTime * 19.0 + aIdx * 1.7), sm(1.98, 2.16, uTime));
        orbitR *= uOrbScale;
        float axialY = mix(-0.45 + sin(aIdx * 2.1 + uTime * 2.2) * 0.30, 0.25, uCompress)
                     + sm(1.98, 2.16, uTime) * (0.98 + 0.16 * sin(aIdx * 3.0));

        // P1-4 FIXED: Anchor cleanly onto outer orb event-horizon rim during charge, then onto forward nozzle collar on fire!
        // ZERO straight wireframe lines piercing or crossing over the black singularity core!
        vec3 p0 = vec3(cos(ang) * orbitR, axialY + 0.72 * uOrbScale, sin(ang) * orbitR);
        float orbSurfaceR = (1.52 * mix(1.0, 0.68, uCompress)) * uOrbScale;
        vec3 p1Charge = vec3(cos(ang) * orbSurfaceR, 0.22, sin(ang) * orbSurfaceR);
        vec3 p1Fire   = vec3(cos(ang) * (0.76 * uOrbScale), 2.12, sin(ang) * (0.76 * uOrbScale));
        vec3 p1 = mix(p1Charge, p1Fire, sm(1.96, 2.14, uTime));
        float s = uv.x;
        vec3 midArc = mix(p0, p1, s) + vec3(cos(ang), 0.20, sin(ang)) * sin(s * 3.14159) * 0.34;
        vec3 dirLocal = normalize(p1 - p0 + vec3(0.0001));

        vec4 wpCenter = modelMatrix * vec4(midArc, 1.0);
        vec3 wDir = normalize(mat3(modelMatrix) * dirLocal);
        vec3 viewDir = normalize(cameraPosition - wpCenter.xyz);
        vec3 side = normalize(cross(wDir, viewDir) + vec3(0.0001));

        float wid = (0.032 + 0.025 * uCompress + 0.022 * uBeamActive) * sin(s * 3.14159) * length(modelMatrix[0].xyz);
        vec3 wp = wpCenter.xyz + side * position.y * wid;
        if (vLife <= 0.002) wp = wpCenter.xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      void main() {
        if (vLife <= 0.003) discard;
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float pulse = 0.65 + 0.35 * sin(vUv.x * 16.0 - uTime * 28.0);
        float alpha = pow(across, 1.6) * sm(0.0, 0.12, vUv.x) * (1.0 - sm(0.88, 1.0, vUv.x)) * vLife * pulse * 0.78;
        if (alpha < 0.02) discard;
        vec3 col = mix(uPrimaryColor * 1.4, uCoreColor * 1.15, pow(across, 2.4));
        gl_FragColor = vec4(col * alpha * (uEmissionPass > 0.5 ? 0.85 : 1.0), alpha);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const tetherMesh = new THREE.Mesh(tetherGeo, tetherMat);
			tetherMesh.renderOrder = 19;
			beamGroup.add(registerLayer("orbital-void-crystals", tetherMesh));
		}
		{
			const geo = makeInstancedGeo(new THREE.SphereGeometry(1, 20, 14), 4);
			geo.setAttribute("aIdx", new THREE.InstancedBufferAttribute(new Float32Array([
				0,
				1,
				2,
				3
			]), 1));
			const mat = makeShaderMat(`
      attribute float aIdx;
      varying vec3 vUnit;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vAlpha;
      varying float vIsBlast;
      varying float vAge;
      void main() {
        float isBlast = step(2.5, aIdx);
        vIsBlast = isBlast;
        vec3 unit = normalize(position);
        vUnit = unit;
        float radius = 0.01;
        float alpha = 0.0;
        float age = 0.0;
        if (isBlast < 0.5) {
          // Imploding gravity waves keep collapsing monotonically straight INTO the orb through 2.00s -> directly triggers launch blast!
          float win = sm(0.28, 0.45, uTime) * (1.0 - sm(2.00, 2.14, uTime));
          age = fract(uTime * 1.08 + sm(1.56, 2.14, uTime) * 0.55 + aIdx * 0.333);
          radius = mix(4.6, 1.05, age * age);
          alpha = win * sm(0.0, 0.18, age) * (1.0 - sm(0.75, 1.0, age)) * (0.65 + 0.25 * uCompress);
        } else {
          // Directional shredded launch shock cone erupts directly from peak implosion (1.97s -> 2.43s)
          age = clamp((uTime - 1.97) / 0.46, 0.0, 1.0);
          float ease = 1.0 - pow(1.0 - age, 3.0);
          radius = mix(1.2, 6.2, ease);
          alpha = step(1.97, uTime) * (1.0 - sm(0.18, 1.0, age)) * 0.86;
        }
        vAge = age;
        vAlpha = alpha;
        float nDisp = fbm3(unit * 3.6 + vec3(uTime * 3.0, -uTime * 4.0, aIdx * 7.0));
        vec3 p = unit * (alpha > 0.001 ? radius * (0.86 + 0.28 * nDisp) : 0.0);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * unit);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec3 vUnit;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vAlpha;
      varying float vIsBlast;
      varying float vAge;
      void main() {
        if (vAlpha <= 0.003) discard;
        float gFade = groundFadeMask(vWorldPos.y, 0.12, 0.95);
        if (gFade <= 0.005) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

        // Aggressive 3D fBM shredding so waves read as torn crackling gravity arcs — NEVER a smooth closed bubble!
        float n1 = fbm3(vUnit * 4.2 + vec3(uTime * 2.8, -uTime * 5.2, vIsBlast * 9.0));
        float n2 = vnoise3(vUnit * 10.5 - vec3(uTime * 6.0, uTime * 4.0, 0.0));
        float torn = sm(0.46 + vAge * 0.18, 0.76 + vAge * 0.14, n1 * 0.65 + n2 * 0.35);

        // For 2.00s launch blast, focus violently into forward/equatorial directional blast front (hide dull back dome!)
        float dirMask = vIsBlast > 0.5 ? sm(-0.15, 0.55, dot(N, uBeamAxis)) : 1.0;
        float rim = pow(1.0 - ndv, 3.6) * torn * dirMask;
        float a = rim * vAlpha * gFade;
        if (a < 0.02) discard;

        vec3 col = vIsBlast > 0.5
          ? mix(uPrimaryColor * 1.45, uCoreColor * 1.15, sm(0.55, 0.92, n1))
          : mix(uOuterAuraColor * 1.38, uPrimaryColor * 1.30, sm(0.45, 0.85, n2));
        gl_FragColor = vec4(col * a * (uEmissionPass > 0.5 ? 0.82 : 1.0), a);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.FrontSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 20;
			emitterGroup.add(registerLayer("charge-gravity-waves", mesh));
		}
		{
			const geo = makeInstancedGeo(createRibbonStripGeometry(THREE, 10), 40);
			const mat = makeShaderMat(`
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      vec3 spiralPoint(float prog, vec4 s) {
        float easeIn = prog * prog;
        float dist = mix(5.2 + s.w * 2.0, 0.72, easeIn);
        float theta0 = s.x * 6.2831853;
        float cosPhi = mix(-0.32, 0.94, s.y);
        float sinPhi = sqrt(max(0.0, 1.0 - cosPhi * cosPhi));
        float twist = easeIn * (2.8 + s.w * 1.8) * (s.z > 0.5 ? 1.0 : -1.0);
        float theta = theta0 + twist;
        return vec3(sinPhi * cos(theta), cosPhi * 0.78, sinPhi * sin(theta)) * dist;
      }
      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        // Seamless causal reactor intake: surges to peak at 2.00s, then continuously feeds the black hole during 4s firing!
        // ZERO sudden mid-air disappearance before launch!
        float fireMode = sm(1.98, 2.34, uTime);
        float window = sm(0.05, 0.24, uTime) * (1.0 - sm(6.34, 6.64, uOutroTime));
        float sustainScale = mix(1.0 + 0.32 * uCompress, 0.50, fireMode);
        float cycle = fract(uTime * (0.90 + aSeed.y * 0.54) + aSeed.z);
        vLife = window * sustainScale * sm(0.0, 0.12, cycle) * (1.0 - sm(0.84, 1.0, cycle));

        float seg = uv.x;
        float prog = clamp(cycle - seg * 0.30, 0.0, 1.0);
        // Slightly tighten intake radius into an energetic reactor collar during sustained beam firing
        float radMul = mix(1.0, 0.78, fireMode);
        vec3 center = spiralPoint(prog, aSeed) * radMul;
        vec3 nextP = spiralPoint(clamp(prog + 0.025, 0.0, 1.0), aSeed) * radMul;
        vec3 tangent = normalize(nextP - center + vec3(0.0001));

        vec4 wpCenter = modelMatrix * vec4(center, 1.0);
        wpCenter.y = clampAboveGround(wpCenter.y, 0.24);
        vec3 viewDir = normalize(cameraPosition - wpCenter.xyz);
        vec3 sideDir = normalize(cross(mat3(modelMatrix) * tangent, viewDir) + vec3(0.0001));

        float width = (0.042 + 0.125 * (1.0 - seg)) * sm(0.0, 0.14, seg) * (1.0 - seg) * (0.78 + 0.65 * max(uCharge, uCompress) + 0.25 * fireMode) * mix(1.0, 0.76, fireMode);
        vec3 wp = wpCenter.xyz + sideDir * position.y * width * length(modelMatrix[0].xyz);
        wp.y = clampAboveGround(wp.y, 0.18);
        if (vLife <= 0.001) wp = wpCenter.xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        if (vLife <= 0.002) discard;
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float core = pow(across, 2.4);
        float edge = sm(0.04, 0.38, across);
        float along = sm(0.0, 0.14, vUv.x) * (1.0 - sm(0.32, 1.0, vUv.x));
        float alpha = edge * along * vLife;
        if (alpha < 0.01) discard;

        bool isDark = fract(vSeed * 17.3) < 0.42;
        vec3 col = isDark
          ? mix(uVoidInkColor, uPrimaryColor * 1.28, core * 0.72)
          : mix(uOuterAuraColor * 1.2, mix(uPrimaryColor * 1.2, uCoreColor, core * 0.85), sm(0.12, 0.72, core));
        if (uEmissionPass > 0.5) {
          vec3 emit = isDark ? uPrimaryColor * core * 0.48 : col * 0.84;
          gl_FragColor = vec4(emit * alpha, alpha);
        } else {
          gl_FragColor = vec4(col, alpha * 0.92);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 13;
			emitterGroup.add(registerLayer("inward-streams", mesh));
		}
		{
			const geo = makeInstancedGeo(new THREE.RingGeometry(.94, 1, 48, 1), 3);
			geo.setAttribute("aIdx", new THREE.InstancedBufferAttribute(new Float32Array([
				0,
				1,
				2
			]), 1));
			const mat = makeShaderMat(`
      attribute float aIdx;
      varying vec2 vPos;
      varying float vIdx;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vIdx = aIdx;
        float appear = sm(0.14 + aIdx * 0.14, 0.44 + aIdx * 0.14, uTime);
        float burstOut = sm(1.98, 2.46, uTime);
        float radius = mix(3.15 + aIdx * 0.48, 1.88 + aIdx * 0.24, sm(0.15, 1.60, uTime));
        // Stays blazing OUTSIDE the depth-writing black hole during peak compression, then blows outward as launch shock-rings!
        radius = mix(radius, 1.54 + aIdx * 0.18, uCompress);
        radius += burstOut * (3.4 + aIdx * 1.15);

        float spin = uTime * (2.4 + aIdx * 1.0) * (mod(aIdx, 2.0) < 0.5 ? 1.0 : -1.0);
        float cs = cos(spin), sn = sin(spin);
        vec3 rp = vec3((mat2(cs, -sn, sn, cs) * position.xy) * radius * appear, 0.0);

        // Distinct 3D Euler tilt per ring
        float rx = aIdx < 0.5 ? 0.42 : (aIdx < 1.5 ? -0.56 : 0.84);
        float ry = aIdx < 0.5 ? 0.30 : (aIdx < 1.5 ?  0.60 : -0.40);
        float cx = cos(rx), sx = sin(rx), cy = cos(ry), sy = sin(ry);
        vec3 t1 = vec3(rp.x, rp.y * cx - rp.z * sx, rp.y * sx + rp.z * cx);
        vec3 t2 = vec3(t1.x * cy + t1.z * sy, t1.y, -t1.x * sy + t1.z * cy);
        vec3 nLocal = vec3(0.0, -sx, cx);
        vec3 nTilted = vec3(nLocal.x * cy + nLocal.z * sy, nLocal.y, -nLocal.x * sy + nLocal.z * cy);

        vPos = position.xy;
        vec4 wp = modelMatrix * vec4(t2, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * nTilted);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec2 vPos;
      varying float vIdx;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = sm(0.14 + vIdx * 0.14, 0.36 + vIdx * 0.14, uTime) * (1.0 - sm(2.16, 2.48, uTime));
        if (vis <= 0.002) discard;
        vec3 V = normalize(cameraPosition - vWorldPos);
        float edgeFade = sm(0.16, 0.38, abs(dot(normalize(vWorldNormal), V)));
        if (edgeFade <= 0.005) discard;

        float ang = atan(vPos.y, vPos.x);
        float r = length(vPos);
        float radialMask = sm(0.94, 0.96, r) * (1.0 - sm(0.985, 1.0, r));
        float arc1 = sm(0.28, 0.56, sin(ang * (2.0 + vIdx) + uTime * 3.8) * 0.5 + 0.5);
        float dashes = sm(0.48, 0.74, sin(ang * 14.0 - uTime * 8.0) * 0.5 + 0.5);
        float arcMask = max(arc1 * 0.90, dashes * 0.38);
        float alpha = radialMask * arcMask * vis * edgeFade * 0.72;
        if (alpha < 0.02) discard;

        float sharpLine = 1.0 - sm(0.0, 0.018, abs(r - 0.97));
        vec3 col = mix(uPrimaryColor * 1.18, uCoreColor * 1.08, sharpLine * (0.48 + 0.42 * uCompress));
        col = mix(uOuterAuraColor, col, 0.78);
        gl_FragColor = vec4(col * (uEmissionPass > 0.5 ? 0.75 : 1.0) * alpha, alpha);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 18;
			emitterGroup.add(registerLayer("charge-rings", mesh));
		}
		{
			const geo = makeInstancedGeo(createRibbonStripGeometry(THREE, 16), 18);
			const mat = makeShaderMat(`
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vAlpha;
      varying float vSeed;
      varying float vCenterClear;
      vec3 swirlFlamePos(float seg, vec4 s) {
        float orbR = (mix(1.26, 0.74, uCompress) * (0.74 + 0.48 * sm(0.15, 1.55, uTime)) + 0.14 * uBeamActive)
                   * (1.0 - sm(6.52, 6.86, uOutroTime));
        float incl = (s.y - 0.5) * 2.55;
        float yaw  = s.x * 6.2831853;
        float ci = cos(incl), si = sin(incl), cy = cos(yaw), sy = sin(yaw);
        float spin = uTime * (1.6 + s.y * 1.4) * (s.z > 0.5 ? 1.0 : -1.0);
        float arc = spin + seg * (1.15 + s.w * 0.55) * (s.z > 0.5 ? 1.0 : -1.0);
        float reach = mix(0.40 + s.w * 0.28, 0.26 + s.w * 0.20, uBeamActive) * (1.0 - 0.30 * uCompress);
        float r = orbR * (1.02 + pow(seg, 1.25) * reach);
        vec3 local = vec3(cos(arc) * r, sin(seg * 4.6 - uTime * 7.2 + s.x * 11.0) * 0.20 * seg * orbR, sin(arc) * r);
        vec3 tilted = vec3(local.x, local.y * ci - local.z * si, local.y * si + local.z * ci);
        return vec3(tilted.x * cy + tilted.z * sy, tilted.y, -tilted.x * sy + tilted.z * cy);
      }
      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        vAlpha = sm(0.08, 0.42, uTime) * (1.0 - sm(6.50, 6.84, uOutroTime));

        float seg = uv.x;
        vec3 pCurr = swirlFlamePos(seg, aSeed);
        vec3 pNext = swirlFlamePos(min(1.0, seg + 0.06), aSeed);
        vec4 wpCenter = modelMatrix * vec4(pCurr, 1.0);
        vec3 orbWorld = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 viewDir = normalize(cameraPosition - wpCenter.xyz);
        vec3 radialW = normalize(wpCenter.xyz - orbWorld + vec3(0.0001));
        vCenterClear = 1.0 - sm(0.32, 0.76, abs(dot(radialW, viewDir)));

        vec3 segDir = normalize(mat3(modelMatrix) * (pNext - pCurr) + vec3(0.0001));
        vec3 sideDir = normalize(cross(segDir, viewDir) + vec3(0.0001));

        float width = (0.40 + aSeed.z * 0.28) * sm(0.0, 0.24, seg) * pow(max(0.0, 1.0 - seg), 0.85) * length(modelMatrix[0].xyz);
        vec3 wp = wpCenter.xyz + sideDir * position.y * width;
        if (vAlpha <= 0.001) wp = wpCenter.xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vAlpha;
      varying float vSeed;
      varying float vCenterClear;
      void main() {
        if (vAlpha <= 0.002 || vCenterClear <= 0.02) discard;
        float n1 = fbm2(vec2(vUv.x * 6.5 - uTime * 7.5 + vSeed * 13.0, vUv.y * 4.5 + vSeed * 7.0));
        float n2 = vnoise2(vec2(vUv.x * 16.0 - uTime * 14.0, vUv.y * 9.0 + vSeed * 19.0));
        float jag = n1 * 0.65 + n2 * 0.35;
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float flame = across * (0.62 + 0.72 * jag * uInkTurb) - vUv.x * 0.24;
        float mask = sm(0.20, 0.44, flame) * sm(0.02, 0.22, vUv.x) * (1.0 - sm(0.74, 1.0, vUv.x));
        float alpha = mask * vAlpha * vCenterClear;
        if (alpha < 0.04) discard;

        float rootEmber = (1.0 - sm(0.06, 0.32, vUv.x)) * (1.0 - across) * jag;
        vec3 col = mix(uVoidInkColor, uPrimaryColor * 0.95, rootEmber * 0.50);
        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(uPrimaryColor * rootEmber * 0.28, alpha * 0.92);
        } else {
          gl_FragColor = vec4(col, alpha * 0.96);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 13;
			mesh.userData.dabSkipEmit = true;
			emitterGroup.add(registerLayer("charge-tendrils", mesh));
		}
		{
			const lineGeo = trackGeo(createBeamTubeGeometry(THREE, 16, 48));
			const lineMat = makeShaderMat(`
      varying vec2 vUv;
      varying float vVis;
      void main() {
        vUv = uv;
        float shoot = sm(1.60, 1.78, uTime);
        // Blazes and swells tautly straight into the erupting main beam (1.90..2.14s) — ZERO dead gap & ZERO beaded facets!
        vVis = sm(1.60, 1.72, uTime) * (1.0 - sm(2.04, 2.14, uTime));
        float startY = 0.92;
        float yPos = mix(startY, uBeamLength, position.y * shoot);
        float surgeR = 1.0 + 1.65 * sm(1.90, 2.04, uTime);
        float r = (0.042 + 0.042 * uCompress) * surgeR * (0.90 + 0.10 * sin(uv.y * 18.0 - uTime * 56.0)) * sm(0.0, 0.06, position.y);
        vec3 p = vec3(position.x * r, yPos, position.z * r);
        if (vVis <= 0.001) p = vec3(0.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vVis;
      void main() {
        if (vVis <= 0.002) discard;
        float pulse = 0.75 + 0.25 * sin(vUv.y * 36.0 - uTime * 52.0);
        vec3 col = mix(uPrimaryColor, uCoreColor, 0.75) * pulse;
        gl_FragColor = vec4(col * (uEmissionPass > 0.5 ? 0.95 : 1.0), vVis * sm(0.0, 0.06, vUv.y));
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.FrontSide,
				additive: true
			});
			const lineMesh = new THREE.Mesh(lineGeo, lineMat);
			lineMesh.renderOrder = 21;
			beamGroup.add(registerLayer("precursor-thread", lineMesh));
			const retGeo = trackGeo(new THREE.PlaneGeometry(6.6, 6.6));
			retGeo.rotateX(-Math.PI / 2);
			const retMat = makeShaderMat(`
      varying vec2 vUv;
      void main() {
        vUv = uv * 2.0 - 1.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position + vec3(0.0, 0.03, 0.0), 1.0);
      }
    `, `
      varying vec2 vUv;
      void main() {
        float vis = sm(1.62, 1.76, uTime) * (1.0 - sm(2.16, 2.30, uTime));
        if (vis <= 0.002) discard;
        float r = length(vUv);
        if (r > 1.0) discard;
        float ang = atan(vUv.y, vUv.x);
        float twist = ang + (1.0 - r) * 5.8 - uTime * 10.0;
        float n = fbm2(vec2(cos(twist) * 2.6, sin(twist) * 2.6) + r * 3.8);
        float shrink = mix(0.88, 0.44, sm(1.62, 2.02, uTime));
        float darkVortex = (1.0 - sm(shrink * 0.42, shrink * 1.08, r + (n - 0.5) * 0.22));
        float swirlArms = sm(0.42, 0.76, sin(twist * 5.0 + n * 3.2) * 0.5 + 0.5) * sm(0.07, shrink, r) * (1.0 - sm(shrink * 0.72, 1.0, r));
        float raggedRing = (1.0 - sm(0.015, 0.072, abs(r - shrink + (n - 0.5) * 0.14))) * (0.65 + 0.55 * n);
        float outerRing  = (1.0 - sm(0.010, 0.042, abs(r - shrink * 1.38))) * sm(0.2, 0.6, sin(ang * 8.0 + uTime * 6.0) * 0.5 + 0.5);
        float a = clamp(darkVortex * 0.76 + swirlArms * 0.82 + raggedRing * 0.96 + outerRing * 0.68, 0.0, 1.0) * vis;
        if (a < 0.02) discard;

        vec3 col = mix(uVoidInkColor, uPrimaryColor * 1.38, clamp(swirlArms * 0.85 + raggedRing + outerRing * 0.6, 0.0, 1.0));
        col = mix(col, uCoreColor * 1.14, raggedRing * 0.58);
        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4((uPrimaryColor * (swirlArms * 0.68 + outerRing * 0.55) + mix(uPrimaryColor, uCoreColor, 0.5) * raggedRing * 0.88), a);
        } else {
          gl_FragColor = vec4(col, a);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const retMesh = new THREE.Mesh(retGeo, retMat);
			retMesh.renderOrder = 19;
			impactGroup.add(registerLayer("precursor-thread", retMesh));
		}
		const GLSL_BEAM_DEFORM = `
    vec3 beamCenterOffset(float s) {
      float endFrac = clamp(1.75 / max(2.0, uBeamLength), 0.03, 0.22);
      float lockEnds = sm(0.0, endFrac, s) * (1.0 - sm(1.0 - endFrac, 1.0, s));
      float smt = s * uLenScale;
      float amp = 0.26 * uInkTurb * lockEnds * (1.0 + 0.22 * uOutro);
      float wx = sin(smt * 7.8 - uTime * 14.5) * 0.65 + sin(smt * 15.8 - uTime * 23.0 + 0.7) * 0.35;
      float wz = cos(smt * 6.9 - uTime * 13.0 + 1.2) * 0.65 + cos(smt * 14.2 - uTime * 20.5) * 0.35;
      return vec3(wx * amp, 0.0, wz * amp);
    }
    float beamSurgeWave(float s) {
      float pulsePhase = fract((uTime - 2.0) * 1.18);
      return exp(-pow((s - pulsePhase * 1.15) / 0.14, 2.0)) * uBeamActive * (1.0 - uOutro);
    }
    float beamEnvelopeRadius(float s) {
      float smt = s * uLenScale;
      float headSwell = 1.0 + 0.44 * exp(-smt * 4.2);
      float surge1 = sin(smt * 10.2 - uTime * 19.0) * 0.18;
      float surge2 = sin(smt * 20.5 - uTime * 30.0 + 1.6) * 0.095;
      float superCrest = beamSurgeWave(s) * 0.24;
      float impFrac = clamp(2.4 / max(3.0, uBeamLength), 0.06, 0.28);
      float impactFlare = 1.0 + 0.18 * sm(1.0 - impFrac, 1.0, s) * uImpactActive;
      float tipSharp = mix(1.0 - 0.96 * pow(sm(0.70, 1.0, s), 1.45), 1.0, sm(0.92, 1.0, uExtend));
      return headSwell * (1.0 + surge1 + surge2 + superCrest) * impactFlare * tipSharp;
    }
  `;
		{
			const geo = trackGeo(createBeamTubeGeometry(THREE, 20, 56));
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      varying float vS;
      varying vec3 vRadial;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float sLocal = position.y;
        float sWorld = sLocal * uExtend;
        float sMetric = sWorld * uLenScale;
        vec3 radial = normalize(vec3(position.x, 0.0, position.z));
        float fluid = fbm3(vec3(radial.x * 2.0, sMetric * 8.2 - uTime * 16.5, radial.z * 2.0));
        float pinch = 1.0 - sm(6.00, 6.24, uOutroTime);
        float yAxial = mix(1.05, max(1.05, uBeamLength * uExtend), sLocal);
        float roundNozzle = sqrt(max(0.001, sm(1.05, 2.05, yAxial)));
        float baseR = 0.54 * uBeamRadius * beamEnvelopeRadius(sLocal) * (0.76 + 0.48 * fluid) * pinch * roundNozzle;
        vec3 p = beamCenterOffset(sWorld) + vec3(radial.x * baseR, yAxial, radial.z * baseR);
        vS = sWorld;
        vRadial = radial;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * radial);
        if (uBeamActive <= 0.001 || pinch <= 0.001) wp = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying float vS;
      varying vec3 vRadial;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = sm(1.96, 2.01, uTime) * (1.0 - sm(6.02, 6.24, uOutroTime));
        if (vis <= 0.002) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 Vperp = V - uBeamAxis * dot(V, uBeamAxis);
        Vperp = length(Vperp) > 0.001 ? normalize(Vperp) : V;
        float cylNdv = clamp(dot(normalize(vWorldNormal), Vperp), 0.0, 1.0);
        float rDist = sqrt(max(0.0, 1.0 - cylNdv * cylNdv));

        float plasma = fbm3(vec3(vRadial.x * 3.0, vS * uLenScale * 14.0 - uTime * 27.0, vRadial.z * 3.0));
        float magentaEdge = sm(0.56 + (plasma - 0.5) * 0.24, 0.93, rDist);
        vec3 col = mix(uCoreColor * 1.15, uPrimaryColor * 1.38, magentaEdge * 0.92);
        float yDist = vS * uBeamLength;
        float alpha = (1.0 - sm(0.84, 0.99, rDist)) * vis * sm(0.14, 0.88, yDist);
        if (alpha < 0.01) discard;

        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(mix(uCoreColor, uPrimaryColor, magentaEdge * 0.72) * 0.96, alpha);
        } else {
          gl_FragColor = vec4(col, alpha);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.FrontSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 16;
			mesh.onBeforeRender = onBeforeRenderSync;
			beamGroup.add(registerLayer("beam-white-core", mesh));
		}
		{
			const geo = trackGeo(createBeamTubeGeometry(THREE, 24, 60));
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      varying float vS;
      varying vec3 vRadial;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float sLocal = position.y;
        float sWorld = sLocal * uExtend;
        float sMetric = sWorld * uLenScale;
        vec3 radial = normalize(vec3(position.x, 0.0, position.z));
        float wave = fbm3(vec3(radial.x * 3.2, sMetric * 12.0 - uTime * 23.0, radial.z * 3.2));
        float shrink = 1.0 - 0.72 * sm(6.00, 6.32, uOutroTime);
        float baseR = 0.82 * uBeamRadius * beamEnvelopeRadius(sLocal) * (0.80 + 0.44 * wave * uInkTurb) * shrink;
        vec3 p = beamCenterOffset(sWorld) + vec3(radial.x * baseR, sWorld * uBeamLength, radial.z * baseR);
        vS = sWorld;
        vRadial = radial;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * radial);
        if (uBeamActive <= 0.001) wp = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying float vS;
      varying vec3 vRadial;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = sm(1.96, 2.01, uTime) * (1.0 - sm(6.04, 6.32, uOutroTime));
        if (vis <= 0.002) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 Vperp = V - uBeamAxis * dot(V, uBeamAxis);
        Vperp = length(Vperp) > 0.001 ? normalize(Vperp) : V;
        float cylNdv = clamp(dot(normalize(vWorldNormal), Vperp), 0.0, 1.0);
        float rDist = sqrt(max(0.0, 1.0 - cylNdv * cylNdv));

        float sMetric = vS * uLenScale;
        float streak1 = fbm3(vec3(vRadial.x * 4.2, sMetric * 16.0 - uTime * 30.0, vRadial.z * 4.2));
        float streak2 = vnoise3(vec3(vRadial.x * 8.5, sMetric * 28.0 - uTime * 42.0, vRadial.z * 8.5));
        float fire = streak1 * 0.68 + streak2 * 0.32;

        float band = sm(0.30, 0.56, rDist) * (1.0 - sm(0.84, 0.99, rDist));
        float erode = sm(6.00, 6.32, uOutroTime) * 1.15;
        float flameMask = sm(erode, erode + 0.24, fire) * band * sm(0.0, 0.35, vS * uBeamLength);
        float alpha = clamp(flameMask * 1.42, 0.0, 0.96) * vis;
        if (alpha < 0.02) discard;

        vec3 hotCol = mix(uPrimaryColor * 1.38, uCoreColor, sm(0.70, 0.96, fire) * 0.42);
        hotCol = mix(hotCol, uPrimaryColor * vec3(1.15, 0.10, 0.50), sm(0.65, 0.92, rDist) * 0.55);

        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(hotCol * 1.18 * alpha, alpha);
        } else {
          gl_FragColor = vec4(hotCol, alpha);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.FrontSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 17;
			beamGroup.add(registerLayer("beam-magenta-mantle", mesh));
		}
		{
			const geo = trackGeo(createBeamTubeGeometry(THREE, 34, 84));
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      varying float vS;
      varying vec3 vRadial;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float sLocal = position.y;
        float sWorld = sLocal * uExtend;
        float sMetric = sWorld * uLenScale;
        vec3 radial = normalize(vec3(position.x, 0.0, position.z));
        float bigInk = fbm3(vec3(radial.x * 2.5, sMetric * 9.5 - uTime * 13.5, radial.z * 2.5));
        float jagInk = vnoise3(vec3(radial.x * 7.2, sMetric * 26.0 - uTime * 22.0, radial.z * 7.2));
        float nozzleTaper = mix(0.62, 1.0, sm(0.0, 1.25, sLocal * uBeamLength));
        // Beam sheath cuts off cleanly from emitter toward target BEFORE the cannon emitter powers down!
        float waveCollapse = 1.0 - 0.68 * sm(6.00 + sWorld * 0.14, 6.32 + sWorld * 0.12, uOutroTime);
        float baseR = 1.62 * uBeamRadius * beamEnvelopeRadius(sLocal) * nozzleTaper * waveCollapse
                    * (0.76 + (bigInk * 0.36 + jagInk * 0.22) * uInkTurb);
        vec3 p = beamCenterOffset(sWorld) + vec3(radial.x * baseR, sWorld * uBeamLength, radial.z * baseR);
        vS = sWorld;
        vRadial = radial;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * radial);
        if (uBeamActive <= 0.001) wp = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying float vS;
      varying vec3 vRadial;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = sm(1.96, 2.01, uTime) * (1.0 - sm(6.30, 6.46, uOutroTime));
        if (vis <= 0.002) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 Vperp = V - uBeamAxis * dot(V, uBeamAxis);
        Vperp = length(Vperp) > 0.001 ? normalize(Vperp) : V;
        float cylNdv = clamp(dot(normalize(vWorldNormal), Vperp), 0.0, 1.0);
        float rDist = sqrt(max(0.0, 1.0 - cylNdv * cylNdv));
        // Early-out pixels well inside the white core during active beam (skips 100% of 3D noise!)
        if (uOutroTime < 6.0 && rDist < 0.18) discard;

        float sMetric = vS * uLenScale;
        vec3 nc = vec3(vRadial.x * 3.1, sMetric * 14.0 - uTime * 15.5, vRadial.z * 3.1);
        float nBroad  = fbm3(nc);
        float nJagged = fbm3(nc * 3.1 + vec3(4.2, -uTime * 13.0, 9.1));
        float nFine   = vnoise3(nc * 8.2 - vec3(1.5, uTime * 23.0, 3.7));
        float teeth = clamp((nJagged * 0.65 + nFine * 0.35 - 0.16) * 1.48, 0.0, 1.0);

        float outroClose = sm(6.00, 6.22, uOutroTime);
        float innerLive = 0.41 + (nBroad - 0.5) * 0.20 * uInkTurb + (teeth - 0.5) * 0.12 * uInkTurb;
        float innerCut  = mix(innerLive, -0.14, outroClose);

        float outerCut = 0.78 + (nBroad - 0.5) * 0.24 * uInkTurb + (teeth - 0.45) * 0.24 * uInkTurb;

        float innerEdge  = sm(innerCut - 0.04, innerCut + 0.035, rDist);
        float outerTeeth = 1.0 - sm(outerCut - 0.045, outerCut + 0.03, rDist);
        float bandMask = innerEdge * outerTeeth;
        if (bandMask < 0.015) discard;

        // Progressive emitter->target wave-front shatter completing by 6.44s (SKIP shatter noise completely before 6.00s!)
        float erode = sm(6.00 + vS * 0.14, 6.32 + vS * 0.12, uOutroTime) * 1.14;
        float chunkField = 1.0;
        float alive = 1.0;
        if (erode > 0.001) {
          vec3 diagCoord = vec3(vRadial.x * 3.8 + sMetric * 4.2, sMetric * 11.5 - uTime * 9.0, vRadial.z * 3.8 - sMetric * 3.4);
          chunkField = fbm3(diagCoord) * 0.60 + vnoise3(diagCoord * 2.6 + 5.3) * 0.40;
          alive = sm(erode - 0.04, erode + 0.04, chunkField);
        }
        float groundSoft = groundFadeMask(vWorldPos.y, -0.01, 0.22);
        float alpha = bandMask * alive * vis * sm(0.18, 0.72, vS * uBeamLength) * groundSoft;
        if (alpha < 0.02) discard;

        float coreAlive = 1.0 - sm(6.00, 6.20, uOutroTime);
        float innerLip = (1.0 - sm(innerCut + 0.01, innerCut + 0.115, rDist)) * innerEdge * coreAlive;
        float emberFade = (1.0 - sm(6.18, 6.42, uOutroTime)) * step(6.02, uOutroTime);
        float erodeRim = (1.0 - sm(erode, erode + 0.05, chunkField)) * sm(0.54, 0.82, nJagged) * emberFade;

        vec3 pitchBlack = uVoidInkColor + vec3(0.012, 0.001, 0.016) * nJagged;
        vec3 col = mix(pitchBlack, uPrimaryColor * 1.55, clamp(innerLip * 0.96, 0.0, 1.0));
        col += uPrimaryColor * (erodeRim * 0.42);

        if (uEmissionPass > 0.5) {
          vec3 emit = uPrimaryColor * innerLip * 1.15 + uPrimaryColor * erodeRim * 0.28;
          gl_FragColor = vec4(emit, clamp(alpha * 1.06, 0.0, 0.995));
        } else {
          gl_FragColor = vec4(col, clamp(alpha * 1.08, 0.0, 0.995));
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.FrontSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 21;
			beamGroup.add(registerLayer("beam-void-sheath", mesh));
		}
		{
			const geo = trackGeo(createBeamTubeGeometry(THREE, 20, 44));
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      varying float vS;
      varying vec3 vRadial;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float sLocal = position.y;
        float sWorld = sLocal * uExtend;
        float sMetric = sLocal * uLenScale;
        vec3 radial = normalize(vec3(position.x, 0.0, position.z));
        float nozzleTaper = mix(0.48, 1.0, sm(0.0, 2.6, sLocal * uBeamLength));
        float endTaper    = mix(1.0, 0.72, sm(max(0.0, uBeamLength - 2.9), uBeamLength, sLocal * uBeamLength));
        float gentleSwell = 1.0 + 0.16 * exp(-sMetric * 4.2) + sin(sMetric * 10.2 - uTime * 19.0) * 0.12 + beamSurgeWave(sLocal) * 0.22;
        float tipSharp    = mix(1.0 - 0.92 * pow(sm(0.70, 1.0, sLocal), 1.45), 1.0, sm(0.92, 1.0, uExtend));
        float baseR = 2.95 * uBeamRadius * gentleSwell * nozzleTaper * endTaper * tipSharp * (1.0 - 0.18 * sm(6.0, 6.38, uOutroTime));
        vec3 p = beamCenterOffset(sWorld) + vec3(radial.x * baseR, sWorld * uBeamLength, radial.z * baseR);
        vS = sWorld;
        vRadial = radial;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * radial);
        if (uBeamActive <= 0.001) wp = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying float vS;
      varying vec3 vRadial;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = sm(1.96, 2.03, uTime) * (1.0 - sm(6.02, 6.38, uOutroTime));
        if (vis <= 0.002) discard;

        float groundFade = groundFadeMask(vWorldPos.y, 0.08, 1.15);
        if (groundFade <= 0.005) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 Vperp = V - uBeamAxis * dot(V, uBeamAxis);
        Vperp = length(Vperp) > 0.001 ? normalize(Vperp) : V;
        float cylNdv = clamp(dot(normalize(vWorldNormal), Vperp), 0.0, 1.0);
        float rDist = sqrt(max(0.0, 1.0 - cylNdv * cylNdv));

        float mist = fbm3(vec3(vRadial.x * 2.2, vS * uLenScale * 7.5 - uTime * 10.5, vRadial.z * 2.2));
        // Strong bright backlight rim with organic misted outer falloff (eliminates soft oval edge on steep rear-side angles!)
        float tightEdgeGlow = sm(0.30, 0.56, rDist) * pow(max(0.0, 1.0 - rDist), 1.80) * (0.74 + 0.46 * mist);
        float broadMist = sm(0.18, 0.58, rDist) * pow(max(0.0, 1.0 - rDist), 2.05) * (0.64 + 0.62 * mist);
        float backlight = tightEdgeGlow * 1.55 + broadMist * 0.82;

        vec3 beamUp = normalize(cross(Vperp, uBeamAxis) + vec3(0.0001));
        float sideSplit = 0.5 + 0.5 * dot(normalize(vWorldNormal), beamUp);
        // Upper edge: blazing vermilion-crimson; Lower edge: luminous royal-violet & celestial cobalt!
        vec3 crimsonGlow = mix(uPrimaryColor * 1.15, vec3(1.0, 0.14, 0.22), 0.58);
        vec3 violetGlow  = mix(uOuterAuraColor * 1.15, vec3(0.20, 0.46, 1.0), sm(0.52, 0.90, rDist) * 0.52 + 0.22);
        vec3 col = mix(violetGlow, crimsonGlow, clamp(sideSplit * 0.86 + (mist - 0.5) * 0.22, 0.0, 1.0));

        float yDist = vS * uBeamLength;
        float endFade = sm(0.35, 2.2, yDist) * (1.0 - sm(max(0.5, uBeamLength - 1.8), uBeamLength, yDist) * 0.42);
        float strength = backlight * vis * endFade * groundFade * 1.48;
        if (strength < 0.004) discard;
        gl_FragColor = vec4(col * strength * (uEmissionPass > 0.5 ? 0.90 : 1.0), strength);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.FrontSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 8;
			beamGroup.add(registerLayer("beam-outer-aura", mesh));
		}
		{
			const geo = trackGeo(createHelixRibbonsGeometry(THREE, 3.2, 96, 1));
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      attribute float aStrand;
      varying vec2 vUv;
      varying float vStrand;
      varying float vS;
      void main() {
        vUv = uv;
        vStrand = aStrand;
        float sLocal = position.y;
        float wOff = position.z;
        float sWorld = sLocal * uExtend;
        vS = sWorld;

        // Dynamic length-scaled turns so corkscrew pitch per meter stays identical at 6m, 12m, 24m, or 50m!
        float dAngDs = 20.10619 * uLenScale;
        float spin = -uTime * 12.0 + aStrand * 1.4;
        float ang = sLocal * dAngDs + aStrand * 3.14159265 + spin;
        float r = (1.72 + 0.18 * sin(sWorld * uLenScale * 9.0 - uTime * 14.0 + aStrand * 3.14)) * uBeamRadius * beamEnvelopeRadius(sLocal);
        r *= (1.0 + 0.35 * sm(6.0, 6.26, uOutroTime));

        // P2-1 FIXED: Camera-facing ribbon width via cross(worldTangent, viewDir) -> ZERO 1px edge-on aliasing lines!
        vec3 radial = vec3(cos(ang), 0.0, sin(ang));
        vec3 pCenterLocal = beamCenterOffset(sWorld) + vec3(radial.x * r, sWorld * uBeamLength, radial.z * r);
        vec3 tanLocal = normalize(vec3(-radial.z * r * dAngDs, uBeamLength * max(0.15, uExtend), radial.x * r * dAngDs));
        vec4 wpCenter = modelMatrix * vec4(pCenterLocal, 1.0);
        vec3 wTan = normalize(mat3(modelMatrix) * tanLocal);
        vec3 viewDir = normalize(cameraPosition - wpCenter.xyz);
        vec3 side = normalize(cross(wTan, viewDir) + vec3(0.0001));
        float ribbonW = (0.115 + 0.038 * uBeamRadius) * (1.0 - sm(6.0, 6.26, uOutroTime)) * length(modelMatrix[0].xyz);
        vec3 wp = wpCenter.xyz + side * (wOff * ribbonW);
        if (uBeamActive <= 0.001) wp = wpCenter.xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vStrand;
      varying float vS;
      void main() {
        float vis = sm(2.01, 2.12, uTime) * (1.0 - sm(6.00, 6.26, uOutroTime));
        if (vis <= 0.002) discard;
        float across = clamp(1.0 - abs(vUv.x * 2.0 - 1.0), 0.0, 1.0);
        float n = fbm2(vec2(vUv.x * 2.5, vS * uLenScale * 15.0 - uTime * 24.0 + vStrand * 7.0));
        float gap = sm(0.26, 0.56, n);
        float strip = pow(across, 1.65) * gap;
        float yDist = vS * uBeamLength;
        float ends = sm(0.50, 1.50, yDist) * (1.0 - sm(max(1.0, uBeamLength - 1.3), uBeamLength, yDist));
        float alpha = strip * ends * vis * 0.86;
        if (alpha < 0.02) discard;

        vec3 col = vStrand < 0.5
          ? mix(uPrimaryColor * 1.38, uCoreColor * 1.12, pow(across, 2.5) * 0.65)
          : mix(uOuterAuraColor * 1.38, uPrimaryColor * 1.28, pow(across, 2.0) * 0.72);
        gl_FragColor = vec4(col * alpha * (uEmissionPass > 0.5 ? 0.90 : 1.0), alpha);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 22;
			beamGroup.add(registerLayer("beam-helix-ribbons", mesh));
		}
		{
			const geo = makeInstancedGeo(createShockCollarGeometry(THREE, 24), 8);
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        float collarActive = sm(2.00, 2.04, uTime) * (1.0 - sm(5.96, 6.24, uOutroTime));
        float age = fract((uTime - 2.0) * 1.02 + aSeed.x);
        float sPos = mix(0.06, 0.90, age);
        float reached = sm(sPos, sPos + 0.05, uExtend);
        float alive = collarActive * reached * sm(0.0, 0.10, age) * (1.0 - sm(0.70, 1.0, age));
        vLife = alive;

        // P2-2 FIXED: Cleanly outside the dark void sheath (ZERO blurry pink patches smearing over black ink!)
        float expand = (0.98 + age * 0.28) * uBeamRadius * beamEnvelopeRadius(sPos);
        float spin = uTime * 3.1 + aSeed.w * 6.283;
        float cs = cos(spin), sn = sin(spin);
        float angV = atan(position.z, position.x);
        float fangDisp = 0.86 + 0.30 * fbm2(vec2(angV * 3.8 + aSeed.x * 13.0, uv.y * 3.2 - uTime * 8.0));
        vec3 local = vec3(
          (position.x * cs - position.z * sn) * expand * fangDisp,
          position.y * (0.58 + age * 0.32),
          (position.x * sn + position.z * cs) * expand * fangDisp
        );
        vec3 p = beamCenterOffset(sPos) + vec3(0.0, sPos * uBeamLength, 0.0) + local;
        if (alive <= 0.001) p = vec3(0.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        if (vLife <= 0.002) discard;
        // Shatter >65% of circumference into razor-sharp swept Mach shock teeth (NO smooth circular leading bubble rim!)
        float theta = vUv.x * 6.2831853;
        float nFine = fbm2(vec2(cos(theta) * 3.6 + vSeed * 9.0, sin(theta) * 3.6 + vUv.y * 4.8 - uTime * 12.0));
        float teeth = sin(theta * 5.0 + vSeed * 19.0 + nFine * 3.0) * 0.5 + 0.5;
        float shardMask = sm(0.70, 0.89, teeth * 0.62 + nFine * 0.58);
        float raggedSweep = sm(0.06, 0.16, vUv.y + (nFine - 0.5) * 0.12) * (1.0 - sm(0.20 + nFine * 0.30, 0.72, vUv.y));
        float alpha = shardMask * raggedSweep * vLife * 0.52;
        if (alpha < 0.02) discard;

        float tipHot = 1.0 - sm(0.05, 0.34, vUv.y);
        vec3 col = mix(uPrimaryColor * 1.38, uCoreColor * 1.16, tipHot * shardMask * 0.78);
        gl_FragColor = vec4(col * alpha * (uEmissionPass > 0.5 ? 0.66 : 1.0), alpha);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 19;
			beamGroup.add(registerLayer("beam-shock-collars", mesh));
		}
		{
			const geo = makeInstancedGeo(createSleekWindSlashGeometry(THREE, 12), 16);
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        float bladeActive = sm(2.04, 2.14, uTime) * (1.0 - sm(5.98, 6.28, uOutroTime));
        float rate = 1.45 + aSeed.z * 0.85;
        float age = fract((uTime - 2.0) * rate + aSeed.x);
        float sPos = mix(0.06, 0.90, age);
        float reached = sm(sPos, sPos + 0.04, uExtend);
        float alive = bladeActive * reached * sm(0.0, 0.14, age) * (1.0 - sm(0.70, 1.0, age));
        vLife = alive;

        float spin = aSeed.x * 6.28318 + age * (aSeed.w > 0.5 ? 7.8 : -7.8);
        float cs = cos(spin), sn = sin(spin);
        // Tightly skims outside the dark sheath (1.56..1.98) — sleek hypersonic slipstream whip-slashes (ZERO giant arched bubbles!)
        float radScale = (1.56 + 0.32 * aSeed.z + age * 0.14) * uBeamRadius * beamEnvelopeRadius(sPos);
        float yStretch = (0.95 + 0.55 * aSeed.w) * uBeamRadius;

        vec3 local = vec3(
          (position.x * cs - position.z * sn) * radScale,
          position.y * yStretch,
          (position.x * sn + position.z * cs) * radScale
        );
        vec3 p = beamCenterOffset(sPos) + vec3(0.0, sPos * uBeamLength, 0.0) + local;
        if (alive <= 0.001) p = vec3(0.0);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      varying vec3 vWorldPos;
      void main() {
        if (vLife <= 0.002) discard;
        float gFade = groundFadeMask(vWorldPos.y, 0.10, 0.55);
        if (gFade <= 0.01) discard;
        float tipFade = pow(sin(vUv.x * 3.14159), 1.15);
        float n = fbm2(vec2(vUv.x * 8.5 - uTime * 15.0 + vSeed * 15.0, vUv.y * 5.0));
        // Razor wind-shear filament streaking along slipstream (NO wide translucent glass dome hood!)
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float windBlade = pow(across, 1.75) * sm(0.28, 0.72, n);
        float hotEdge = pow(across, 3.0);
        float alpha = tipFade * windBlade * vLife * gFade * 0.74;
        if (alpha < 0.02) discard;

        vec3 tint = fract(vSeed * 7.3) < 0.55 ? uPrimaryColor * 1.4 : uOuterAuraColor * 1.4;
        vec3 col = mix(tint, uCoreColor * 1.15, hotEdge * 0.72);
        gl_FragColor = vec4(col * alpha * (uEmissionPass > 0.5 ? 0.78 : 1.0), alpha);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 23;
			beamGroup.add(registerLayer("beam-orbital-blades", mesh));
		}
		{
			const geo = makeInstancedGeo(new THREE.PlaneGeometry(1, 1), 250);
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vAlpha;
      varying float vSeed;
      varying float vAge;
      void main() {
        vUv = uv;
        vSeed = aSeed.x;

        float fireWindow = sm(2.01, 2.07, uTime);
        float rate = 1.15 + aSeed.y * 0.95;
        float tLocal = max(0.0, uTime - 2.0);
        float rawCycle = tLocal * rate + aSeed.z * 5.0;
        float age = uTime <= uSustainEnd ? fract(rawCycle) : clamp(fract((uSustainEnd - 2.0) * rate + aSeed.z * 5.0) + (uTime - uSustainEnd) * 1.85, 0.0, 1.0);
        vAge = age;

        float sSpawn = mix(0.03, 0.96, aSeed.w);
        float reached = sm(sSpawn, sSpawn + 0.035, uExtend);
        float sCur = clamp(sSpawn + age * (0.055 / max(0.5, uLenScale)), 0.0, 0.98);

        vec3 centerLocal = beamCenterOffset(sCur) + vec3(0.0, sCur * uBeamLength, 0.0);
        vec3 centerWorld = (modelMatrix * vec4(centerLocal, 1.0)).xyz;
        vec3 V = normalize(cameraPosition - centerWorld);
        vec3 Vperp = normalize(V - uBeamAxis * dot(V, uBeamAxis) + vec3(0.0001));
        vec3 flankAxis = normalize(cross(Vperp, uBeamAxis) + vec3(0.0001));

        float sideSign = aSeed.x < 0.5 ? -1.0 : 1.0;
        float isDetached = step(0.45, aSeed.y);
        float baseOffset = mix(1.08 + aSeed.y * 0.34, 1.32 + age * (0.50 + aSeed.z * 0.58), isDetached);
        float scaleWorld = length(modelMatrix[0].xyz);
        float envR = uBeamRadius * beamEnvelopeRadius(sCur) * scaleWorld;
        float flankDist = (baseOffset + uOutro * 0.52) * envR;
        float depthScatter = (fract(aSeed.x * 13.7) - 0.5) * 0.45 * envR;

        vec3 wpCenter = centerWorld + flankAxis * (sideSign * flankDist) + Vperp * depthScatter;
        wpCenter.y = clampAboveGround(wpCenter.y + (age * 0.18 + uOutro * 0.68) * (0.35 + aSeed.y * 0.75), 0.14);

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float rot = aSeed.x * 6.283 + age * (aSeed.z > 0.5 ? 1.8 : -1.8);
        float cs = cos(rot), sn = sin(rot);
        vec2 stretched = vec2(position.x * (0.75 + 0.55 * fract(aSeed.y * 7.3)), position.y);
        vec2 rPos = mat2(cs, -sn, sn, cs) * stretched;

        float sizeTier = pow(aSeed.z, 1.65);
        float clotSize = mix(0.12, 0.88, sizeTier) * mix(1.15, 0.85, isDetached) * uBeamRadius
                       * (0.72 + 0.45 * sin(age * 3.14159)) * scaleWorld;
        vec3 wp = wpCenter + (camRight * rPos.x + camUp * rPos.y) * clotSize;

        float fade = reached * sm(0.0, 0.08, age) * (1.0 - sm(0.68, 1.0, age)) * fireWindow * (1.0 - sm(6.24, 6.50, uOutroTime));
        vAlpha = fade;
        if (fade <= 0.001) wp = wpCenter;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vAlpha;
      varying float vSeed;
      varying float vAge;
      void main() {
        if (vAlpha <= 0.002) discard;
        vec2 q = vUv * 2.0 - 1.0;
        if (dot(q, q) > 0.96) discard;

        vec2 sOff = vec2(vSeed * 23.1, vSeed * 13.7);
        vec2 warp = vec2(fbm2(q * 3.2 + sOff) - 0.5, fbm2(q * 3.2 + sOff + 7.4) - 0.5);
        vec2 p = q + warp * (0.48 * uInkTurb);
        float a1 = vSeed * 6.28318;
        float d0 = length(p - vec2(cos(a1) * 0.14, sin(a1) * 0.12)) / 0.46;
        float d1 = length(p - vec2(-cos(a1 + 0.9) * 0.24, sin(a1 + 1.5) * 0.20)) / 0.34;
        float d2 = length(p - vec2(sin(a1 * 2.0) * 0.22, -cos(a1) * 0.22)) / 0.28;
        float sdf = min(min(d0, d1), d2);

        float grit = vnoise2(p * 8.5 + sOff * 1.5);
        float shape = (1.0 - sdf) + (grit - 0.5) * 0.34;
        float erode = 0.08 + vAge * 0.32 + uOutro * 0.38;
        float inkMask = sm(erode, erode + 0.10, shape);
        if (inkMask < 0.05) discard;

        vec3 col = uVoidInkColor + vec3(0.012, 0.001, 0.015) * grit;
        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(vec3(0.0), inkMask * vAlpha * 0.98);
        } else {
          gl_FragColor = vec4(col, inkMask * vAlpha * 0.985);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 21;
			mesh.userData.dabSkipEmit = true;
			beamGroup.add(registerLayer("beam-ink-clots", mesh));
		}
		{
			const geo = makeInstancedGeo(createRibbonStripGeometry(THREE, 16), 22);
			const mat = makeShaderMat(GLSL_BEAM_DEFORM + `
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;

      vec3 evalBaseBolt(float seg, float boltRand, vec4 s, float isOrbBolt) {
        if (isOrbBolt > 0.5) {
          float a0 = boltRand * 6.28318;
          float a1 = a0 + (s.z > 0.5 ? 1.55 : -1.55);
          float ang = mix(a0, a1, seg);
          float elev = (s.y - 0.34) * 1.70 + sin(seg * 3.14159) * (boltRand - 0.5) * 0.85;
          float rad = mix(1.48, 2.60, sin(seg * 3.14159)) * mix(1.0, 0.76, uCompress) * (1.0 + 0.14 * uBeamActive);
          return vec3(cos(ang) * rad, elev * rad * 0.55 + 0.35 * uBeamActive, sin(ang) * rad);
        } else {
          float span = (0.25 + s.y * 0.25) / max(0.65, sqrt(uLenScale));
          float sStart = fract(boltRand * 3.7 + s.z) * max(0.12, 0.96 - span);
          float sEnd = min(0.98, sStart + span);
          float sCur = mix(sStart, sEnd, seg) * max(0.05, uExtend);
          float ang = boltRand * 6.28318 + seg * (s.z > 0.5 ? 1.55 : -1.55);
          float rad = (1.72 + 0.58 * sin(seg * 3.14159)) * uBeamRadius * beamEnvelopeRadius(sCur);
          return beamCenterOffset(sCur) + vec3(cos(ang) * rad, sCur * uBeamLength, sin(ang) * rad);
        }
      }

      vec3 evalBoltPos(float seg, float stepIdx, float boltRand, vec4 s, float isOrbBolt) {
        vec3 baseP = evalBaseBolt(seg, boltRand, s, isOrbBolt);
        vec3 tanDir = normalize(evalBaseBolt(min(1.0, seg + 0.04), boltRand, s, isOrbBolt) - evalBaseBolt(max(0.0, seg - 0.04), boltRand, s, isOrbBolt) + vec3(0.0001));
        vec3 refUp = abs(tanDir.y) > 0.88 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 orthoA = normalize(cross(tanDir, refUp));
        vec3 orthoB = cross(tanDir, orthoA);

        float endPin = sin(seg * 3.14159);
        float segId = floor(seg * 18.0 + 0.5);
        float jA = (hash12(vec2(floor(segId * 0.5) + stepIdx * 11.0, s.x * 37.0)) - 0.5) * 0.44
                 + (hash12(vec2(segId + stepIdx * 13.0, s.x * 41.0)) - 0.5) * 0.22;
        float jB = (hash12(vec2(floor(segId * 0.5) + stepIdx * 17.0, s.y * 47.0)) - 0.5) * 0.44
                 + (hash12(vec2(segId + stepIdx * 19.0, s.y * 53.0)) - 0.5) * 0.22;
        return baseP + (orthoA * jA + orthoB * jB) * endPin;
      }

      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        float stepIdx = floor(uTime * 15.0 + aSeed.x * 17.0);
        float boltRand = hash12(vec2(stepIdx, aSeed.y * 91.3));
        // Split cleanly by instance seed (NO hard uTime < 2.00 snap!): orb bolts crackle straight through launch!
        float isOrbBolt = step(aSeed.w, 0.26);
        float orbLife  = sm(0.38, 0.85, uTime) * (1.0 - sm(6.36, 6.66, uOutroTime)) * mix(0.95, 0.62, sm(2.15, 2.60, uTime));
        float beamLife = sm(1.98, 2.06, uTime) * (1.0 - sm(6.00, 6.26, uOutroTime));
        float duty = step(0.40, fract(boltRand * 7.13));
        vLife = (isOrbBolt > 0.5 ? orbLife : beamLife) * duty;

        float seg = uv.x;
        vec3 pCurr = evalBoltPos(seg, stepIdx, boltRand, aSeed, isOrbBolt);
        vec3 pPrev = evalBoltPos(max(0.0, seg - 0.0555), stepIdx, boltRand, aSeed, isOrbBolt);
        vec3 pNext = evalBoltPos(min(1.0, seg + 0.0555), stepIdx, boltRand, aSeed, isOrbBolt);

        vec4 wpCenter = modelMatrix * vec4(pCurr, 1.0);
        wpCenter.y = clampAboveGround(wpCenter.y, 0.18);
        vec3 segDir = normalize(mat3(modelMatrix) * (pNext - pPrev) + vec3(0.0001));
        vec3 viewDir = normalize(cameraPosition - wpCenter.xyz);
        vec3 sideDir = normalize(cross(segDir, viewDir) + vec3(0.0001));

        // P2-1 FIXED: Richer anime hand-drawn width rhythm (crisp crackling knots + razor needle tips!)
        float endTaper = pow(max(0.0, sin(seg * 3.14159)), 0.72);
        float strokeRhythm = 0.65 + 0.68 * hash12(vec2(floor(seg * 9.0) + stepIdx * 3.0, aSeed.x * 29.0));
        float boltWidth = (0.024 + 0.062 * endTaper * strokeRhythm) * length(modelMatrix[0].xyz);
        vec3 wp = wpCenter.xyz + sideDir * position.y * boltWidth;
        if (vLife <= 0.001) wp = wpCenter.xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        if (vLife <= 0.002) discard;
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float hotHeart = pow(across, 2.8);
        float softHalo = pow(across, 1.15);
        float endFade = sm(0.0, 0.12, vUv.x) * (1.0 - sm(0.88, 1.0, vUv.x));
        float alpha = softHalo * endFade * vLife;
        if (alpha < 0.02) discard;

        vec3 tint = fract(vSeed * 9.7) < 0.62 ? uPrimaryColor * 1.45 : uOuterAuraColor * 1.45;
        vec3 col = mix(tint, uCoreColor * 1.25, hotHeart);
        gl_FragColor = vec4(col * alpha * (uEmissionPass > 0.5 ? 0.96 : 1.0), alpha);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 24;
			beamGroup.add(registerLayer("beam-void-lightning", mesh));
		}
		{
			const crackGeo = makeInstancedGeo(new THREE.PlaneGeometry(1, 1), 22);
			const crackMat = makeShaderMat(GLSL_BEAM_DEFORM + `
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        float rate = 0.72 + aSeed.z * 0.45;
        float age = uTime <= uSustainEnd
          ? fract(uTime * rate + aSeed.x * 4.0)
          : clamp(fract(uSustainEnd * rate + aSeed.x * 4.0) + (uTime - uSustainEnd) * 1.45, 0.0, 1.0);

        vec3 wpCenter;
        float sc = length(modelMatrix[0].xyz);
        // Split cleanly by instance seed (ZERO hard uTime < 2.02 disappearance gap!): orb cracks persist straight through launch!
        float isOrbCrack = step(aSeed.z, 0.28);
        if (isOrbCrack > 0.5) {
          vec3 orbWorld = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float th = aSeed.x * 6.28318 + uTime * 0.25;
          float dist = mix(3.1 + aSeed.w * 2.1, 2.55 + aSeed.w * 1.6, uCompress) * sc;
          wpCenter = orbWorld + (camR * cos(th) + camU * sin(th)) * dist;
          wpCenter.y = clampAboveGround(wpCenter.y, 0.45);
          vLife = sm(0.45, 0.92, uTime) * sm(0.0, 0.14, age) * (1.0 - sm(0.66, 1.0, age)) * (1.0 - sm(6.36, 6.66, uOutroTime)) * mix(1.0, 0.65, sm(2.15, 2.65, uTime));
        } else {
          float sCur = mix(0.08, 0.90, aSeed.w);
          float reached = sm(sCur, sCur + 0.05, uExtend);
          vec3 centerLocal = beamCenterOffset(sCur) + vec3(0.0, sCur * uBeamLength, 0.0);
          vec3 centerWorld = (modelMatrix * vec4(centerLocal, 1.0)).xyz;
          vec3 V = normalize(cameraPosition - centerWorld);
          vec3 Vperp = normalize(V - uBeamAxis * dot(V, uBeamAxis) + vec3(0.0001));
          vec3 flankAxis = normalize(cross(Vperp, uBeamAxis) + vec3(0.0001));
          float sideSign = aSeed.x < 0.5 ? -1.0 : 1.0;
          float envR = uBeamRadius * beamEnvelopeRadius(sCur) * sc;
          float flankDist = (1.72 + aSeed.y * 1.45) * envR;
          float depthScatter = (fract(aSeed.x * 19.3) - 0.5) * 0.45 * envR;
          wpCenter = centerWorld + flankAxis * (sideSign * flankDist) + Vperp * depthScatter;
          wpCenter.y = clampAboveGround(wpCenter.y, 0.42);
          vLife = reached * sm(1.98, 2.10, uTime) * sm(0.0, 0.14, age) * (1.0 - sm(0.66, 1.0, age)) * (1.0 - sm(6.00, 6.26, uOutroTime));
        }

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float rot = aSeed.y * 3.14159 - 0.60;
        float cs = cos(rot), sn = sin(rot);
        vec2 rp = mat2(cs, -sn, sn, cs) * vec2(position.x * 1.22, position.y * 0.56);
        float sz = (0.48 + aSeed.z * 0.44) * sc;
        vec3 wp = wpCenter + (camRight * rp.x + camUp * rp.y) * sz;
        if (vLife <= 0.002) wp = wpCenter;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        if (vLife <= 0.003) discard;
        vec2 q = vUv * 2.0 - 1.0;
        float endEnv = max(0.0, 1.0 - q.x * q.x);
        // Piecewise-linear sharp angular glass/space fracture (NEVER smooth wiggly neon worms!)
        float segU = (q.x * 0.5 + 0.5) * 4.5;
        float i0 = floor(segU);
        float f0 = fract(segU);
        float y0 = (hash12(vec2(i0, vSeed * 43.1)) - 0.5) * 0.68;
        float y1 = (hash12(vec2(i0 + 1.0, vSeed * 43.1)) - 0.5) * 0.68;
        float mainPath = mix(y0, y1, f0) * endEnv;
        float dMain = abs(q.y - mainPath);

        // Secondary crisp forked hairline glass fracture branching off mid-crack!
        float forkX = (fract(vSeed * 11.3) - 0.5) * 0.45;
        float forkDir = fract(vSeed * 5.7) < 0.5 ? 1.0 : -1.0;
        float forkLen = (q.x - forkX) * forkDir;
        float forkSlope = (fract(vSeed * 17.9) < 0.5 ? 0.85 : -0.85);
        float forkMask = step(0.0, forkLen) * (1.0 - sm(0.28, 0.58, forkLen));
        float dFork = abs(q.y - (mainPath + forkLen * forkSlope));

        // P2-2 FIXED: Pure pitch-black jagged glass/space fracture + tiny central snap pinpoint spark (ZERO blue-white wishbone hairpins!)
        float fwMain = clamp(fwidth(dMain), 0.012, 0.032);
        float fwFork = clamp(fwidth(dFork), 0.012, 0.028);
        float centerSplit = pow(endEnv, 1.75);
        float slitHalfW = (0.016 + 0.075 * centerSplit) * (0.78 + 0.44 * hash12(vec2(i0, vSeed * 19.0)));
        float voidCore = 1.0 - sm(slitHalfW * 0.40, slitHalfW + fwMain * 0.55, dMain);
        float forkDark = (1.0 - sm(0.008, 0.028 + fwFork * 0.65, dFork)) * forkMask * 0.88 * centerSplit;
        float darkFissure = clamp(voidCore + forkDark, 0.0, 1.0);
        // Strictly localized pinpoint snap glint right at the fracture origin (NO glowing parallel rails along the crack!)
        float centerSnap = exp(-q.x * q.x * 28.0) * (1.0 - sm(0.0, slitHalfW * 1.35 + fwMain, dMain));
        float alpha = clamp(darkFissure * 0.96 + centerSnap * 0.65, 0.0, 1.0) * vLife;
        if (alpha < 0.03) discard;

        vec3 snapCol = mix(uOuterAuraColor * 1.25, uCoreColor * 1.15, centerSnap * 0.65);
        vec3 col = mix(uVoidInkColor, snapCol, clamp(centerSnap * (1.0 - darkFissure * 0.82), 0.0, 0.90));
        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(snapCol * centerSnap * (1.0 - darkFissure * 0.80) * 0.55, alpha);
        } else {
          gl_FragColor = vec4(col, alpha * 0.94);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const crackMesh = new THREE.Mesh(crackGeo, crackMat);
			crackMesh.renderOrder = 21;
			crackMesh.userData.dabSkipEmit = true;
			beamGroup.add(registerLayer("beam-void-rifts", crackMesh));
			const starGeo = makeInstancedGeo(new THREE.PlaneGeometry(1, 1), 88);
			const starMat = makeShaderMat(GLSL_BEAM_DEFORM + `
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        float rate = 0.52 + aSeed.z * 0.42;
        float age = uTime <= uSustainEnd
          ? fract(uTime * rate + aSeed.x * 4.0)
          : clamp(fract(uSustainEnd * rate + aSeed.x * 4.0) + (uTime - uSustainEnd) * 0.85, 0.0, 1.0);

        vec3 wpCenter;
        float sc = length(modelMatrix[0].xyz);
        // Split cleanly by instance seed (ZERO hard uTime < 2.02 blink!): orb halo stardust swirls continuously through launch!
        float isOrbStar = step(aSeed.w, 0.26);
        if (isOrbStar > 0.5) {
          float th = aSeed.x * 6.28318 + uTime * (0.65 + aSeed.y * 0.55);
          float recoilPush = 1.0 + 0.36 * sm(1.98, 2.24, uTime) * (1.0 - sm(2.35, 3.05, uTime));
          float dist = mix(2.2 + aSeed.z * 3.4, 1.65 + aSeed.z * 2.0, uCompress) * recoilPush;
          vec3 pLoc = vec3(cos(th) * dist, (aSeed.y - 0.35) * 3.8, sin(th) * dist);
          wpCenter = (modelMatrix * vec4(pLoc, 1.0)).xyz;
          wpCenter.y = clampAboveGround(wpCenter.y + uOutro * 1.35, 0.28);
          vLife = sm(0.25, 0.75, uTime) * sm(0.0, 0.16, age) * (1.0 - sm(0.76, 1.0, age)) * (1.0 - sm(6.58, 6.96, uOutroTime));
        } else {
          float sCur = mix(0.04, 0.96, fract(aSeed.w * 2.63));
          float reached = sm(sCur, sCur + 0.05, uExtend);
          float ang = aSeed.x * 6.28318 + uTime * (aSeed.z > 0.5 ? 0.45 : -0.45);
          float rad = (2.05 + aSeed.y * 2.35 + uOutro * 0.95) * uBeamRadius;
          vec3 pLoc = beamCenterOffset(sCur) + vec3(cos(ang) * rad, sCur * uBeamLength, sin(ang) * rad);
          wpCenter = (modelMatrix * vec4(pLoc, 1.0)).xyz;
          wpCenter.y = clampAboveGround(wpCenter.y + age * 0.72 + uOutro * 1.55 * (0.4 + aSeed.z), 0.26);
          vLife = reached * sm(1.98, 2.10, uTime) * sm(0.0, 0.15, age) * (1.0 - sm(0.72, 1.0, age)) * (1.0 - sm(6.24, 6.58, uOutroTime));
        }

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float sz = (0.20 + aSeed.z * 0.28) * sc;
        vec3 wp = wpCenter + (camRight * position.x + camUp * position.y) * sz;
        if (vLife <= 0.002) wp = wpCenter;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        if (vLife <= 0.002) discard;
        vec2 q = vUv * 2.0 - 1.0;
        vec2 aq = abs(q);
        float star = exp(-pow(aq.x, 0.60) * 3.6 - pow(aq.y, 0.60) * 3.6);
        float softDot = exp(-dot(q, q) * 11.0);
        float twinkle = 0.62 + 0.38 * sin(uTime * 13.0 + vSeed * 41.0);
        float a = clamp(star * 0.95 + softDot * 0.85, 0.0, 1.0) * vLife * twinkle * 0.82;
        if (a < 0.015) discard;
        vec3 tint = fract(vSeed * 11.3) < 0.55 ? uPrimaryColor * 1.35 : mix(uOuterAuraColor * 1.4, vec3(0.32, 0.72, 1.0), 0.45);
        vec3 col = mix(tint, uCoreColor * 1.15, softDot * 0.75);
        gl_FragColor = vec4(col * a * (uEmissionPass > 0.5 ? 0.78 : 1.0), a);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const starMesh = new THREE.Mesh(starGeo, starMat);
			starMesh.renderOrder = 25;
			beamGroup.add(registerLayer("beam-void-rifts", starMesh));
		}
		{
			const geo = makeInstancedGeo(new THREE.PlaneGeometry(1, 1), 5);
			geo.setAttribute("aIdx", new THREE.InstancedBufferAttribute(new Float32Array([
				0,
				1,
				2,
				3,
				4
			]), 1));
			const mat = makeShaderMat(`
      attribute float aIdx;
      varying vec2 vUv;
      varying float vLife;
      void main() {
        vUv = uv;
        vec3 anchor = uEmitterLocal + uBeamAxis * 0.95;
        float sz = 1.0;
        float life = 0.0;

        if (aIdx < 0.5) {
          // 0: Colossal launch ignition anamorphic flare at muzzle (1.94..2.42s)
          anchor = uEmitterLocal + uBeamAxis * 1.15;
          float burst = sm(1.94, 2.00, uTime) * (1.0 - sm(2.04, 2.42, uTime));
          sz = mix(2.4, 8.6, sm(1.94, 2.08, uTime)) * uOrbScale;
          life = burst * 0.95;
        } else if (aIdx < 1.5) {
          // 1: Sustained horizontal muzzle glint closing right after beam cuts off (1.98..6.46s)
          anchor = uEmitterLocal + uBeamAxis * 1.12;
          sz = (3.8 * (0.78 + 0.25 * sin(uTime * 19.0))) * uOrbScale;
          life = sm(1.98, 2.06, uTime) * (1.0 - sm(6.14, 6.46, uOutroTime)) * 0.52;
        } else if (aIdx < 2.5) {
          // 2: Cataclysmic impact contact ignition flare (2.15..2.56s)
          anchor = uTargetLocal + vec3(0.0, 0.72, 0.0);
          float burst = sm(2.15, 2.19, uTime) * (1.0 - sm(2.22, 2.58, uTime));
          sz = mix(2.8, 8.8, sm(2.15, 2.28, uTime)) * uImpactScale;
          life = burst * 0.94;
        } else if (aIdx < 3.5) {
          // 3: Sustained ground impact anamorphic flare (2.18..6.26s)
          anchor = uTargetLocal + vec3(0.0, 0.62, 0.0);
          sz = (4.2 * (0.80 + 0.24 * sin(uTime * 16.0 + 1.3))) * uImpactScale;
          life = sm(2.16, 2.26, uTime) * (1.0 - sm(6.02, 6.26, uOutroTime)) * 0.48;
        } else {
          // 4: Pre-launch critical compression glint handing off seamlessly into launch flare (1.55..2.16s)
          anchor = uEmitterLocal + uBeamAxis * 1.05;
          sz = mix(1.5, 5.2, max(uCompress, sm(1.94, 2.02, uTime))) * uOrbScale;
          life = sm(1.55, 1.94, uTime) * (1.0 - sm(2.02, 2.16, uTime)) * 0.88;
        }

        vLife = life;
        vec4 wpCenter = modelMatrix * vec4(anchor, 1.0);
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float rot = (aIdx < 2.5 ? 0.12 : -0.14) + sin(uTime * 2.5 + aIdx) * 0.05;
        float cs = cos(rot), sn = sin(rot);
        vec2 rp = mat2(cs, -sn, sn, cs) * position.xy;
        vec3 wp = wpCenter.xyz + (camRight * rp.x + camUp * rp.y) * sz * length(modelMatrix[0].xyz);
        if (life <= 0.002) wp = wpCenter.xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      void main() {
        if (vLife <= 0.002) discard;
        vec2 q = vUv * 2.0 - 1.0;
        vec2 aq = abs(q);
        float anamorph = exp(-aq.y * 30.0) * exp(-aq.x * 2.3) * (1.0 - sm(0.85, 1.0, aq.x));
        float vertical = exp(-aq.x * 26.0) * exp(-aq.y * 3.8) * (1.0 - sm(0.76, 1.0, aq.y));
        vec2 diag = abs(vec2(q.x + q.y, q.x - q.y)) * 0.7071;
        float crossDiag = (exp(-diag.y * 28.0) * exp(-diag.x * 4.8) + exp(-diag.x * 28.0) * exp(-diag.y * 4.8)) * 0.44;
        float center = exp(-dot(q, q) * 34.0);
        float flare = clamp(anamorph * 0.95 + vertical * 0.68 + crossDiag + center * 0.80, 0.0, 1.0);
        float alpha = flare * vLife * 0.78;
        if (alpha < 0.015) discard;

        vec3 tint = mix(uPrimaryColor * 1.35, uOuterAuraColor * 1.25, sm(0.2, 0.8, aq.x));
        vec3 col = mix(tint, uCoreColor * 1.18, clamp(center + anamorph * 0.55 + vertical * 0.42, 0.0, 1.0));
        gl_FragColor = vec4(col * alpha * (uEmissionPass > 0.5 ? 0.70 : 1.0), alpha);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 27;
			root.add(registerLayer("beam-star-flares", mesh));
		}
		{
			const funnelGeo = trackGeo(createMuzzleFunnelGeometry(THREE, 32, 5));
			const funnelMat = makeShaderMat(`
      varying vec2 vUv;
      varying vec3 vRadial;
      void main() {
        vUv = uv;
        vec3 rad = normalize(vec3(position.x, 0.0, position.z) + vec3(0.0001));
        vRadial = rad;
        float burst = sm(1.98, 2.06, uTime);
        float pulse = 0.94 + 0.16 * sin(uTime * 24.0 - uv.y * 5.0);
        float shut = 1.0 - sm(6.12, 6.44, uOutroTime);
        float n = fbm3(vec3(rad.x * 3.4, uv.y * 4.5 - uTime * 11.0, rad.z * 3.4));
        vec3 p = vec3(
          position.x * (0.76 + 0.34 * n * uInkTurb) * uBeamRadius * pulse * burst * shut,
          position.y * (0.85 + 0.22 * burst) * shut + 1.06,
          position.z * (0.76 + 0.34 * n * uInkTurb) * uBeamRadius * pulse * burst * shut
        );
        if (burst <= 0.001 || shut <= 0.001) p = vec3(0.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying vec3 vRadial;
      void main() {
        float vis = sm(1.98, 2.04, uTime) * (1.0 - sm(6.12, 6.44, uOutroTime));
        if (vis <= 0.002) discard;
        float streak = fbm3(vec3(vRadial.x * 4.8, vUv.y * 5.5 - uTime * 16.0, vRadial.z * 4.8));
        float fine   = vnoise3(vec3(vRadial.x * 11.0, vUv.y * 9.0 - uTime * 22.0, vRadial.z * 11.0));
        float shape  = streak * 0.68 + fine * 0.32;

        float throat = sm(0.0, 0.16, vUv.y);
        float tailTorn = sm(0.28 + vUv.y * 0.50, 0.52 + vUv.y * 0.50, shape);
        float alpha = throat * tailTorn * (1.0 - sm(0.84, 1.0, vUv.y)) * vis;
        if (alpha < 0.02) discard;

        float darkSkirt = sm(0.44, 0.80, vUv.y);
        vec3 col = mix(uCoreColor * 1.10, uPrimaryColor * 1.32, sm(0.08, 0.42, vUv.y));
        col = mix(col, uVoidInkColor, darkSkirt * 0.90);
        if (uEmissionPass > 0.5) {
          vec3 emit = mix(uCoreColor, uPrimaryColor, sm(0.08, 0.40, vUv.y)) * (1.0 - darkSkirt * 0.94) * 0.88;
          gl_FragColor = vec4(emit * alpha, alpha);
        } else {
          gl_FragColor = vec4(col, alpha * 0.94);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const funnelMesh = new THREE.Mesh(funnelGeo, funnelMat);
			funnelMesh.renderOrder = 22;
			beamGroup.add(registerLayer("muzzle-recoil-burst", funnelMesh));
		}
		{
			const domeGeo = trackGeo(new THREE.SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI * .54));
			const domeMat = makeShaderMat(`
      varying vec3 vUnit;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vec3 unit = normalize(position);
        float ang = atan(unit.z, unit.x);
        float boil = fbm3(unit * 4.4 + vec3(0.0, -uTime * 10.5, uTime * 2.8));
        // Fierce outward radial starburst plasma fangs shattering any circular silhouette!
        float fangs = pow(max(0.0, 0.5 + 0.5 * sin(ang * 7.0 + uTime * 9.0)), 2.2) * 0.42
                    + pow(max(0.0, 0.5 + 0.5 * sin(ang * 13.0 - uTime * 14.0 + 1.2)), 2.8) * 0.30;
        float skirtFlare = 1.0 - unit.y * 0.58;
        float erupt = sm(2.15, 2.22, uTime);
        float surge = 1.0 + 0.24 * (1.0 - sm(2.16, 2.46, uTime)) + 0.08 * sin(uTime * 18.0);
        float collapse = 1.0 - sm(6.00, 6.40, uOutroTime);
        float r = (1.04 * erupt * surge * collapse) * uImpactScale * (0.64 + 0.52 * boil * uInkTurb + fangs * skirtFlare);
        vec3 p = vec3(unit.x * r * 1.12, max(0.0, unit.y * r * 0.88), unit.z * r * 1.12);
        vUnit = unit;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * unit);
        if (erupt <= 0.001 || collapse <= 0.001) wp = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec3 vUnit;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        float vis = sm(2.15, 2.20, uTime) * (1.0 - sm(6.02, 6.40, uOutroTime));
        if (vis <= 0.002) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float n1 = fbm3(vec3(vUnit.x * 5.0, vUnit.y * 2.8 - uTime * 12.0, vUnit.z * 5.0));
        float n2 = vnoise3(vec3(vUnit.x * 11.5, vUnit.y * 6.5 - uTime * 19.0, vUnit.z * 11.5));
        float jag = n1 * 0.62 + n2 * 0.38;
        float cool = 1.0 - sm(5.98, 6.26, uOutroTime);

        float erode = sm(6.02, 6.40, uOutroTime) * 1.15;
        if (jag < erode) discard;

        // Tear silhouette well inside geometric dome boundary -> ZERO round disc or polygonal circle outline!
        float coreShape = ndv * 0.86 + (jag - 0.44) * 0.94;
        float alpha = sm(0.24, 0.44, coreShape) * sm(0.0, 0.14, vUnit.y) * vis;
        if (alpha < 0.03) discard;

        // Concentrate blinding white strictly inside ragged star-heart (~45%), wrapped by blazing crimson plasma tongues!
        float whiteHeart = sm(0.56, 0.78, ndv * 0.92 + (jag - 0.46) * 0.74) * cool;
        vec3 col = mix(uVoidInkColor, uPrimaryColor * 1.62 * cool, clamp(sm(0.24, 0.50, coreShape), 0.0, 1.0));
        col = mix(col, uCoreColor * 1.24, clamp(whiteHeart, 0.0, 1.0));

        if (uEmissionPass > 0.5) {
          vec3 emit = mix(uPrimaryColor * 1.15, uCoreColor * 1.16, whiteHeart) * sm(0.26, 0.54, coreShape) * cool;
          gl_FragColor = vec4(emit, alpha);
        } else {
          gl_FragColor = vec4(col, alpha * 0.96);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.FrontSide
			});
			const domeMesh = new THREE.Mesh(domeGeo, domeMat);
			domeMesh.renderOrder = 22;
			impactGroup.add(registerLayer("impact-contact-core", domeMesh));
			const crownGeo = trackGeo(new THREE.CylinderGeometry(3.85, .78, 2.35, 32, 8, true));
			crownGeo.translate(0, 1.15, 0);
			const crownMat = makeShaderMat(`
      varying vec2 vUv;
      varying vec3 vRadial;
      varying vec3 vRadialW;
      void main() {
        vUv = uv;
        vec3 rad = normalize(vec3(position.x, 0.0, position.z));
        vRadial = rad;
        vRadialW = normalize(mat3(modelMatrix) * rad);
        float erupt = sm(2.15, 2.25, uTime) * (1.0 - sm(6.02, 6.44, uOutroTime));
        float n = fbm3(vec3(rad.x * 3.4, uv.y * 4.4 - uTime * 11.5, rad.z * 3.4));
        vec3 p = position * uImpactScale * (0.84 + 0.36 * n * uInkTurb) * erupt;
        if (erupt <= 0.001) p = vec3(0.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying vec3 vRadial;
      varying vec3 vRadialW;
      void main() {
        float vis = sm(2.15, 2.23, uTime) * (1.0 - sm(6.02, 6.44, uOutroTime));
        if (vis <= 0.002) discard;
        vec3 radW = normalize(vRadialW);
        float beamGap = 1.0 - 0.68 * sm(0.54, 0.92, dot(radW, -uBeamAxis)) * (1.0 - vUv.y);
        float n1 = fbm3(vec3(vRadial.x * 4.0, vUv.y * 5.8 - uTime * 13.5, vRadial.z * 4.0));
        float n2 = vnoise3(vec3(vRadial.x * 9.5, vUv.y * 10.5 - uTime * 19.0, vRadial.z * 9.5));
        float n = n1 * 0.64 + n2 * 0.36;
        // Steep jagged charcoal splash fangs
        float tongues = sm(0.22 + vUv.y * 0.60, 0.42 + vUv.y * 0.60, n);
        float outroErode = sm(6.02, 6.44, uOutroTime) * 1.12;
        if (n < outroErode) discard;
        float baseMask = sm(0.0, 0.14, vUv.y) * (1.0 - sm(0.68, 1.0, vUv.y));
        float alpha = tongues * baseMask * beamGap * vis * 0.96;
        if (alpha < 0.03) discard;

        float cool = 1.0 - sm(5.98, 6.24, uOutroTime);
        float darkFangs = sm(0.14, 0.46, vUv.y + (0.5 - n1) * 0.28);
        darkFangs = mix(darkFangs, 0.98, 1.0 - cool);
        vec3 col = mix(uPrimaryColor * 1.48 * cool, uVoidInkColor, clamp(darkFangs * 0.98, 0.0, 0.995));
        col = mix(col, uCoreColor * 1.16, (1.0 - sm(0.0, 0.16, vUv.y)) * 0.60 * cool);
        if (uEmissionPass > 0.5) {
          vec3 emit = mix(uPrimaryColor, uCoreColor, 1.0 - sm(0.0, 0.18, vUv.y)) * (1.0 - darkFangs * 0.98) * 0.92 * cool;
          gl_FragColor = vec4(emit, alpha);
        } else {
          gl_FragColor = vec4(col, alpha);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const crownMesh = new THREE.Mesh(crownGeo, crownMat);
			crownMesh.renderOrder = 23;
			impactGroup.add(registerLayer("impact-contact-core", crownMesh));
		}
		{
			const geo = makeInstancedGeo(createCrossedPlumeGeometry(THREE, 8), 10);
			const mat = makeShaderMat(`
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        float tImp = max(0.0, uTime - 2.18);
        float rate = 0.78 + aSeed.y * 0.45;
        float age = uTime <= (uSustainEnd - 0.05)
          ? fract(tImp * rate + aSeed.z * 3.0)
          : clamp(fract((uSustainEnd - 2.23) * rate + aSeed.z * 3.0) + (uTime - (uSustainEnd - 0.05)) * 1.35, 0.0, 1.0);
        float win = sm(2.18, 2.30, uTime) * (1.0 - sm(6.02, 6.40, uOutroTime));
        vLife = win * sm(0.0, 0.14, age) * (1.0 - sm(0.58, 1.0, age));

        // Tight ring right over the molten crater fissures -> 100% framed inside default 16:9 viewport!
        float az = mix(-2.10, 2.10, aSeed.x);
        float ringR = (1.68 + aSeed.w * 1.42) * uImpactScale;
        vec3 baseLocal = vec3(cos(az) * ringR + 0.10, 0.0, sin(az) * ringR);

        float h = (2.52 + aSeed.y * 2.48) * sm(0.0, 0.26, age) * uImpactScale;
        float w = (0.94 + aSeed.z * 0.66) * uImpactScale;
        float rot = aSeed.x * 6.283 + uTime * 0.4;
        float cs = cos(rot), sn = sin(rot);

        // Lean outward from blast epicenter + organic boiling sway
        vec3 outLean = vec3(cos(az) * 0.34, 1.0, sin(az) * 0.34);
        float sway = sin(position.y * 5.8 - uTime * 11.2 + aSeed.x * 17.0) * 0.26 * position.y;
        vec3 horiz = vec3(position.x * cs - position.z * sn, 0.0, position.x * sn + position.z * cs) * w;
        vec3 localP = baseLocal + outLean * (position.y * h) + horiz + vec3(cos(az + 1.57) * sway, 0.0, sin(az + 1.57) * sway);
        if (vLife <= 0.001) localP = baseLocal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(localP, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      varying float vSeed;
      void main() {
        if (vLife <= 0.002) discard;
        // Warp UV.x aggressively with scrolling turbulent fBM so flame edges tear jaggedly WELL INSIDE the quad -> ZERO straight cone fins!
        float warpX = (fbm2(vec2(vUv.x * 3.2 + vSeed * 19.0, vUv.y * 4.8 - uTime * 9.5)) - 0.5) * 0.50 * uInkTurb;
        float qx = clamp(vUv.x + warpX, 0.0, 1.0);
        float across = 1.0 - abs(qx * 2.0 - 1.0);
        float rawEdgeGuard = sm(0.04, 0.22, 1.0 - abs(vUv.x * 2.0 - 1.0));
        float n1 = fbm2(vec2(qx * 4.6 + vSeed * 13.0, vUv.y * 5.6 - uTime * 10.5));
        float n2 = vnoise2(vec2(qx * 12.0, vUv.y * 13.0 - uTime * 18.0));
        float fire = n1 * 0.62 + n2 * 0.38;

        float outroErode = sm(6.02, 6.40, uOutroTime) * 0.92;
        if (fire < outroErode) discard;

        float shape = pow(across, 1.55) * (0.18 + 1.24 * fire * uInkTurb) - vUv.y * 0.48;
        float mask = sm(0.22, 0.40, shape) * rawEdgeGuard * sm(0.04, 0.24, vUv.y) * (1.0 - sm(0.68, 1.0, vUv.y));
        float alpha = mask * vLife * 0.94;
        if (alpha < 0.03) discard;

        // Rapid cooling on 5.98..6.24s -> blazing crimson volcanic flame turns into smoldering dark charcoal wisps!
        float cool = 1.0 - sm(5.98, 6.24, uOutroTime);
        float darkChar = sm(0.14, 0.46, vUv.y + (0.50 - n1) * 0.34);
        darkChar = mix(darkChar, 0.97, 1.0 - cool);
        float hotVent = (1.0 - sm(0.04, 0.20, vUv.y)) * pow(across, 1.65) * cool;

        vec3 col = mix(uPrimaryColor * 1.40 * cool, uVoidInkColor, clamp(darkChar * 0.97, 0.0, 0.99));
        col = mix(col, uCoreColor * 1.14, hotVent * 0.72);
        if (uEmissionPass > 0.5) {
          vec3 emit = mix(uPrimaryColor * 1.02, uCoreColor, hotVent * 0.68) * (1.0 - darkChar * 0.98) * 0.82 * cool;
          gl_FragColor = vec4(emit, alpha);
        } else {
          gl_FragColor = vec4(col, alpha);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 19;
			impactGroup.add(registerLayer("impact-cataclysm-pillars", mesh));
		}
		{
			const geo = trackGeo(new THREE.PlaneGeometry(9.9, 9.9));
			geo.rotateX(-Math.PI / 2);
			const mat = makeShaderMat(`
      varying vec2 vPos;
      void main() {
        vPos = position.xz / 5.8;
        float s = uImpactScale;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x * s, 0.055, position.z * s, 1.0);
      }
    `, `
      varying vec2 vPos;
      void main() {
        float waveOn = sm(2.15, 2.20, uTime) * (1.0 - sm(5.96, 6.40, uOutroTime));
        if (waveOn <= 0.002) discard;
        float r = length(vPos);
        if (r > 0.85) discard;

        float ang = atan(vPos.y, vPos.x);
        float tImp = max(0.0, uTime - 2.15);

        // P1-A FIXED: 100% periodic razor-needle hypersonic blast rays + knife-tapered supersonic crescents (ZERO blunt daisy petals, ZERO ±π seam, ZERO detached squiggles!)
        vec2 dir = vPos / max(1e-4, r);
        float flowA = fbm2(dir * 4.6 + vec2(r * 2.2 - uTime * 5.8, uTime * 0.7));
        float flowB = vnoise2(dir * 9.5 + vec2(r * 3.4 - uTime * 8.5, -uTime * 1.1));
        // Razor-needle supersonic speed rays (exact integer harmonics 16 & 26 -> mathematically seamless at ±π!)
        float ray1 = pow(max(0.0, 0.5 + 0.5 * sin(ang * 16.0 + (flowA - 0.5) * 2.6)), 16.0);
        float ray2 = pow(max(0.0, 0.5 + 0.5 * sin(ang * 26.0 - (flowB - 0.5) * 2.2 + 1.3)), 20.0);
        float lenMod1 = 0.28 + 0.28 * sm(0.26, 0.78, fbm2(dir * 3.4 - uTime * 0.9));
        float lenMod2 = 0.22 + 0.22 * sm(0.30, 0.80, fbm2(dir * 5.0 + uTime * 1.2 + 5.1));
        float windNeedles = clamp(
          ray1 * sm(0.08, 0.16, r) * (1.0 - sm(lenMod1 * 0.42, lenMod1, r)) * 1.15 +
          ray2 * sm(0.07, 0.14, r) * (1.0 - sm(lenMod2 * 0.42, lenMod2, r)) * 0.85,
          0.0, 1.0
        );

        // Tight knife-tapered supersonic shock crescents hugging the blast collar (max r <= 0.72, razor leading edge + swift inner wake!)
        float w1 = fract(tImp * 1.75);
        float w2 = fract(tImp * 1.75 + 0.5);
        float a1 = ang - uTime * 4.2 + r * 1.4;
        float a2 = ang + uTime * 3.5 - r * 1.2;
        float gust1 = (fbm2(vec2(cos(a1) * 2.6, sin(a1) * 2.6) + vec2(uTime * 0.4, 2.1)) - 0.5) * 0.055;
        float gust2 = (fbm2(vec2(cos(a2) * 3.0, sin(a2) * 3.0) + vec2(-uTime * 0.35, 7.4)) - 0.5) * 0.050;
        float r1 = 0.15 + (1.0 - pow(max(1e-4, 1.0 - w1), 2.2)) * 0.54;
        float r2 = 0.15 + (1.0 - pow(max(1e-4, 1.0 - w2), 2.2)) * 0.54;
        float tipTaper1 = pow(sm(0.46, 0.96, 0.5 + 0.5 * sin(a1 * 3.0)), 2.2);
        float tipTaper2 = pow(sm(0.48, 0.96, 0.5 + 0.5 * sin(a2 * 4.0 + 1.1)), 2.2);
        float d1 = r + gust1 - r1;
        float d2 = r + gust2 - r2;
        float wake1 = sm(-0.075 * tipTaper1 - 0.006, 0.0, d1) * (1.0 - sm(0.0, 0.014 * tipTaper1 + 0.004, d1));
        float wake2 = sm(-0.065 * tipTaper2 - 0.006, 0.0, d2) * (1.0 - sm(0.0, 0.012 * tipTaper2 + 0.004, d2));
        float arc1 = wake1 * tipTaper1 * pow(max(1e-4, 1.0 - w1), 1.45) * (0.45 + 0.55 * flowA);
        float arc2 = wake2 * tipTaper2 * pow(max(1e-4, 1.0 - w2), 1.45) * (0.45 + 0.55 * flowB);
        float arcs = clamp((arc1 + arc2) * 0.92 + windNeedles * 0.88, 0.0, 1.0) * (1.0 - sm(0.68, 0.84, r));

        // Jagged incandescent contact bounce pool directly under the beam core
        float hotPool = exp(-r * r * (30.0 + (flowA - 0.5) * 10.0)) * (0.72 + 0.45 * flowB);
        float alpha = clamp(arcs * 0.88 + hotPool * 0.94, 0.0, 1.0) * waveOn;
        if (alpha < 0.02) discard;

        vec3 arcCol = mix(uOuterAuraColor * 1.35, uPrimaryColor * 1.48, 0.65);
        vec3 col = mix(arcCol, uCoreColor * 1.22, clamp(hotPool * 0.92 + arcs * 0.42, 0.0, 1.0));
        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(col * (arcs * 0.78 + hotPool * 0.92), alpha);
        } else {
          gl_FragColor = vec4(col, alpha);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 11;
			impactGroup.add(registerLayer("impact-ground-waves", mesh));
		}
		{
			const geo = makeInstancedGeo(new THREE.PlaneGeometry(1, 1), 180);
			const mat = makeShaderMat(`
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying float vLife;
      varying float vHeat;
      void main() {
        vUv = uv;
        vec3 pLocal = vec3(0.0);
        vec3 vel = vec3(0.0, 1.0, 0.0);
        float alive = 0.0;
        float heat = 1.0;

        // 3 strictly mutually exclusive pools (ZERO branch-switching pop at ANY millisecond of the 7s timeline!):
        //   Pool A (aSeed.y < 0.26, ~57 sparks): Continuous reactor intake rushing into black hole 0.18..6.20s (peaks 1.98s -> sustains beam!)
        //   Pool B (0.26..0.42,     ~35 sparks): Explosive muzzle recoil spark burst blasting outward right on 1.97..2.65s launch!
        //   Pool C (aSeed.y >= 0.42,~128 sparks): High-arc ballistic impact sparks erupting from crater 2.15..6.96s!
        float isIntakeSpark = step(aSeed.y, 0.26);
        float isRecoilSpark = step(0.26, aSeed.y) * step(aSeed.y, 0.42);
        float isEmitter = max(isIntakeSpark, isRecoilSpark);

        if (isIntakeSpark > 0.5) {
          float fireMode = sm(1.98, 2.38, uTime);
          float win = sm(0.18, 0.48, uTime) * (1.0 - sm(6.34, 6.64, uOutroTime)) * mix(1.0 + 0.28 * uCompress, 0.54, fireMode);
          float age = fract(uTime * (0.98 + fract(aSeed.y * 11.3) * 0.78) + aSeed.x);
          float ease = age * age;
          float th = aSeed.x * 6.28318 + ease * 1.5;
          float cosPhi = mix(-0.32, 0.94, aSeed.z);
          float sinPhi = sqrt(max(0.0, 1.0 - cosPhi * cosPhi));
          vec3 dir = vec3(sinPhi * cos(th), cosPhi, sinPhi * sin(th));
          float dist = mix((5.2 + aSeed.w * 2.0) * mix(1.0, 0.78, fireMode), 0.78, ease);
          pLocal = dir * dist;
          vel = -dir * (4.2 + ease * 14.0);
          alive = win * sm(0.0, 0.12, age) * (1.0 - sm(0.82, 1.0, age));
          heat = 0.65 + 0.35 * ease;
        } else if (isRecoilSpark > 0.5) {
          float bDur = 0.48 + aSeed.w * 0.24;
          float bAge = clamp((uTime - 1.97) / bDur, 0.0, 1.0);
          float burstOn = step(1.97, uTime) * step(bAge, 0.999);
          float drag = 1.0 - pow(1.0 - bAge, 2.4);
          float th = aSeed.x * 6.28318;
          float cosPhi = mix(-0.32, 0.94, aSeed.z);
          float sinPhi = sqrt(max(0.0, 1.0 - cosPhi * cosPhi));
          vec3 dir = normalize(vec3(sinPhi * cos(th), cosPhi * 0.85, sinPhi * sin(th)) - uBeamAxis * 0.35);
          float dist = mix(1.05, 5.6 + aSeed.w * 2.6, drag);
          pLocal = dir * dist;
          vel = dir * (14.5 * (1.0 - bAge * 0.72));
          alive = burstOn * sm(0.0, 0.06, bAge) * (1.0 - sm(0.55, 1.0, bAge));
          heat = 1.0 - bAge * 0.65;
        } else {
          float tImp = max(0.0, uTime - 2.15);
          float rate = 1.05 + fract(aSeed.y * 5.3) * 0.85;
          float age = uTime <= uSustainEnd
            ? fract(tImp * rate + aSeed.x * 3.0)
            : clamp(fract((uSustainEnd - 2.15) * rate + aSeed.x * 3.0) + (uTime - uSustainEnd) * 1.75, 0.0, 1.0);
          float win = sm(2.15, 2.19, uTime) * (1.0 - sm(6.14, 6.52, uOutroTime));

          float az = aSeed.x * 6.28318;
          float spdH = 3.6 + aSeed.z * 8.8;
          float spdY = 5.0 + aSeed.w * 8.4;
          float dragT = (1.0 - exp(-age * 2.1)) / 2.1;
          vec3 v0 = vec3(cos(az) * spdH, spdY, sin(az) * spdH);
          vec3 grav = vec3(0.0, -13.5, 0.0);
          pLocal = v0 * dragT + 0.5 * grav * age * age;
          pLocal.y = max(0.08, pLocal.y);
          vel = v0 * exp(-age * 2.1) + grav * age;
          alive = win * sm(0.0, 0.06, age) * (1.0 - sm(0.68, 1.0, age));
          heat = 1.0 - age * 0.72;
        }

        vLife = alive;
        vHeat = heat;

        vec3 anchor = isEmitter > 0.5 ? uEmitterLocal : uTargetLocal;
        vec4 wpCenter = modelMatrix * vec4(anchor + pLocal, 1.0);
        wpCenter.y = clampAboveGround(wpCenter.y, 0.14);
        vec3 wVel = normalize(mat3(modelMatrix) * vel + vec3(0.0001));
        vec3 viewDir = normalize(cameraPosition - wpCenter.xyz);
        vec3 side = normalize(cross(wVel, viewDir) + vec3(0.0001));

        float sc = length(modelMatrix[0].xyz);
        float len = (0.38 + 0.84 * aSeed.z) * (0.65 + 0.55 * heat) * sc;
        float wid = (0.040 + 0.045 * aSeed.w) * sc;
        vec3 wp = wpCenter.xyz + wVel * (position.x * len) + side * (position.y * wid);
        wp.y = clampAboveGround(wp.y, 0.08);
        if (alive <= 0.001) wp = wpCenter.xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying float vLife;
      varying float vHeat;
      void main() {
        if (vLife <= 0.002) discard;
        float along = sm(0.0, 0.75, vUv.x) * (1.0 - sm(0.86, 1.0, vUv.x));
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float core = pow(across, 2.4) * sm(0.45, 0.92, vUv.x);
        float alpha = along * pow(across, 1.35) * vLife;
        if (alpha < 0.015) discard;
        vec3 col = mix(uOuterAuraColor, mix(uPrimaryColor * 1.28, uCoreColor * 1.18, core * vHeat), sm(0.15, 0.8, vUv.x));
        gl_FragColor = vec4(col * alpha * (uEmissionPass > 0.5 ? 0.96 : 1.0), alpha);
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				additive: true
			});
			const sparkMesh = new THREE.Mesh(geo, mat);
			sparkMesh.renderOrder = 26;
			root.add(registerLayer("impact-sparks-streaks", sparkMesh));
		}
		{
			const shardGeo = makeInstancedGeo(createWatertightRockChunkGeometry(THREE), 36);
			const shardMat = makeShaderMat(`
      attribute vec4 aSeed;
      varying vec3 vWorldPos;
      varying float vLife;
      varying float vHeat;
      void main() {
        float tImp = max(0.0, uTime - 2.16);
        float rate = 0.54 + aSeed.y * 0.36;
        float age = uTime <= (uSustainEnd - 0.05)
          ? fract(tImp * rate + aSeed.x * 2.0)
          : clamp(fract((uSustainEnd - 2.21) * rate + aSeed.x * 2.0) + (uTime - (uSustainEnd - 0.05)) * 1.55, 0.0, 1.0);
        float win = sm(2.16, 2.20, uTime) * (1.0 - sm(6.14, 6.52, uOutroTime));
        vLife = win * sm(0.0, 0.05, age) * (1.0 - sm(0.76, 1.0, age));
        vHeat = 1.0 - sm(0.0, 0.62, age);

        float az = mix(-2.25, 2.25, aSeed.x);
        float spdH = 2.6 + aSeed.z * 5.6;
        float spdY = 4.6 + aSeed.w * 6.2;
        vec3 center = vec3(
          cos(az) * spdH * age + 0.35,
          max(0.08, spdY * age - 8.8 * age * age),
          sin(az) * spdH * age
        );

        float rx = age * (4.5 + aSeed.y * 7.5) + aSeed.x * 6.28;
        float ry = age * (3.8 + aSeed.z * 6.8) + aSeed.w * 6.28;
        float cx = cos(rx), sx = sin(rx), cy = cos(ry), sy = sin(ry);
        mat3 rot = mat3(
           cy,     0.0, sy,
           sx*sy,  cx, -sx*cy,
          -cx*sy,  sx,  cx*cy
        );
        vec3 aniso = vec3(0.70 + aSeed.x * 0.75, 0.48 + aSeed.y * 0.58, 0.58 + aSeed.z * 0.68);
        float sz = (0.068 + aSeed.w * 0.115) * uImpactScale * (1.0 - sm(0.78, 1.0, age));
        vec3 local = center + (rot * (position * aniso)) * sz;
        vec4 wp = modelMatrix * vec4(local, 1.0);
        vWorldPos = wp.xyz;
        if (vLife <= 0.001) wp = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `, `
      varying vec3 vWorldPos;
      varying float vLife;
      varying float vHeat;
      void main() {
        if (vLife <= 0.002) discard;
        vec3 fn = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        vec3 V = normalize(cameraPosition - vWorldPos);
        float keyL = max(0.0, dot(fn, normalize(vec3(-0.45, 0.88, 0.42))));
        float craterBounce = max(0.0, dot(fn, normalize(vec3(0.0, -1.0, 0.0))));
        float edgeRim = pow(1.0 - clamp(abs(dot(fn, V)), 0.0, 1.0), 3.0);

        vec3 obsidian = mix(uVoidInkColor, vec3(0.055, 0.025, 0.072), keyL * 0.48);
        vec3 molten = uPrimaryColor * (craterBounce * 0.62 + edgeRim * 0.50) * (0.40 + 0.65 * vHeat);
        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(molten * 0.55 * vLife, vLife);
        } else {
          gl_FragColor = vec4(obsidian + molten, vLife);
        }
      }
    `, {
				transparent: true,
				depthWrite: true,
				side: THREE.FrontSide
			});
			const shardMesh = new THREE.Mesh(shardGeo, shardMat);
			shardMesh.renderOrder = 24;
			shardMesh.userData.dabSkipEmit = true;
			impactGroup.add(registerLayer("impact-dark-shards", shardMesh));
			const smokeGeo = makeInstancedGeo(new THREE.PlaneGeometry(1, 1), 34);
			const smokeMat = makeShaderMat(`
      attribute vec4 aSeed;
      varying vec2 vUv;
      varying vec2 vScreenQ;
      varying vec2 vCoreDir2D;
      varying float vAlpha;
      varying float vAge;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed.x;
        float tImp = max(0.0, uTime - 2.18);
        float rate = 0.62 + aSeed.y * 0.36;
        float age = uTime <= uSustainEnd
          ? fract(tImp * rate + aSeed.z * 3.0)
          : clamp(fract((uSustainEnd - 2.18) * rate + aSeed.z * 3.0) + (uTime - uSustainEnd) * 1.35, 0.0, 1.0);
        vAge = age;
        float win = sm(2.16, 2.28, uTime) * (1.0 - sm(6.18, 6.72, uOutroTime));
        vAlpha = win * sm(0.0, 0.14, age) * (1.0 - sm(0.56, 1.0, age));

        // Cohesive dense churning volcanic blast collar tightly hugging the active impact crater (ZERO 8m detached stickers!)
        float az = aSeed.x * 6.2831853;
        float ease = 1.0 - pow(max(1e-4, 1.0 - age), 1.85);
        float rad = (1.12 + ease * (2.35 + aSeed.w * 1.10)) * uImpactScale;
        float lift = 0.26 + pow(max(1e-4, age), 1.30) * (1.75 + aSeed.y * 1.15);
        vec3 pLocal = vec3(cos(az) * rad, lift, sin(az) * rad);
        vec4 wpCenter = modelMatrix * vec4(pLocal, 1.0);
        vec3 wpCore = (modelMatrix * vec4(0.0, 0.45, 0.0, 1.0)).xyz;

        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float rot = aSeed.z * 6.283 + age * (aSeed.x > 0.5 ? 0.95 : -0.95);
        float cs = cos(rot), sn = sin(rot);
        vec2 rp = mat2(cs, -sn, sn, cs) * position.xy;
        vScreenQ = rp * 2.0;
        vec3 toCoreW = normalize(wpCore - wpCenter.xyz + vec3(0.0001));
        vec2 coreProj = vec2(dot(toCoreW, camRight), dot(toCoreW, camUp));
        vCoreDir2D = length(coreProj) > 1e-4 ? normalize(coreProj) : vec2(0.0, -1.0);

        float sz = (1.20 + ease * 1.55) * uImpactScale * length(modelMatrix[0].xyz);
        vec3 wp = wpCenter.xyz + (camRight * rp.x + camUp * rp.y) * sz;
        if (vAlpha <= 0.001) wp = wpCenter.xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `, `
      varying vec2 vUv;
      varying vec2 vScreenQ;
      varying vec2 vCoreDir2D;
      varying float vAlpha;
      varying float vAge;
      varying float vSeed;
      void main() {
        if (vAlpha <= 0.002) discard;
        vec2 q = vUv * 2.0 - 1.0;
        if (dot(q, q) > 0.96) discard;

        vec2 seedOff = vec2(vSeed * 19.3, vSeed * 11.7);
        vec2 warp = vec2(
          fbm2(q * 2.6 + seedOff + vec2(0.0, -uTime * 1.2)) - 0.5,
          fbm2(q * 2.6 + seedOff + vec2(5.7, -uTime * 1.2)) - 0.5
        );
        vec2 p = q + warp * 0.36;
        float a1 = vSeed * 6.28318;
        float d0 = length(p - vec2(0.0, 0.04)) / 0.54;
        float d1 = length(p - vec2(cos(a1) * 0.28, sin(a1) * 0.22 + 0.08)) / 0.40;
        float d2 = length(p - vec2(-cos(a1 + 1.2) * 0.28, -0.10)) / 0.42;
        float d3 = length(p - vec2(sin(a1) * 0.20, -0.22)) / 0.36;
        float sdf = min(min(d0, d1), min(d2, d3));

        float detail = fbm2(p * 4.8 + seedOff * 1.4 - vec2(0.0, uTime * 1.6));
        float density = (1.0 - sdf) + (detail - 0.5) * 0.26;
        float thresh = 0.12 + vAge * 0.32;
        float mask = sm(thresh, thresh + 0.14, density);
        if (mask < 0.04) discard;

        // Deep abyssal charcoal ash palette (NEVER dusty brown-grey stickers!)
        float celBand = sm(thresh + 0.18, thresh + 0.36, density + vScreenQ.y * 0.14);
        // TRUE world-space core-facing rim highlight (ignores billboard rotation!)
        float facingCore = sm(0.10, 0.85, dot(normalize(vScreenQ + vec2(0.0001)), vCoreDir2D));
        float rimBand = (1.0 - sm(thresh + 0.06, thresh + 0.34, density));
        float coreRimHeat = facingCore * (0.35 + 0.65 * rimBand) * (1.0 - vAge * 0.80) * (1.0 - sm(5.98, 6.32, uOutroTime));

        vec3 deepAsh  = vec3(0.0025, 0.0018, 0.0055);
        vec3 litPlume = vec3(0.014, 0.010, 0.024);
        vec3 soot = mix(deepAsh, litPlume, celBand * 0.82);
        vec3 col = mix(soot, uPrimaryColor * 1.15, clamp(coreRimHeat * (0.45 + 0.35 * detail), 0.0, 0.72));

        if (uEmissionPass > 0.5) {
          gl_FragColor = vec4(uPrimaryColor * coreRimHeat * 0.36, mask * vAlpha * 0.84);
        } else {
          gl_FragColor = vec4(col, mask * vAlpha * 0.86);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide
			});
			const smokeMesh = new THREE.Mesh(smokeGeo, smokeMat);
			smokeMesh.renderOrder = 12;
			smokeMesh.userData.dabSkipEmit = true;
			impactGroup.add(registerLayer("impact-dark-shards", smokeMesh));
		}
		let trailLast = -1;
		const trailPrevPos = [
			settings.targetPos[0],
			settings.targetPos[1],
			settings.targetPos[2]
		];
		function resetTrailBounds(x, y, z) {
			trailMin[0] = trailMax[0] = x;
			trailMin[1] = trailMax[1] = y;
			trailMin[2] = trailMax[2] = z;
		}
		function expandTrailBounds(x, y, z) {
			if (x < trailMin[0]) trailMin[0] = x;
			else if (x > trailMax[0]) trailMax[0] = x;
			if (y < trailMin[1]) trailMin[1] = y;
			else if (y > trailMax[1]) trailMax[1] = y;
			if (z < trailMin[2]) trailMin[2] = z;
			else if (z > trailMax[2]) trailMax[2] = z;
		}
		function recordTrail() {
			const idx = Math.min(127, Math.max(0, Math.floor(elapsed / trailDt)));
			const tp = settings.targetPos;
			const tx = tp[0], ty = tp[1], tz = tp[2];
			let dirty = false;
			if (trailLast < 0 || idx < trailLast) {
				for (let i = 0; i < TRAIL_N; i++) {
					const o = i * 4;
					trailTexData[o] = tx;
					trailTexData[o + 1] = ty;
					trailTexData[o + 2] = tz;
					trailTexData[o + 3] = 1;
				}
				resetTrailBounds(tx, ty, tz);
				dirty = true;
			} else if (idx > trailLast) {
				const span = idx - trailLast;
				for (let k = trailLast + 1; k <= idx; k++) {
					const f = (k - trailLast) / span;
					const o = k * 4;
					trailTexData[o] = trailPrevPos[0] + (tx - trailPrevPos[0]) * f;
					trailTexData[o + 1] = trailPrevPos[1] + (ty - trailPrevPos[1]) * f;
					trailTexData[o + 2] = trailPrevPos[2] + (tz - trailPrevPos[2]) * f;
					trailTexData[o + 3] = 1;
				}
				expandTrailBounds(tx, ty, tz);
				dirty = true;
			} else if (tx !== trailPrevPos[0] || ty !== trailPrevPos[1] || tz !== trailPrevPos[2]) {
				expandTrailBounds(tx, ty, tz);
				dirty = true;
			}
			if (dirty) {
				const oi = idx * 4;
				trailTexData[oi] = tx;
				trailTexData[oi + 1] = ty;
				trailTexData[oi + 2] = tz;
				trailTexData[oi + 3] = 1;
				if (idx + 1 < TRAIL_N) {
					const o1 = (idx + 1) * 4;
					trailTexData[o1] = tx;
					trailTexData[o1 + 1] = ty;
					trailTexData[o1 + 2] = tz;
					trailTexData[o1 + 3] = 1;
				}
				trailTex.needsUpdate = true;
			}
			rockU.uTrailHead.value = idx;
			trailPrevPos[0] = tx;
			trailPrevPos[1] = ty;
			trailPrevPos[2] = tz;
			trailLast = idx;
		}
		function seedTrail(posAtTimeFn) {
			if (disposed || typeof posAtTimeFn !== "function") return;
			const curIdx = Math.min(127, Math.max(0, Math.floor(elapsed / trailDt)));
			const tmp = [
				0,
				0,
				0
			];
			for (let k = 0; k < TRAIL_N; k++) {
				readVec3Like(posAtTimeFn(Math.min(elapsed, k * trailDt)), tmp);
				const o = k * 4;
				trailTexData[o] = tmp[0];
				trailTexData[o + 1] = tmp[1];
				trailTexData[o + 2] = tmp[2];
				trailTexData[o + 3] = 1;
				if (k === 0) resetTrailBounds(tmp[0], tmp[1], tmp[2]);
				else expandTrailBounds(tmp[0], tmp[1], tmp[2]);
			}
			trailTex.needsUpdate = true;
			rockU.uTrailHead.value = curIdx;
			trailPrevPos[0] = settings.targetPos[0];
			trailPrevPos[1] = settings.targetPos[1];
			trailPrevPos[2] = settings.targetPos[2];
			trailLast = curIdx;
		}
		const GLSL_ROCK_COMMON = `
    uniform sampler2D uTrailTex;
    uniform float uTrailHead;
    uniform float uTrailDt;
    uniform mat3 uImpactBasis;
    uniform float uRockScale;
    vec3 trailAt(float tm) {
      float fIdx = clamp(max(tm, 0.0) / max(0.001, uTrailDt), 0.0, max(0.0, uTrailHead));
      float k0 = floor(fIdx);
      float frac = fIdx - k0;
      float u0 = (clamp(k0, 0.0, 127.0) + 0.5) * (1.0 / 128.0);
      float u1 = (clamp(min(k0 + 1.0, uTrailHead), 0.0, 127.0) + 0.5) * (1.0 / 128.0);
      return mix(texture2D(uTrailTex, vec2(u0, 0.5)).xyz, texture2D(uTrailTex, vec2(u1, 0.5)).xyz, frac);
    }
    vec2 trailTangent(float tm, float tTip) {
      vec3 bT = uImpactBasis[0];
      vec3 bB = uImpactBasis[2];
      vec3 dStart = trailAt(min(tTip, 2.95)) - trailAt(2.16);
      vec2 vStart = vec2(dot(dStart, bT), dot(dStart, bB));
      float startDist = length(trailAt(tm) - trailAt(2.16));
      vec3 d = trailAt(min(tTip, tm + 0.26)) - trailAt(max(2.16, tm - 0.26));
      vec2 v = vec2(dot(d, bT), dot(d, bB));
      float useLocal = sm(0.35, 1.15, startDist) * sm(0.06, 0.28, length(v));
      vec2 blended = mix(vStart, v, useLocal);
      if (length(blended) < 0.03) return vec2(1.0, 0.0);
      return normalize(blended);
    }
    mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
    mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
    mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
  `;
		const GLSL_VORONOI_TEX = `
    uniform sampler2D uVoronoiTex;
    vec3 voronoiPlates(vec2 x) {
      vec4 vt = texture2D(uVoronoiTex, x * 0.125);
      return vec3(vt.r * 0.85, vt.g, vt.b);
    }
  `;
		const GLSL_ROCK_FRAG = `
    varying vec3 vWorldPos;
    varying vec3 vUnit;
    varying vec3 vInwardDir;
    varying float vSeed;
    varying float vH;
    varying float vHeat;
    varying float vOn;
    void main() {
      if (vOn < 0.5 || vH < -0.05) discard;
      vec3 rawFn = cross(dFdx(vWorldPos), dFdy(vWorldPos));
      vec3 fn = length(rawFn) > 1e-6 ? normalize(rawFn) : vec3(0.0, 1.0, 0.0);
      vec3 V = normalize(cameraPosition - vWorldPos);
      if (dot(fn, V) < 0.0) fn = -fn;

      // Crisp 2-step anime cel-shaded dark volcanic basalt (rich charcoal-obsidian, NEVER dusty mid-grey!)
      vec3 Lkey  = normalize(vec3(-0.38, 0.88, 0.42));
      vec3 Lfill = normalize(vec3(0.60, 0.22, -0.58));
      float keyL  = max(0.0, dot(fn, Lkey));
      float celL  = sm(0.18, 0.28, keyL) * 0.72 + sm(0.58, 0.68, keyL) * 0.28;
      float fillL = max(0.0, dot(fn, Lfill));
      float downFace   = max(0.0, -fn.y);
      float inwardFace = max(0.0, dot(fn, normalize(vInwardDir + vec3(0.0001))));
      float spec = pow(max(1e-4, dot(reflect(-Lkey, fn), V)), 36.0);
      float rim  = pow(max(1e-4, 1.0 - clamp(dot(fn, V), 0.0, 1.0)), 3.4);

      float grain = fbm3(vUnit * 4.2 + vec3(vSeed * 19.0));
      float cool = 1.0 - sm(5.98, 6.46, uOutroTime);
      float lowZone = 1.0 - sm(0.20, 2.30, vH);

      vec3 shadowBasalt = vec3(0.0025, 0.0018, 0.0055);
      vec3 litBasalt    = vec3(0.0155, 0.0115, 0.0255) * (0.80 + 0.38 * grain);
      vec3 rockCol = mix(shadowBasalt, litBasalt, celL * 0.90 + fillL * 0.14);
      // Cold obsidian top glint + directional magma-trench crimson under-glow strictly on downward & crater-facing facets!
      rockCol += vec3(0.09, 0.07, 0.16) * spec * 0.65;
      float magmaBounce = (downFace * 0.95 + inwardFace * 0.72) * (0.35 + 0.65 * lowZone) * (0.55 + 0.45 * grain) * vHeat * cool;
      vec3 bounceCol = mix(uPrimaryColor * 1.38, uCoreColor * 1.10, sm(0.65, 1.05, magmaBounce) * 0.45) * magmaBounce;
      vec3 rimCol = mix(uOuterAuraColor * 0.75, uPrimaryColor * 1.08, 0.58) * rim * (0.18 + 0.44 * vHeat * cool);

      if (uEmissionPass > 0.5) {
        vec3 emit = bounceCol * 0.65 + rimCol * 0.24;
        gl_FragColor = vec4(emit, 1.0);
      } else {
        gl_FragColor = vec4(rockCol + bounceCol + rimCol, 1.0);
      }
    }
  `;
		{
			const geo = makeInstancedGeo(createTectonicSlabGeometry(THREE), 64);
			const mat = makeShaderMat(GLSL_ROCK_COMMON + `
      attribute vec4 aSeed;
      varying vec3 vWorldPos;
      varying vec3 vUnit;
      varying vec3 vInwardDir;
      varying float vSeed;
      varying float vH;
      varying float vHeat;
      varying float vOn;
      void main() {
        const float P = 4.10;
        float phase = fract(aSeed.x * 1.6180339 + aSeed.z * 0.73) * P;
        float cyc = floor((uTime - 2.16 - phase) / P);
        float spawn = 2.16 + phase + cyc * P;
        float a = uTime - spawn;
        float D = 2.95 + aSeed.z * 1.15;
        float on = step(0.0, cyc) * step(spawn, uSustainEnd - 0.04) * step(a, D);
        vOn = on;

        // Explosive pop-out (0.16s) with anime overshoot; stays standing along full sweep & settles smoothly 6.14..6.80s!
        float x = clamp(a / 0.16, 0.0, 1.0);
        float xm = x - 1.0;
        float rise = 1.0 + 2.85 * xm * xm * xm + 1.85 * xm * xm;
        float sk = max(sm(D - 0.50, D, a), sm(6.14, 6.80, uOutroTime));
        float h = rise * (1.0 - sk);

        vUnit = normalize(position);
        vSeed = aSeed.x;

        float tTip = clamp(uTime, 2.16, uSustainEnd - 0.02);
        vec3 originRoot = trailAt(spawn);
        float sweepDist = length(trailAt(min(tTip, spawn + 0.38)) - trailAt(max(2.16, spawn - 0.38)));
        float isSweeping = sm(0.25, 1.25, sweepDist);

        // Sweep mode: chaotic seismic upheaval along BOTH canyon banks (breaks twin-rail symmetry while keeping center trench open!)
        vec2 tan2 = trailTangent(spawn, tTip);
        vec2 perp2 = vec2(-tan2.y, tan2.x);
        float sideSign = aSeed.x < 0.5 ? -1.0 : 1.0;
        float yawJitter = (fract(aSeed.z * 11.7 + aSeed.x * 5.3) - 0.5) * 0.78;
        vec2 bankDir = normalize(perp2 * sideSign + tan2 * yawJitter);

        // Static mode: dramatic 300° crater amphitheater with lower foreground rim so impact core stays heroically framed!
        float staticAng = fract(aSeed.x * 37.1 + aSeed.z * 5.3 + cyc * 0.37) * 6.2831853;
        float dFront = abs(atan(sin(staticAng - 1.85), cos(staticAng - 1.85)));
        float frontScale = mix(0.45, 1.0, sm(0.25, 0.95, dFront));

        vec2 dir2 = normalize(mix(vec2(cos(staticAng), sin(staticAng)), bankDir, isSweeping));
        float ang = atan(dir2.y, dir2.x);

        float isColossal = step(0.68, aSeed.w);
        float isOutlier = step(0.82, fract(aSeed.y * 9.7 + aSeed.z * 3.1));
        float tierS = mix(
          0.50 + 0.48 * fract(aSeed.w * 2.71),
          0.98 + 0.52 * pow(max(1e-4, (aSeed.w - 0.68) / 0.32), 1.15),
          isColossal
        ) * mix(frontScale, 1.0, isSweeping) * mix(1.0, 0.72, isOutlier);
        float S = tierS * uRockScale;
        float ys = mix(0.76 + aSeed.y * 0.46, 1.04 + aSeed.y * 0.54, isColossal);
        float slabFlat = 0.52 + 0.38 * aSeed.z;
        vec3 local = position * vec3(1.06, ys, slabFlat) * S;

        float quake = (1.0 - x) * 0.12 * sin(a * 115.0 + aSeed.z * 43.0) * S;
        float clusterWave = sin(spawn * 4.7 + sideSign * 2.1) * 0.58;
        float bankR = mix(
          1.95 + 2.35 * fract(aSeed.y * 13.3 + aSeed.x * 7.1) + clusterWave,
          2.65 + 2.10 * fract(aSeed.y * 17.1 + aSeed.z * 3.7) + clusterWave,
          isColossal
        ) + isOutlier * (1.15 + aSeed.y * 0.95);
        bankR = max(2.05, bankR);
        float staticR = mix(2.65 + 1.65 * fract(aSeed.y * 13.3 + aSeed.x * 7.1), 3.10 + 1.75 * fract(aSeed.y * 17.1 + aSeed.z * 3.7), isColossal);
        float rr = mix(staticR, bankR, isSweeping) * uImpactScale;

        float outTilt = (0.28 + 0.68 * fract(aSeed.y * 3.7) + sk * 0.48) * mix(1.0, 1.10, isColossal);
        float roll = (aSeed.z - 0.5) * 0.95;
        vec3 rl = rotY(-ang) * (rotZ(-outTilt) * (rotX(roll) * local));

        float centerY = (h * 0.94 - 0.72) * S * ys;
        vH = centerY + rl.y;
        vec3 pBasis = vec3(cos(ang) * rr + rl.x + quake, vH, sin(ang) * rr + rl.z);
        vec3 pRoot = uImpactBasis * pBasis + originRoot;
        vInwardDir = normalize(mat3(modelMatrix) * (uImpactBasis * vec3(-cos(ang), -0.30, -sin(ang))));
        vHeat = (1.0 - 0.78 * sm(0.0, D, a)) * (1.0 - sm(5.98, 6.46, uOutroTime));
        vec4 wp = modelMatrix * vec4(pRoot, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = on > 0.5 ? projectionMatrix * viewMatrix * wp : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `, GLSL_ROCK_FRAG, {
				transparent: false,
				depthWrite: true,
				side: THREE.FrontSide,
				rockUniforms: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 4;
			root.add(registerLayer("impact-ground-boulders", mesh));
		}
		{
			const geo = makeInstancedGeo(createFracturedShardGeometry(THREE), 76);
			const mat = makeShaderMat(GLSL_ROCK_COMMON + `
      attribute vec4 aSeed;
      varying vec3 vWorldPos;
      varying vec3 vUnit;
      varying vec3 vInwardDir;
      varying float vSeed;
      varying float vH;
      varying float vHeat;
      varying float vOn;
      void main() {
        const float P = 1.85;
        const float G = 25.5;
        float phase = fract(aSeed.x * 1.3247 + aSeed.z * 0.41) * P;
        float cyc = floor((uTime - 2.16 - phase) / P);
        float spawn = 2.16 + phase + cyc * P;
        float a = uTime - spawn;
        float az = fract(aSeed.x * 53.7 + aSeed.w * 11.3 + cyc * 0.61) * 6.2831853;

        float isHero = step(0.84, aSeed.w);
        float spdH = mix(2.6 + aSeed.y * 5.8, 2.0 + aSeed.y * 3.8, isHero);
        float spdY = mix(6.0 + aSeed.z * 6.8, 7.2 + aSeed.z * 5.2, isHero);
        float r0 = 1.15 + aSeed.w * 1.85;

        float tLand = (2.0 * spdY) / G;
        float py = 0.0;
        float horizDist = r0 + spdH * a;
        float landFade = 1.0;
        if (a <= tLand) {
          py = spdY * a - 0.5 * G * a * a;
        } else {
          float bT = a - tLand;
          float spdY2 = spdY * 0.30;
          float tLand2 = (2.0 * spdY2) / G;
          py = spdY2 * bT - 0.5 * G * bT * bT;
          horizDist = r0 + spdH * tLand + spdH * 0.52 * bT;
          landFade = 1.0 - sm(tLand2 * 0.42, tLand2 + 0.04, bT);
        }

        // All airborne rubble finishes cleanly by 6.48s (ZERO mid-air shrunk pebbles lingering at 6.58s!)
        float outroFade = 1.0 - sm(6.02, 6.48, uOutroTime);
        float on = step(0.0, cyc) * step(spawn, uSustainEnd - 0.48) * step(-0.06, py) * step(0.03, landFade) * step(0.02, outroFade);
        vOn = on;
        vUnit = normalize(position);
        vSeed = aSeed.x;

        float baseS = mix(0.11 + 0.24 * pow(max(1e-4, aSeed.w), 1.35), 0.34 + 0.20 * fract(aSeed.w * 7.3), isHero);
        float S = baseS * uRockScale * landFade * outroFade;
        vec3 aniso = vec3(1.12, 0.72 + aSeed.y * 0.45, 0.78 + aSeed.z * 0.45);
        float spinMul = mix(1.0, 0.58, isHero);
        mat3 tumble = rotX(a * (4.2 + aSeed.y * 7.5) * spinMul + aSeed.x * 6.28)
                    * rotY(a * (4.8 + aSeed.z * 6.8) * spinMul + aSeed.w * 6.28);
        vec3 rl = tumble * (position * aniso * S);
        vec3 pBasis = vec3(cos(az) * horizDist, max(0.0, py) + S * 0.22, sin(az) * horizDist) + rl;
        vH = pBasis.y;
        vInwardDir = normalize(mat3(modelMatrix) * (uImpactBasis * vec3(-cos(az), -0.60, -sin(az))));
        vHeat = (1.0 - 0.78 * sm(0.0, 1.35, a)) * (1.0 - sm(5.98, 6.44, uOutroTime));
        vec3 pRoot = uImpactBasis * pBasis + trailAt(spawn);
        vec4 wp = modelMatrix * vec4(pRoot, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = on > 0.5 ? projectionMatrix * viewMatrix * wp : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `, GLSL_ROCK_FRAG, {
				transparent: false,
				depthWrite: true,
				side: THREE.FrontSide,
				rockUniforms: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 4;
			mesh.userData.dabSkipEmit = true;
			root.add(registerLayer("impact-flying-rubble", mesh));
		}
		{
			const geo = trackGeo(createContinuousTrenchRibbonGeometry(THREE, 56, 6, 4));
			const mat = makeShaderMat(GLSL_ROCK_COMMON + `
      varying vec2 vGroundXZ;
      varying float vDistAcross;
      varying float vTipDist;
      varying float vAge;
      varying float vOn;
      void main() {
        float tTip = clamp(uTime, 2.16, uSustainEnd - 0.02);
        float vis = sm(2.15, 2.22, uTime) * (1.0 - sm(6.28, 6.84, uOutroTime));
        vOn = vis;

        float w = position.x;
        float zone = position.y;
        float param = position.z;
        float halfW = 3.95 * uImpactScale * sm(2.15, 2.34, uTime);

        vec3 centerRoot;
        vec2 tan2;
        float xOff = 0.0;
        float zOff = 0.0;
        float age = 0.0;

        if (zone < -0.5) {
          centerRoot = trailAt(2.16);
          tan2 = trailTangent(2.16, tTip);
          xOff = -cos(param) * halfW;
          zOff = w * sin(param) * halfW;
          age = max(0.0, uTime - 2.16);
          vDistAcross = length(vec2(xOff, zOff)) / max(0.001, halfW);
        } else if (zone > 0.5) {
          centerRoot = trailAt(tTip);
          tan2 = trailTangent(tTip, tTip);
          xOff = sin(param) * halfW;
          zOff = w * cos(param) * halfW;
          age = max(0.0, uTime - tTip);
          vDistAcross = length(vec2(xOff, zOff)) / max(0.001, halfW);
        } else {
          // Dynamically span active swept range [2.16 .. tTip] (ZERO collapsed duplicate rows, ZERO start-cap pileup!)
          float tRow = mix(2.16, tTip, param);
          centerRoot = trailAt(tRow);
          tan2 = trailTangent(tRow, tTip);
          xOff = 0.0;
          zOff = w * halfW;
          age = max(0.0, uTime - tRow);
          vDistAcross = abs(w);
        }

        vec2 perp2 = vec2(-tan2.y, tan2.x);
        vec2 offsetXZ = tan2 * xOff + perp2 * zOff;
        vec3 pRoot = centerRoot + uImpactBasis * vec3(offsetXZ.x, 0.022, offsetXZ.y);
        vec3 tipRoot = trailAt(tTip);
        vGroundXZ = vec2(dot(pRoot, uImpactBasis[0]), dot(pRoot, uImpactBasis[2]));
        vec2 tipXZ = vec2(dot(tipRoot, uImpactBasis[0]), dot(tipRoot, uImpactBasis[2]));
        vTipDist = length(vGroundXZ - tipXZ);
        vAge = age;

        vec4 wp = modelMatrix * vec4(pRoot, 1.0);
        gl_Position = vis > 0.001 ? projectionMatrix * viewMatrix * wp : vec4(2.0, 2.0, 2.0, 1.0);
      }
    `, GLSL_VORONOI_TEX + `
      varying vec2 vGroundXZ;
      varying float vDistAcross;
      varying float vTipDist;
      varying float vAge;
      varying float vOn;
      void main() {
        if (vOn <= 0.003) discard;
        // Skip zero-emission cooled or outer dark soot fragments cleanly in half-res emission pass!
        if (uEmissionPass > 0.5 && (uOutroTime > 6.48 || vDistAcross > 0.78)) discard;

        // Hardware 1-tap seamless Euclidean Voronoi rock fracture (100% locked to floor, ~12x faster than 36-loop ALU!)
        vec2 chip = vec2(vnoise2(vGroundXZ * 3.4) - 0.5, vnoise2(vGroundXZ * 3.4 + 9.7) - 0.5) * 0.075;
        vec3 vorBig  = voronoiPlates(vGroundXZ * 0.54 + chip);
        vec2 fineUV  = mat2(0.8, -0.6, 0.6, 0.8) * (vGroundXZ * 1.38) + chip * 1.5 + vec2(4.3, 7.1);
        vec3 vorFine = vDistAcross < 0.56 ? voronoiPlates(fineUV) : vec3(0.5, 0.5, 0.5);

        // P1-D FIXED: Shattered polygonal rock-slab cutout silhouette + PURE pitch-black charred soot (ZERO pale lavender-grey chalk halo, ZERO smooth spoon outline, BOLD contrast on light BG!)
        float cellStep = (vorBig.y - 0.5) * 0.42 + (vorFine.y - 0.5) * 0.16;
        float tearNoise = (fbm2(vGroundXZ * 1.15) - 0.5) * 0.28;
        float dRagged = vDistAcross + cellStep + tearNoise;
        if (dRagged > 0.92) discard;

        float grow = sm(2.15, 2.34, uTime);
        float tipHeat = exp(-vTipDist * vTipDist * 0.22) * (1.0 - sm(5.98, 6.26, uOutroTime));
        // Genuine physical thermal cooling: blazing hot at laser tip -> deep ember -> cold pitch-black basalt behind sweep -> 0 emission by 6.46s!
        float thermal = clamp(mix(1.0, 0.06, sm(0.18, 2.15, vAge)) + tipHeat * 0.55, 0.0, 1.0) * (1.0 - sm(5.98, 6.46, uOutroTime));
        float globalFade = vOn * (1.0 - sm(6.24, 6.84, uOutroTime));

        // 1) Pure pitch-black charred volcanic soot apron + ultra-deep dark basalt flagstones strictly inside fractured core
        float innerCrust = (1.0 - sm(0.46, 0.72, dRagged)) * grow;
        float outerSoot  = (1.0 - sm(0.54, 0.92, dRagged)) * sm(0.18, 0.62, fbm2(vGroundXZ * 1.65 + chip * 3.0)) * grow;
        float scorchBed  = clamp(innerCrust + outerSoot * 0.78, 0.0, 0.98);
        float plateTilt = sin(vorBig.y * 19.7) * 0.5 + 0.5;
        vec3 pitchSoot = vec3(0.0003, 0.0002, 0.0008); // Darker than BOTH dark floor (#0d1019) & light floor (#cfd6e2)!
        vec3 slabDark  = vec3(0.0042, 0.0028, 0.0080); // Subtle deep obsidian facet relief ONLY inside inner shattered slabs (NEVER pale chalk grey!)
        vec3 charredCrust = mix(pitchSoot, slabDark, plateTilt * (1.0 - sm(0.28, 0.56, dRagged)));
        // Warm crimson-ember bevel strictly on HOT inner plate rims (cold outer fractures stay pure jet-black!)
        float plateEdgeBevel = (1.0 - sm(0.035, 0.11, vorBig.x)) * sm(0.02, 0.05, vorBig.x) * (1.0 - sm(0.32, 0.58, dRagged));
        charredCrust += uPrimaryColor * 0.14 * plateEdgeBevel * thermal;
        // Deep pitch-black vitrified trench floor trough right down the center gouge
        float obsidianTrough = (1.0 - sm(0.18, 0.36, dRagged)) * grow;
        charredCrust = mix(charredCrust, pitchSoot, obsidianTrough * 0.90);

        // 2) Broken selective polygonal fault fissures (ZERO uniform pink Voronoi wireframe net! ZERO blurry pink sausage!)
        float aaBig  = max(0.010, fwidth(vorBig.x) * 1.25);
        float aaFine = max(0.012, fwidth(vorFine.x) * 1.25);
        float wBig   = mix(0.068, 0.010, sm(0.08, 0.58, dRagged));
        float wFine  = mix(0.052, 0.008, sm(0.06, 0.36, dRagged));
        float rawCrackBig  = 1.0 - sm(aaBig * 0.25, max(aaBig * 1.4, wBig), vorBig.x);
        float rawCrackFine = 1.0 - sm(aaFine * 0.25, max(aaFine * 1.4, wFine), vorFine.x);

        // Cold unlit dry rock shadow fractures remain pitch-black
        float dryCrevice = rawCrackBig * (1.0 - sm(0.46, 0.78, dRagged)) * grow;
        charredCrust *= (1.0 - dryCrevice * 0.85);

        // Selective magma activation: blazing inside inner gouge (<0.30), broken clustered veins in mid band (0.30..0.56), ZERO outer pink net!
        float veinCluster = sm(0.40, 0.68, fbm2(vGroundXZ * 0.48 + vec2(7.3, 2.9)));
        float innerZone = 1.0 - sm(0.20, 0.34, dRagged);
        float midZone   = (1.0 - sm(0.32, 0.58, dRagged)) * veinCluster;
        float magmaZone = clamp(innerZone + midZone * 0.82 + tipHeat * 0.45 * (1.0 - sm(0.28, 0.55, dRagged)), 0.0, 1.0);

        float hotFissure = clamp(rawCrackBig * magmaZone + rawCrackFine * innerZone * 0.88, 0.0, 1.0) * grow;
        float whiteHeart = clamp(
          (1.0 - sm(0.0, max(aaBig * 1.15, wBig * 0.34), vorBig.x)) * (innerZone + tipHeat * 0.55) +
          (1.0 - sm(0.0, max(aaFine * 1.15, wFine * 0.34), vorFine.x)) * innerZone * 0.70,
          0.0, 1.0
        ) * thermal;

        vec3 emberCol = mix(vec3(0.45, 0.02, 0.14), uPrimaryColor * 1.48, sm(0.12, 0.65, thermal));
        vec3 magmaCol = mix(emberCol, uCoreColor * 1.24, clamp(whiteHeart * 0.85, 0.0, 1.0));
        vec3 col = mix(charredCrust, magmaCol, clamp(hotFissure * thermal * 1.25, 0.0, 1.0));

        float alpha = clamp(scorchBed * 0.96 + hotFissure * thermal * 0.98, 0.0, 0.98) * globalFade;
        if (alpha < 0.018) discard;

        if (uEmissionPass > 0.5) {
          vec3 emit = magmaCol * hotFissure * thermal * (0.78 + 0.35 * tipHeat);
          gl_FragColor = vec4(emit, alpha);
        } else {
          gl_FragColor = vec4(col, alpha);
        }
      }
    `, {
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				rockUniforms: true
			});
			const mesh = new THREE.Mesh(geo, mat);
			mesh.renderOrder = 3;
			root.add(registerLayer("impact-scorch-trail", mesh));
		}
		const ownedPipelines = /* @__PURE__ */ new Set();
		let lastGlowEntry = null;
		let elapsed = 0;
		let finished = false;
		let disposed = false;
		let chargeAbortAge = -1;
		let completeNotified = false;
		const allMeshes = [];
		for (const list of layers.values()) for (const o of list) allMeshes.push(o);
		let _restoreGatingFn = () => {};
		const beamHook = {
			group,
			root,
			meshes: allMeshes,
			isVisible: () => !disposed && group.visible && !finished,
			getGlowIntensity: () => clamp(settings.glowIntensity, 0, 2.2),
			setEmissionPass: (v) => {
				u.uEmissionPass.value = v;
			},
			setAllMeshesVisible: (v) => {
				for (let i = 0; i < allMeshes.length; i++) allMeshes[i].visible = v;
			},
			restoreGating: () => _restoreGatingFn(),
			syncWorldUniforms,
			getBoundingSphere
		};
		group.userData.__dabHook = beamHook;
		activeBeamHooks.add(beamHook);
		const GATED_LAYERS = [
			{
				ids: ["singularity-accretion"],
				from: .03,
				to: 6.86
			},
			{
				ids: ["charge-tendrils"],
				from: .07,
				to: 6.86
			},
			{
				ids: ["inward-streams"],
				from: .04,
				to: 6.66
			},
			{
				ids: ["orbital-void-crystals"],
				from: .13,
				to: 6.78
			},
			{
				ids: ["void-magic-sigil-rings"],
				from: .17,
				to: 6.84
			},
			{
				ids: ["charge-gravity-waves"],
				from: .27,
				to: 2.46
			},
			{
				ids: ["charge-rings"],
				from: .13,
				to: 2.5
			},
			{
				ids: ["precursor-thread"],
				from: 1.56,
				to: 2.26
			},
			{
				ids: ["beam-star-flares"],
				from: 1.54,
				to: 6.48
			},
			{
				ids: ["muzzle-recoil-burst"],
				from: 1.97,
				to: 6.46
			},
			{
				ids: ["beam-white-core"],
				from: 1.95,
				to: 6.26
			},
			{
				ids: ["beam-magenta-mantle"],
				from: 1.95,
				to: 6.34
			},
			{
				ids: ["beam-void-sheath"],
				from: 1.95,
				to: 6.48
			},
			{
				ids: ["beam-outer-aura"],
				from: 1.95,
				to: 6.4
			},
			{
				ids: ["beam-helix-ribbons"],
				from: 2,
				to: 6.28
			},
			{
				ids: ["beam-shock-collars"],
				from: 1.98,
				to: 6.26
			},
			{
				ids: ["beam-orbital-blades"],
				from: 2.03,
				to: 6.3
			},
			{
				ids: ["beam-ink-clots"],
				from: 2,
				to: 6.52
			},
			{
				ids: ["impact-contact-core"],
				from: 2.14,
				to: 6.46
			},
			{
				ids: ["impact-cataclysm-pillars"],
				from: 2.17,
				to: 6.42
			},
			{
				ids: ["impact-ground-waves"],
				from: 2.14,
				to: 6.42
			},
			{
				ids: ["impact-flying-rubble"],
				from: 2.15,
				to: 6.5
			},
			{
				ids: ["impact-dark-shards"],
				from: 2.15,
				to: 6.74
			},
			{
				ids: ["impact-ground-boulders"],
				from: 2.15,
				to: 6.82
			},
			{
				ids: ["impact-scorch-trail"],
				from: 2.14,
				to: 6.86
			}
		];
		const gatedMeshes = [];
		for (const g of GATED_LAYERS) for (const id of g.ids) for (const o of layers.get(id) || []) gatedMeshes.push({
			o,
			from: g.from,
			to: g.to
		});
		function currentSustainEnd() {
			return DARK_ANNIHILATION_BEAM_TIMING.chargeEnd + clamp(Number(settings.beamDuration) || 4, 1, 12);
		}
		function currentDuration() {
			return currentSustainEnd() + DARK_ANNIHILATION_BEAM_TIMING.end;
		}
		function effectiveGateTo(baseTo) {
			return baseTo > 3 ? baseTo + (currentSustainEnd() - 6) : baseTo;
		}
		function setUserVisible(obj, v) {
			obj.userData.dabUserVisible = v;
			const to = obj.userData.dabGateTo !== void 0 ? effectiveGateTo(obj.userData.dabGateTo) : Infinity;
			const inWin = !(obj.userData.dabGateFrom > elapsed) && !(to < elapsed);
			obj.visible = v && inWin;
		}
		for (const gm of gatedMeshes) {
			gm.o.userData.dabGateFrom = gm.from;
			gm.o.userData.dabGateTo = gm.to;
		}
		function applyGating() {
			const shift = currentSustainEnd() - 6;
			for (let i = 0; i < gatedMeshes.length; i++) {
				const gm = gatedMeshes[i];
				const to = gm.to > 3 ? gm.to + shift : gm.to;
				gm.o.visible = gm.o.userData.dabUserVisible !== false && elapsed >= gm.from && elapsed <= to;
			}
		}
		_restoreGatingFn = () => {
			for (let i = 0; i < allMeshes.length; i++) allMeshes[i].visible = allMeshes[i].userData.dabUserVisible !== false;
			applyGating();
		};
		function applyGroundImpactVisibility() {
			const showFlat = settings.showGroundImpact !== false;
			const waves = layers.get("impact-ground-waves") || [];
			for (let i = 0; i < waves.length; i++) setUserVisible(waves[i], showFlat);
			for (const id of [
				"impact-ground-boulders",
				"impact-flying-rubble",
				"impact-scorch-trail"
			]) for (const o of layers.get(id) || []) setUserVisible(o, showFlat);
			const pre = layers.get("precursor-thread") || [];
			if (pre.length > 1) setUserVisible(pre[1], showFlat);
		}
		function resolveQualityFactor() {
			let q = settings.quality || "high";
			if (q === "auto") {
				const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 8 : 8;
				q = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "") || cores <= 4 ? "medium" : "high";
			}
			if (q === "low") return .45;
			if (q === "medium") return .7;
			return 1;
		}
		function applyDensity() {
			const d = clamp(settings.particleDensity * resolveQualityFactor(), .25, 1);
			for (const item of instancedEntries) if (item.fixedCount || item.maxCount <= 8) item.geo.instanceCount = item.maxCount;
			else item.geo.instanceCount = Math.max(4, Math.min(item.maxCount, Math.round(item.maxCount * d)));
		}
		function applyOptions() {
			u.uPrimaryColor.value.set(settings.primaryColor);
			u.uCoreColor.value.set(settings.coreColor);
			u.uOuterAuraColor.value.set(settings.outerAuraColor);
			u.uVoidInkColor.value.set(settings.voidInkColor);
			u.uBeamRadius.value = clamp(settings.beamRadius, .4, 2.2);
			u.uOrbScale.value = clamp(Number(settings.orbScale) || 1, .4, 2);
			u.uImpactScale.value = clamp(Number(settings.impactScale) || 1, .4, 2);
			emitterGroup.scale.setScalar(u.uOrbScale.value);
			u.uInkTurb.value = clamp(settings.inkTurbulence, .2, 2);
			rockU.uRockScale.value = clamp(Number(settings.rockScale) || 1, .3, 2.5);
			const nextTrailDt = Math.max(.055, currentDuration() / 127);
			if (Math.abs(nextTrailDt - trailDt) > 1e-6) {
				trailDt = nextTrailDt;
				rockU.uTrailDt.value = trailDt;
				trailLast = -1;
			}
			syncPlacement();
			applyDensity();
			applyGroundImpactVisibility();
		}
		function getPhase() {
			if (finished) return "finished";
			if (chargeAbortAge >= 0 || elapsed >= currentSustainEnd()) return "ending";
			if (elapsed < 1.98) return "charge";
			if (elapsed < DARK_ANNIHILATION_BEAM_TIMING.impactStart) return "launch";
			return "active";
		}
		function notifyCompleteIfNeeded() {
			if (finished && !completeNotified) {
				completeNotified = true;
				if (typeof settings.onComplete === "function") try {
					settings.onComplete();
				} catch {}
			}
		}
		function applyTime(t) {
			const sustainEnd = currentSustainEnd();
			const totalDur = currentDuration();
			elapsed = clamp(t, 0, totalDur);
			const outroTime = elapsed - (sustainEnd - 6);
			if (chargeAbortAge >= 0) {
				const abortFade = clamp(1 - chargeAbortAge / .42, 0, 1);
				finished = abortFade <= 1e-4;
				root.scale.setScalar(Math.max(.001, settings.scale * (.25 + .75 * abortFade)));
				u.uTime.value = elapsed;
				u.uSustainEnd.value = sustainEnd;
				u.uOutroTime.value = outroTime;
				u.uCharge.value *= abortFade;
				u.uCompress.value = 0;
				u.uExtend.value = 0;
				u.uBeamActive.value = 0;
				u.uImpactActive.value = 0;
				u.uOutro.value = 1 - abortFade;
				group.visible = !finished;
				syncWorldUniforms();
				notifyCompleteIfNeeded();
				return;
			}
			root.scale.setScalar(settings.scale);
			finished = elapsed >= totalDur - 1e-6;
			applyGating();
			u.uTime.value = elapsed;
			u.uSustainEnd.value = sustainEnd;
			u.uOutroTime.value = outroTime;
			u.uCharge.value = smoothstep(0, 1.95, elapsed) * (1 - smoothstep(2.04, 2.38, elapsed));
			u.uCompress.value = smoothstep(1.56, 1.97, elapsed) * (1 - smoothstep(1.99, 2.12, elapsed));
			const shootRaw = clamp((elapsed - 1.98) / DARK_ANNIHILATION_BEAM_TIMING.launchDuration, 0, 1);
			u.uExtend.value = 1 - Math.pow(1 - shootRaw, 2.5);
			u.uBeamActive.value = smoothstep(1.96, 2.01, elapsed) * (1 - smoothstep(sustainEnd + .24, sustainEnd + .48, elapsed));
			u.uImpactActive.value = smoothstep(2.15, 2.22, elapsed) * (1 - smoothstep(sustainEnd + .42, totalDur, elapsed));
			u.uOutro.value = smoothstep(sustainEnd, totalDur, elapsed);
			syncWorldUniforms();
			group.visible = elapsed < totalDur - 1e-4;
			recordTrail();
			notifyCompleteIfNeeded();
		}
		applyOptions();
		applyTime(0);
		function followGoals(dt) {
			const lag = clamp(Number(settings.followLag) || 0, 0, 2);
			if (lag <= 0 || dt <= 0) return;
			const k = 1 - Math.exp(-dt / lag);
			let moved = false;
			for (let i = 0; i < 3; i++) {
				const de = goalEmitter[i] - settings.emitterPos[i];
				const dtg = goalTarget[i] - settings.targetPos[i];
				if (Math.abs(de) > 1e-5) {
					settings.emitterPos[i] += de * k;
					moved = true;
				}
				if (Math.abs(dtg) > 1e-5) {
					settings.targetPos[i] += dtg * k;
					moved = true;
				}
			}
			if (moved) syncPlacement();
		}
		function snapToGoal() {
			if (disposed) return;
			for (let i = 0; i < 3; i++) {
				settings.emitterPos[i] = goalEmitter[i];
				settings.targetPos[i] = goalTarget[i];
			}
			syncPlacement();
		}
		function update(dt) {
			if (disposed || finished) return;
			followGoals(dt);
			const step = Math.max(0, dt) * clamp(settings.speed, .05, 4);
			if (chargeAbortAge >= 0) {
				chargeAbortAge += step;
				applyTime(elapsed);
				return;
			}
			applyTime(elapsed + step);
		}
		function setTime(t) {
			if (disposed) return;
			chargeAbortAge = -1;
			completeNotified = false;
			applyTime(t);
		}
		function reset() {
			if (disposed) return;
			chargeAbortAge = -1;
			completeNotified = false;
			applyTime(0);
		}
		function stop() {
			if (disposed || finished) return;
			if (elapsed < 1.96) {
				if (chargeAbortAge < 0) chargeAbortAge = 0;
				applyTime(elapsed);
			} else if (elapsed < currentSustainEnd()) applyTime(currentSustainEnd());
		}
		function applyGoals(start, end, impactNormal) {
			if (start) readVec3Like(start, goalEmitter);
			if (end) readVec3Like(end, goalTarget);
			if (impactNormal) readVec3Like(impactNormal, settings.impactNormal);
			if ((Number(settings.followLag) || 0) <= 0) snapToGoal();
			else if (impactNormal) syncPlacement();
		}
		function setEndpoints(start, end, impactNormal) {
			if (disposed) return false;
			applyGoals(start, end, impactNormal);
			return true;
		}
		function setEmitter(start) {
			if (disposed) return false;
			applyGoals(start, null, null);
			return true;
		}
		function setTarget(end, impactNormal) {
			if (disposed) return false;
			applyGoals(null, end, impactNormal);
			return true;
		}
		function hit(worldPoint, worldNormal) {
			if (disposed) return false;
			root.updateWorldMatrix(true, false);
			mScratchInv.copy(root.matrixWorld).invert();
			if (worldPoint) {
				readVec3Like(worldPoint, settings.targetPos);
				vScratchLocal.fromArray(settings.targetPos).applyMatrix4(mScratchInv);
				settings.targetPos[0] = vScratchLocal.x;
				settings.targetPos[1] = vScratchLocal.y;
				settings.targetPos[2] = vScratchLocal.z;
			}
			if (worldNormal) {
				readVec3Like(worldNormal, settings.impactNormal);
				nScratchMat.setFromMatrix4(mScratchInv).transpose();
				vScratchLocal.fromArray(settings.impactNormal).applyMatrix3(nScratchMat).normalize();
				settings.impactNormal[0] = vScratchLocal.x;
				settings.impactNormal[1] = vScratchLocal.y;
				settings.impactNormal[2] = vScratchLocal.z;
			}
			for (let i = 0; i < 3; i++) goalTarget[i] = settings.targetPos[i];
			syncPlacement();
			return true;
		}
		function setOptions(next = {}) {
			if (disposed) return;
			Object.assign(settings, next);
			if (next.emitterPos) {
				readVec3Like(next.emitterPos, settings.emitterPos);
				readVec3Like(next.emitterPos, goalEmitter);
			}
			if (next.targetPos) {
				readVec3Like(next.targetPos, settings.targetPos);
				readVec3Like(next.targetPos, goalTarget);
			}
			if (next.impactNormal) readVec3Like(next.impactNormal, settings.impactNormal);
			applyOptions();
			applyTime(elapsed);
		}
		function setLayerVisibility(layerId, visible) {
			const list = layers.get(layerId);
			if (!list) return;
			for (const obj of list) setUserVisible(obj, visible);
		}
		function ensureGlowEntry(renderer) {
			let entry = sharedGlowPipelines.get(renderer);
			if (!entry) {
				entry = {
					composer: createSelectiveLevel2Glow(THREE, renderer),
					owners: /* @__PURE__ */ new Set(),
					renderer,
					warmed: false,
					warmingPromise: null
				};
				sharedGlowPipelines.set(renderer, entry);
			}
			entry.owners.add(beamHook);
			ownedPipelines.add(entry);
			lastGlowEntry = entry;
			return entry;
		}
		function prewarm(renderer, camera, scene) {
			if (disposed || !renderer || !camera) return Promise.resolve();
			const entry = ensureGlowEntry(renderer);
			if (entry.warmed) return Promise.resolve();
			if (entry.warmingPromise) return entry.warmingPromise;
			entry.warmingPromise = Promise.resolve(entry.composer.prewarm(renderer, scene, camera, beamHook)).then(() => {
				entry.warmed = true;
				entry.warmingPromise = null;
			}, () => {
				entry.warmingPromise = null;
			});
			return entry.warmingPromise;
		}
		function render(renderer, scene, camera) {
			if (disposed) return null;
			const entry = ensureGlowEntry(renderer);
			if (!entry.warmed && !entry.warmingPromise && typeof renderer.compileAsync === "function") prewarm(renderer, camera, scene);
			return entry.composer.render(renderer, scene, camera, group, clamp(settings.glowIntensity, 0, 2.2), u.uEmissionPass, group.visible, activeBeamHooks);
		}
		function getStats() {
			let meshes = 0;
			let triangles = 0;
			group.traverse((obj) => {
				if (obj.isMesh && obj.visible) {
					meshes++;
					const g = obj.geometry;
					const count = g.index ? g.index.count / 3 : g.attributes.position ? g.attributes.position.count / 3 : 0;
					const inst = g.isInstancedBufferGeometry ? g.instanceCount || 1 : 1;
					triangles += Math.round(count * inst);
				}
			});
			const rStats = lastGlowEntry ? lastGlowEntry.composer.getLastStats() : {
				baseCalls: 0,
				baseTriangles: 0,
				totalCalls: 0,
				totalTriangles: 0
			};
			return {
				layerTypes: DARK_ANNIHILATION_BEAM_LAYERS.length,
				meshes,
				triangles,
				baseCalls: rStats.baseCalls,
				baseTriangles: rStats.baseTriangles,
				totalCalls: rStats.totalCalls,
				totalTriangles: rStats.totalTriangles,
				beamLength: Number(u.uBeamLength.value.toFixed(2)),
				elapsed,
				phase: getPhase(),
				finished
			};
		}
		function dispose() {
			if (disposed) return;
			disposed = true;
			if (group.parent) group.parent.remove(group);
			delete group.userData.__dabHook;
			activeBeamHooks.delete(beamHook);
			for (const entry of ownedPipelines) {
				entry.owners.delete(beamHook);
				if (entry.owners.size === 0) {
					entry.composer.dispose();
					sharedGlowPipelines.delete(entry.renderer);
				}
			}
			ownedPipelines.clear();
			lastGlowEntry = null;
			for (const d of disposables) d.dispose();
			disposables.length = 0;
			instancedEntries.length = 0;
			layers.clear();
			releaseSharedTextures();
		}
		return {
			group,
			layers,
			layerManifest: DARK_ANNIHILATION_BEAM_LAYERS,
			lifecycle: DARK_ANNIHILATION_BEAM_TIMING,
			get duration() {
				return currentDuration();
			},
			get sustainEnd() {
				return currentSustainEnd();
			},
			settings,
			get elapsed() {
				return elapsed;
			},
			get finished() {
				return disposed || finished;
			},
			get phase() {
				return getPhase();
			},
			update,
			setTime,
			reset,
			stop,
			setEndpoints,
			snapToGoal,
			seedTrail,
			setEmitter,
			setTarget,
			hit,
			setOptions,
			setLayerVisibility,
			prewarm,
			prepareRender: syncWorldUniforms,
			render,
			getStats,
			dispose
		};
	}
	const DARK_ANNIHILATION_BEAM = Object.freeze({
		duration: DARK_ANNIHILATION_BEAM_TIMING.duration,
		impact: 2.16,
		sustainEnd: DARK_ANNIHILATION_BEAM_TIMING.sustainEnd,
		start: DARK_ANNIHILATION_BEAM_TIMING.chargeEnd,
		end: DARK_ANNIHILATION_BEAM_TIMING.end,
		seed: DARK_ANNIHILATION_BEAM_DEFAULTS.seed
	});
	const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
	function safeHexColor(value, fallback) {
		return typeof value === "string" && HEX_COLOR_RE.test(value) ? value : fallback;
	}
	const DARK_ANNIHILATION_BEAM_CONTROLS = Object.freeze([
		Object.freeze({
			key: "beamRadius",
			label: "光束粗細",
			help: "只調整光束本體粗細，不改變黑洞球、射程與地面大小。",
			min: .4,
			max: 2.2,
			step: .05,
			default: 1,
			unit: "×",
			meaning: "Beam column cross-section thickness only; emitter orb, range and ground impact stay unchanged."
		}),
		Object.freeze({
			key: "orbScale",
			label: "黑洞球大小",
			help: "只調整起點黑洞球、漩渦盤與砲口光環的大小。",
			min: .4,
			max: 2,
			step: .05,
			default: 1,
			unit: "×",
			meaning: "Emitter black-hole sphere, accretion vortex, sigil rings and orbiting crystals scale only."
		}),
		Object.freeze({
			key: "impactScale",
			label: "地面爆發範圍",
			help: "只調整地面衝擊火焰、氣浪、黑煙與焦痕寬度。",
			min: .4,
			max: 2,
			step: .05,
			default: 1,
			unit: "×",
			meaning: "Ground impact explosion, shockwaves, volcanic plumes, smoke and scorch trench width scale only."
		}),
		Object.freeze({
			key: "rockScale",
			label: "地面飛石大小",
			help: "獨立調整地面冒出的巨岩與飛濺碎石大小。",
			min: .3,
			max: 2.5,
			step: .05,
			default: 1,
			unit: "×",
			meaning: "Erupting ground boulders and flying rubble size multiplier."
		}),
		Object.freeze({
			key: "inkTurbulence",
			label: "黑墨鋸齒波動",
			help: "調整黑墨外殼與火焰邊緣的鋸齒起伏程度。",
			min: .2,
			max: 2,
			step: .05,
			default: 1,
			unit: "×",
			meaning: "Void-ink sheath serration and coronal flame turbulence multiplier."
		}),
		Object.freeze({
			key: "glowIntensity",
			label: "發光光暈",
			help: "調整光束與爆發外擴柔光強度；0 為關閉光暈。",
			min: 0,
			max: 2.2,
			step: .05,
			default: 1,
			unit: "×",
			meaning: "Selective glow bloom strength; 0 disables bloom."
		}),
		Object.freeze({
			key: "density",
			label: "粒子與飛石密度",
			help: "調整火花、黑墨團與飛石數量，保留完整主光束與黑洞球。",
			min: .35,
			max: 1,
			step: .05,
			default: 1,
			unit: "%",
			meaning: "Instanced sparks, ink clots, shards and debris density (0.35-1.0); keeps main beam and orb intact."
		}),
		Object.freeze({
			key: "beamDuration",
			label: "雷射維持時間",
			help: "調整光束持續照射的秒數，蓄力與收尾節奏維持不變。",
			min: 1,
			max: 12,
			step: .2,
			default: 4,
			unit: "s",
			meaning: "Sustained laser firing duration in seconds (1.0-12.0, default 4.0); charge (2.0s) and collapse (1.0s) keep their own timing."
		})
	]);
	function normalizeDarkAnnihilationBeamOptions(options = {}) {
		const color = safeHexColor(options.color ?? options.primaryColor, DARK_ANNIHILATION_BEAM_DEFAULTS.primaryColor);
		const outerAuraColor = safeHexColor(options.outerAuraColor, DARK_ANNIHILATION_BEAM_DEFAULTS.outerAuraColor);
		const density = finiteRange(options.density ?? options.particleDensity, .35, 1, 1);
		return {
			color,
			outerAuraColor,
			size: finiteRange(options.size, .25, 2, 1),
			beamRadius: finiteRange(options.beamRadius, .4, 2.2, 1),
			orbScale: finiteRange(options.orbScale, .4, 2, 1),
			impactScale: finiteRange(options.impactScale, .4, 2, 1),
			rockScale: finiteRange(options.rockScale, .3, 2.5, 1),
			inkTurbulence: finiteRange(options.inkTurbulence, .2, 2, 1),
			glowIntensity: finiteRange(options.glowIntensity, 0, 2.2, 1),
			density,
			beamDuration: finiteRange(options.beamDuration, 1, 12, 4),
			speed: finiteRange(options.speed, .25, 2, 1)
		};
	}
	function createDarkAnnihilationBeamEffect(specOrOptions, maybeOptions) {
		const isSpec = specOrOptions && typeof specOrOptions === "object" && typeof specOrOptions.id === "string";
		const spec = isSpec ? specOrOptions : {
			id: "dark-annihilation-beam",
			lifecycle: {
				start: DARK_ANNIHILATION_BEAM.start,
				end: DARK_ANNIHILATION_BEAM.end
			}
		};
		const rawOptions = isSpec ? maybeOptions ?? {} : specOrOptions ?? {};
		const { duration, start, end } = DARK_ANNIHILATION_BEAM;
		const lifecycle = {
			start,
			end,
			...spec.lifecycle
		};
		const normalize = (values = {}) => ({
			detail: 1,
			...normalizeDarkAnnihilationBeamOptions(values)
		});
		let settings = normalize(rawOptions);
		const core = createDarkAnnihilationBeamCore(three, {
			...rawOptions,
			primaryColor: settings.color,
			outerAuraColor: settings.outerAuraColor,
			scale: settings.size,
			beamRadius: settings.beamRadius,
			orbScale: settings.orbScale,
			impactScale: settings.impactScale,
			rockScale: settings.rockScale,
			inkTurbulence: settings.inkTurbulence,
			glowIntensity: settings.glowIntensity,
			particleDensity: settings.density,
			beamDuration: settings.beamDuration,
			speed: settings.speed
		});
		const group = core.group;
		group.name = spec.id;
		const aimLocal = new three.Vector3();
		function seek(seconds) {
			if (!Number.isFinite(seconds)) return;
			core.setTime(three.MathUtils.clamp(seconds, 0, core.duration));
		}
		function setAim(worldPoint) {
			if (!worldPoint) return false;
			group.updateWorldMatrix(true, false);
			if (Array.isArray(worldPoint)) aimLocal.set(worldPoint[0], worldPoint[1], worldPoint[2]);
			else aimLocal.set(worldPoint.x ?? 0, worldPoint.y ?? 0, worldPoint.z ?? 0);
			group.worldToLocal(aimLocal);
			return core.setTarget([
				aimLocal.x,
				aimLocal.y,
				aimLocal.z
			]);
		}
		return {
			group,
			layers: core.layers,
			layerManifest: core.layerManifest,
			lifecycle,
			get duration() {
				return core.duration;
			},
			get sustainEnd() {
				return core.sustainEnd;
			},
			get settings() {
				return settings;
			},
			get elapsed() {
				return core.elapsed;
			},
			get finished() {
				return core.finished;
			},
			get phase() {
				return core.phase;
			},
			update(dt) {
				if (!Number.isFinite(dt) || dt <= 0) return;
				core.update(dt);
			},
			seek,
			setTime: seek,
			reset() {
				core.reset();
			},
			stop() {
				core.stop();
			},
			setEndpoints: core.setEndpoints,
			setEmitter: core.setEmitter,
			setTarget: core.setTarget,
			setAim,
			hit: core.hit,
			setLayerVisibility: core.setLayerVisibility,
			prewarm: core.prewarm,
			prepareRender: core.prepareRender,
			render: core.render,
			getStats: core.getStats,
			setOptions(partial = {}) {
				settings = normalize({
					...settings,
					...partial
				});
				const forwarded = {
					...partial,
					primaryColor: settings.color,
					outerAuraColor: settings.outerAuraColor,
					scale: settings.size,
					beamRadius: settings.beamRadius,
					orbScale: settings.orbScale,
					impactScale: settings.impactScale,
					rockScale: settings.rockScale,
					inkTurbulence: settings.inkTurbulence,
					glowIntensity: settings.glowIntensity,
					particleDensity: settings.density,
					beamDuration: settings.beamDuration,
					speed: settings.speed
				};
				delete forwarded.size;
				delete forwarded.color;
				delete forwarded.density;
				delete forwarded.detail;
				core.setOptions(forwarded);
			},
			dispose() {
				core.dispose();
			}
		};
	}

//#endregion
exports.DARK_ANNIHILATION_BEAM = DARK_ANNIHILATION_BEAM;
exports.DARK_ANNIHILATION_BEAM_CONTROLS = DARK_ANNIHILATION_BEAM_CONTROLS;
exports.DARK_ANNIHILATION_BEAM_DEFAULTS = DARK_ANNIHILATION_BEAM_DEFAULTS;
exports.DARK_ANNIHILATION_BEAM_LAYERS = DARK_ANNIHILATION_BEAM_LAYERS;
exports.DARK_ANNIHILATION_BEAM_TIMING = DARK_ANNIHILATION_BEAM_TIMING;
exports.createDarkAnnihilationBeamCore = createDarkAnnihilationBeamCore;
exports.createDarkAnnihilationBeamEffect = createDarkAnnihilationBeamEffect;
exports.normalizeDarkAnnihilationBeamOptions = normalizeDarkAnnihilationBeamOptions;
return exports;
}
