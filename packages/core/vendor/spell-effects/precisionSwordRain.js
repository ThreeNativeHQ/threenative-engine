// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/precisionSwordRain.js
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
	/** @param {unknown} value @param {string} fallback */
	function hexColor(value, fallback) {
		return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
	}

//#endregion
//#region src/effects/precision-sword-rain-runtime.js
/**
	* PrecisionSwordRainVFX ("精準劍雨") — Pure Standalone Three.js ES Module
	* v5 Web-Game Extreme Performance & Cross-Browser Compatibility Edition
	* Cinema-Grade 360° 3D Sword-Barrage VFX (18 Distinct Layer Types, Dynamic Active-Instance Compaction)
	*
	* Zero external dependencies beyond `three`. Drop-in compatible with ANY Three.js WebGL1/WebGL2 game:
	*  - Works directly inside a host game's scene via `scene.add(effect.group)` + `effect.update(dt)`
	*  - Optional built-in `effect.render(renderer, scene, camera)` calibrated Level-2 selective glow compositor
	*  - Zero external image/model fetches: bakes shared mipmapped procedural vector atlases once in <8ms
	*
	* Timeline Contract (7.00s deterministic):
	*  - Act 1 (0.00s – 2.00s): 40 sculpted cruciform light-swords (default scale 1.15) emerge TIP-FIRST from
	*    40 ultra-sharp, smooth-rimmed dual-plane 3D parallax cathedral astrolabe magic circles positioned at 2x
	*    sky-dome distance (R = 12.4–16.0), all aiming straight toward the central ground impact zone (y = 0).
	*  - Act 2 (2.00s – 4.00s): Halved barrage window — every 0.05s (40 strikes over 2.00s), one sword plunges
	*    across the 2x sky span in 0.055s and impales cleanly INTO THE GROUND (y = 0, ZERO midair hit & ZERO magic
	*    circle at target!), accompanied by piercing manga plasma beams, redesigned anime cyan-gold dual Mach
	*    sonic-boom rings + 4 slipstream air-cutter vanes riding the active beam, branching seismic ground cracks,
	*    crisp double-crest floor shock ripples, instantaneous starbursts (ZERO impact frame), rotating crescent
	*    slash arcs, and 240 upward-spraying ballistic spark needles.
	*  - Act 3 (4.00s – 7.00s): All 40 grounded swords MAINTAIN 100% FULL SIZE (zero shrinking!) and erode strictly
	*    from BLADE HEAD upward to POMMEL TAIL in radiant GOLDEN-YELLOW fire, spawning 400 slender faceted golden
	*    crystal shards & 280 warm golden bokeh light-motes directly from the rising dissolve front, drifting gently
	*    upward and fading completely clean to 0 by 7.00s.
	*
	* Extreme Web-Game Performance & Compatibility Architecture:
	*  - 100% WebGL1 & WebGL2 + Mobile Safari/Android safe: ZERO fwidth()/dFdx/dFdy, ZERO pow(<=0) in VFX shaders,
	*    automatic HalfFloat -> UnsignedByte fallback, SSR/Node-safe texture fallback, r152–r187+ upload range compat
	*  - Active-instance compaction + dynamic `mesh.count` / `visible` culling + partial GPU `bufferSubData` uploads
	*    + phase loop early-outs + lightweight 16-byte `aPosSize` billboards (75% less upload bandwidth vs mat4)
	*  - Ref-counted shared module cache for 1024x1024 mipmapped vector magic circle atlas, 512x512 parallax/crack
	*    atlas, 128x128 seamless tileable 3-octave FBM noise texture, and immutable base vertex buffers
	*  - Proper frustum culling bounding spheres, opaque Early-Z first render order, zero per-frame GC allocations
	*/
	const PRECISION_SWORD_RAIN = Object.freeze({
		duration: 7,
		start: 2,
		end: 3,
		firstImpact: 2.055,
		finalImpact: 4.005,
		color: "#5ce1ff",
		seed: 20261220
	});
	const PRECISION_SWORD_RAIN_DURATION = PRECISION_SWORD_RAIN.duration;
	const SWORD_COUNT = 40;
	const PRECISION_SWORD_RAIN_DEFAULTS = Object.freeze({
		color: "#5ce1ff",
		secondaryColor: "#ffca3a",
		size: 1,
		speed: 1,
		swordScale: 1.15,
		domeRadius: 1,
		intensity: 1.05,
		trailLength: 1.2,
		dissolveDrift: 1.15,
		density: 1,
		glowIntensity: 1,
		quality: "high"
	});
	function clamp(v, lo, hi) {
		return v < lo ? lo : v > hi ? hi : v;
	}
	function lerp(a, b, t) {
		return a + (b - a) * t;
	}
	function smoothstep(e0, e1, x) {
		const t = clamp((x - e0) / (e1 - e0), 0, 1);
		return t * t * (3 - 2 * t);
	}
	function easeOutCubic(x) {
		const u = 1 - clamp(x, 0, 1);
		return 1 - u * u * u;
	}
	function easeOutExpo(x) {
		const t = clamp(x, 0, 1);
		return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
	}
	function hexToSrgbHsl(hex) {
		const n = parseInt(hex.slice(1), 16);
		const r = (n >> 16 & 255) / 255;
		const g = (n >> 8 & 255) / 255;
		const b = (n & 255) / 255;
		const max = Math.max(r, g, b), min = Math.min(r, g, b);
		const l = (max + min) * .5;
		let h = 0, s = 0;
		if (max !== min) {
			const d = max - min;
			s = l > .5 ? d / (2 - max - min) : d / (max + min);
			if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
			else if (max === g) h = (b - r) / d + 2;
			else h = (r - g) / d + 4;
			h /= 6;
		}
		return {
			h,
			s,
			l
		};
	}
	function srgbHslToHex(h, s, l) {
		const hue = (h % 1 + 1) % 1;
		const sat = clamp(s, 0, 1);
		const lig = clamp(l, 0, 1);
		let r, g, b;
		if (sat <= 1e-4) r = g = b = lig;
		else {
			const q = lig < .5 ? lig * (1 + sat) : lig + sat - lig * sat;
			const p = 2 * lig - q;
			const hue2rgb = (t) => {
				let tt = t;
				if (tt < 0) tt += 1;
				if (tt > 1) tt -= 1;
				if (tt < 1 / 6) return p + (q - p) * 6 * tt;
				if (tt < 1 / 2) return q;
				if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
				return p;
			};
			r = hue2rgb(hue + 1 / 3);
			g = hue2rgb(hue);
			b = hue2rgb(hue - 1 / 3);
		}
		const toHex = (v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0");
		return "#" + toHex(r) + toHex(g) + toHex(b);
	}
	function derivePrecisionSwordRainPalette(colorHex, secondaryHex) {
		const primary = hexColor(colorHex, PRECISION_SWORD_RAIN_DEFAULTS.color).toLowerCase();
		const accent = hexColor(secondaryHex, PRECISION_SWORD_RAIN_DEFAULTS.secondaryColor).toLowerCase();
		if (primary === "#5ce1ff" && accent === "#ffca3a") return {
			core: "#fffdf4",
			primary: "#5ce1ff",
			accent: "#ffca3a",
			deep: "#1d3ce0",
			spark: "#ffd046",
			dissolveDeep: "#d48212"
		};
		const { h, s, l } = hexToSrgbHsl(primary);
		const isNeutral = s < .08;
		let deep;
		if (primary === "#5ce1ff") deep = "#1d3ce0";
		else deep = srgbHslToHex(isNeutral ? .62 : (h - .032 + 1) % 1, isNeutral ? .16 : clamp(Math.max(s, .88), .88, 1), isNeutral ? clamp(l * .34, .12, .28) : clamp(l * .42, .14, .24));
		const core = srgbHslToHex(h, isNeutral ? 0 : clamp(Math.max(s, .94), .94, 1), isNeutral ? clamp(l + .12, .82, .96) : clamp(l + .09, .54, .64));
		const spark = srgbHslToHex(isNeutral ? h : (h + .025) % 1, isNeutral ? s : clamp(Math.max(s, .92), .92, 1), isNeutral ? clamp(l + .08, .76, .94) : clamp(l + .04, .48, .58));
		const dissolveDeep = srgbHslToHex(isNeutral ? h : (h - .018 + 1) % 1, isNeutral ? s : clamp(Math.max(s, .9), .9, 1), isNeutral ? clamp(l * .45, .2, .38) : clamp(l * .54, .2, .3));
		return {
			core,
			primary,
			accent,
			deep,
			spark,
			dissolveDeep
		};
	}
	function normalizePrecisionSwordRainOptions(options = {}) {
		const q = options.quality === "low" || options.quality === "medium" ? options.quality : "high";
		return {
			color: hexColor(options.color, PRECISION_SWORD_RAIN_DEFAULTS.color),
			secondaryColor: hexColor(options.secondaryColor, PRECISION_SWORD_RAIN_DEFAULTS.secondaryColor),
			size: finiteRange(options.size, .25, 2, PRECISION_SWORD_RAIN_DEFAULTS.size),
			speed: finiteRange(options.speed, .25, 2, PRECISION_SWORD_RAIN_DEFAULTS.speed),
			swordScale: finiteRange(options.swordScale, .45, 1.65, PRECISION_SWORD_RAIN_DEFAULTS.swordScale),
			domeRadius: finiteRange(options.domeRadius, .5, 1.5, PRECISION_SWORD_RAIN_DEFAULTS.domeRadius),
			intensity: finiteRange(options.intensity, .4, 2, PRECISION_SWORD_RAIN_DEFAULTS.intensity),
			trailLength: finiteRange(options.trailLength, .25, 2, PRECISION_SWORD_RAIN_DEFAULTS.trailLength),
			dissolveDrift: finiteRange(options.dissolveDrift, .25, 2.2, PRECISION_SWORD_RAIN_DEFAULTS.dissolveDrift),
			density: finiteRange(options.density, .25, 1, PRECISION_SWORD_RAIN_DEFAULTS.density),
			glowIntensity: finiteRange(options.glowIntensity, 0, 2.2, PRECISION_SWORD_RAIN_DEFAULTS.glowIntensity),
			quality: q
		};
	}
	function createRng(seed) {
		let s = seed >>> 0 || 1;
		return () => {
			s = Math.imul(1664525, s) + 1013904223 >>> 0;
			return s / 4294967296;
		};
	}
	function writeTRS(out, slot, px, py, pz, qx, qy, qz, qw, sx, sy, sz) {
		const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
		const xx = qx * x2, xy = qx * y2, xz = qx * z2;
		const yy = qy * y2, yz = qy * z2, zz = qz * z2;
		const wx = qw * x2, wy = qw * y2, wz = qw * z2;
		const o = slot * 16;
		out[o] = (1 - (yy + zz)) * sx;
		out[o + 1] = (xy + wz) * sx;
		out[o + 2] = (xz - wy) * sx;
		out[o + 3] = 0;
		out[o + 4] = (xy - wz) * sy;
		out[o + 5] = (1 - (xx + zz)) * sy;
		out[o + 6] = (yz + wx) * sy;
		out[o + 7] = 0;
		out[o + 8] = (xz + wy) * sz;
		out[o + 9] = (yz - wx) * sz;
		out[o + 10] = (1 - (xx + yy)) * sz;
		out[o + 11] = 0;
		out[o + 12] = px;
		out[o + 13] = py;
		out[o + 14] = pz;
		out[o + 15] = 1;
	}
	function writeYRotScale(out, slot, px, py, pz, cosA, sinA, s) {
		const o = slot * 16;
		out[o] = cosA * s;
		out[o + 1] = 0;
		out[o + 2] = -sinA * s;
		out[o + 3] = 0;
		out[o + 4] = 0;
		out[o + 5] = 1;
		out[o + 6] = 0;
		out[o + 7] = 0;
		out[o + 8] = sinA * s;
		out[o + 9] = 0;
		out[o + 10] = cosA * s;
		out[o + 11] = 0;
		out[o + 12] = px;
		out[o + 13] = py;
		out[o + 14] = pz;
		out[o + 15] = 1;
	}
	function writeEulerUniformScale(out, slot, px, py, pz, rx, ry, rz, s) {
		const hx = rx * .5, hy = ry * .5, hz = rz * .5;
		const cx = Math.cos(hx), sx = Math.sin(hx);
		const cy = Math.cos(hy), sy = Math.sin(hy);
		const cz = Math.cos(hz), sz = Math.sin(hz);
		writeTRS(out, slot, px, py, pz, sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz, cx * cy * cz - sx * sy * sz, s, s, s);
	}
	function markPartialDirty(attr, floatCount) {
		if (typeof attr.clearUpdateRanges === "function" && typeof attr.addUpdateRange === "function") {
			attr.clearUpdateRanges();
			attr.addUpdateRange(0, floatCount);
		} else if (attr.updateRange) {
			attr.updateRange.offset = 0;
			attr.updateRange.count = floatCount;
		}
		attr.needsUpdate = true;
	}
	const GLSL_SAFE_MATH = `
float sq(float x) { return x * x; }
vec3 safeNorm(vec3 v) { return v / max(length(v), 1e-5); }
`;
	function fractJS(x) {
		return x - Math.floor(x);
	}
	function bakePortalAtlasTexture() {
		const S = 1024;
		const rgba = new Uint8Array(S * S * 4);
		const half = S * .5;
		if (typeof document !== "undefined") {
			const cv = document.createElement("canvas");
			cv.width = S;
			cv.height = S;
			const ctx = cv.getContext("2d", { willReadFrequently: true });
			const R = half;
			const copyChannel = (chOffset) => {
				const data = ctx.getImageData(0, 0, S, S).data;
				for (let i = 0, n = S * S; i < n; i++) rgba[i * 4 + chOffset] = data[i * 4];
			};
			const drawCircle = (rNorm, lwNorm, alpha = 1) => {
				ctx.beginPath();
				ctx.arc(half, half, rNorm * R, 0, Math.PI * 2);
				ctx.lineWidth = lwNorm * R;
				ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
				ctx.stroke();
			};
			ctx.clearRect(0, 0, S, S);
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			drawCircle(.948, .018, 1);
			drawCircle(.918, .011, .88);
			drawCircle(.886, .017, 1);
			drawCircle(.854, .011, .88);
			ctx.strokeStyle = "rgba(255,255,255,0.72)";
			ctx.lineWidth = .007 * R;
			for (let k = 0; k < 64; k++) {
				const a = k / 64 * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				ctx.beginPath();
				ctx.moveTo(half + ca * .919 * R, half + sa * .919 * R);
				ctx.lineTo(half + ca * .947 * R, half + sa * .947 * R);
				ctx.stroke();
			}
			ctx.strokeStyle = "rgba(255,255,255,0.86)";
			ctx.lineWidth = .0085 * R;
			for (let k = 0; k < 48; k++) {
				const a = k / 48 * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				ctx.beginPath();
				ctx.moveTo(half + ca * .855 * R, half + sa * .855 * R);
				ctx.lineTo(half + ca * .885 * R, half + sa * .885 * R);
				ctx.stroke();
			}
			drawCircle(.712, .013, .98);
			drawCircle(.44, .012, .94);
			drawCircle(.165, .012, .96);
			ctx.strokeStyle = "rgba(255,255,255,1.0)";
			ctx.lineWidth = .0135 * R;
			const runeMidR = .783 * R;
			const cellHalfU = .052 * R;
			const cellHalfV = .054 * R;
			for (let k = 0; k < 20; k++) {
				const a = (k + .5) / 20 * Math.PI * 2;
				const gid = k + 17;
				const h1 = fractJS(Math.sin(gid * 127.1 + 13.7) * 43758.5453);
				const h2 = fractJS(Math.sin(gid * 269.5 + 47.3) * 28461.9137);
				const h3 = fractJS(Math.sin(gid * 419.2 + 91.1) * 19384.2741);
				ctx.save();
				ctx.translate(half + Math.cos(a) * runeMidR, half + Math.sin(a) * runeMidR);
				ctx.rotate(a + Math.PI * .5);
				const seg = (x0, y0, x1, y1) => {
					ctx.beginPath();
					ctx.moveTo(x0 * cellHalfU, -y0 * cellHalfV);
					ctx.lineTo(x1 * cellHalfU, -y1 * cellHalfV);
					ctx.stroke();
				};
				if (h1 > .18) seg(0, -.72, 0, .72);
				if (h2 > .35) {
					seg(-.48, .2, 0, .72);
					seg(.48, .2, 0, .72);
				} else seg(-.5, .56, .5, .56);
				if (h3 > .48) seg(-.46, -.45, .46, .38);
				else seg(-.46, .38, .46, -.45);
				if (h1 > .55) seg(-.44, -.58, .44, -.58);
				else if (h2 > .5) {
					ctx.beginPath();
					ctx.arc(0, .18 * cellHalfV, .28 * cellHalfU, 0, Math.PI * 2);
					ctx.stroke();
				} else {
					seg(-.42, -.18, 0, -.68);
					seg(.42, -.18, 0, -.68);
				}
				ctx.restore();
			}
			for (let m = 0; m < 6; m++) {
				const a = m / 6 * Math.PI * 2;
				const sx = half + Math.cos(a) * .655 * R;
				const sy = half + Math.sin(a) * .655 * R;
				ctx.save();
				ctx.globalCompositeOperation = "destination-out";
				ctx.beginPath();
				ctx.arc(sx, sy, .106 * R, 0, Math.PI * 2);
				ctx.fillStyle = "#ffffff";
				ctx.fill();
				ctx.restore();
				ctx.strokeStyle = "rgba(255,255,255,1.0)";
				ctx.lineWidth = .012 * R;
				ctx.beginPath();
				ctx.arc(sx, sy, .095 * R, 0, Math.PI * 2);
				ctx.stroke();
				ctx.lineWidth = .0085 * R;
				ctx.strokeStyle = "rgba(255,255,255,0.84)";
				ctx.beginPath();
				ctx.arc(sx, sy, .052 * R, 0, Math.PI * 2);
				ctx.stroke();
				ctx.lineWidth = .0075 * R;
				ctx.strokeStyle = "rgba(255,255,255,0.74)";
				ctx.beginPath();
				ctx.moveTo(sx - .088 * R, sy);
				ctx.lineTo(sx + .088 * R, sy);
				ctx.moveTo(sx, sy - .088 * R);
				ctx.lineTo(sx, sy + .088 * R);
				ctx.stroke();
				ctx.fillStyle = "rgba(255,255,255,1.0)";
				ctx.beginPath();
				ctx.arc(sx, sy, .025 * R, 0, Math.PI * 2);
				ctx.fill();
			}
			copyChannel(0);
			ctx.clearRect(0, 0, S, S);
			drawCircle(.68, .009, .85);
			drawCircle(.395, .0085, .82);
			const drawRegPoly = (sides, circumR, rotRad, lwNorm, alpha) => {
				ctx.beginPath();
				for (let i = 0; i <= sides; i++) {
					const a = rotRad + i / sides * Math.PI * 2;
					const x = half + Math.cos(a) * circumR * R;
					const y = half + Math.sin(a) * circumR * R;
					if (i === 0) ctx.moveTo(x, y);
					else ctx.lineTo(x, y);
				}
				ctx.lineWidth = lwNorm * R;
				ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
				ctx.stroke();
			};
			const triCircum = .675;
			drawRegPoly(3, triCircum, 0, .0115, .96);
			drawRegPoly(3, triCircum, Math.PI / 3, .0115, .96);
			drawRegPoly(3, triCircum, Math.PI / 6, .0085, .72);
			drawRegPoly(3, triCircum, Math.PI / 2, .0085, .72);
			const sqCircum = .435;
			drawRegPoly(4, sqCircum, 0, .01, .95);
			drawRegPoly(4, sqCircum, Math.PI / 4, .01, .95);
			ctx.strokeStyle = "rgba(255,255,255,0.58)";
			ctx.lineWidth = .0065 * R;
			for (let k = 0; k < 12; k++) {
				const a = k / 12 * Math.PI * 2;
				ctx.beginPath();
				ctx.moveTo(half + Math.cos(a) * .16 * R, half + Math.sin(a) * .16 * R);
				ctx.lineTo(half + Math.cos(a) * .67 * R, half + Math.sin(a) * .67 * R);
				ctx.stroke();
			}
			const drawDiamondNeedle = (rot) => {
				ctx.save();
				ctx.translate(half, half);
				ctx.rotate(rot);
				const grad = ctx.createLinearGradient(-.4 * R, 0, .4 * R, 0);
				grad.addColorStop(0, "rgba(255,255,255,0)");
				grad.addColorStop(.5, "rgba(255,255,255,0.95)");
				grad.addColorStop(1, "rgba(255,255,255,0)");
				ctx.fillStyle = grad;
				ctx.beginPath();
				ctx.moveTo(-.4 * R, 0);
				ctx.lineTo(0, -.022 * R);
				ctx.lineTo(.4 * R, 0);
				ctx.lineTo(0, .022 * R);
				ctx.closePath();
				ctx.fill();
				ctx.restore();
			};
			drawDiamondNeedle(0);
			drawDiamondNeedle(Math.PI * .5);
			copyChannel(1);
			ctx.clearRect(0, 0, S, S);
			for (let m = 0; m < 6; m++) {
				const a = m / 6 * Math.PI * 2;
				const sx = half + Math.cos(a) * .655 * R;
				const sy = half + Math.sin(a) * .655 * R;
				ctx.fillStyle = "rgb(134,134,134)";
				ctx.beginPath();
				ctx.arc(sx, sy, .106 * R, 0, Math.PI * 2);
				ctx.fill();
				ctx.fillStyle = "rgb(255,255,255)";
				ctx.beginPath();
				ctx.arc(sx, sy, .03 * R, 0, Math.PI * 2);
				ctx.fill();
			}
			copyChannel(2);
		} else for (let y = 0; y < S; y++) {
			const dy = (y + .5) / half - 1;
			for (let x = 0; x < S; x++) {
				const dx = (x + .5) / half - 1;
				const r = Math.hypot(dx, dy);
				const o = (y * S + x) * 4;
				rgba[o] = Math.abs(r - .94) < .02 || Math.abs(r - .71) < .015 ? 255 : 0;
				rgba[o + 1] = Math.abs(r - .44) < .015 ? 255 : 0;
				rgba[o + 2] = 0;
			}
		}
		for (let i = 0, n = S * S; i < n; i++) rgba[i * 4 + 3] = 255;
		const tex = new three.DataTexture(rgba, S, S, three.RGBAFormat);
		tex.colorSpace = three.NoColorSpace;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.generateMipmaps = true;
		tex.anisotropy = 4;
		tex.needsUpdate = true;
		return tex;
	}
	function bakeRadialAtlasTexture() {
		const S = 512;
		const rgba = new Uint8Array(S * S * 4);
		const half = S * .5;
		if (typeof document !== "undefined") {
			const cv = document.createElement("canvas");
			cv.width = S;
			cv.height = S;
			const ctx = cv.getContext("2d", { willReadFrequently: true });
			const R = half;
			const copyChannel = (chOffset) => {
				const data = ctx.getImageData(0, 0, S, S).data;
				for (let i = 0, n = S * S; i < n; i++) rgba[i * 4 + chOffset] = data[i * 4];
			};
			ctx.clearRect(0, 0, S, S);
			ctx.lineCap = "round";
			ctx.strokeStyle = "rgba(255,255,255,0.92)";
			ctx.lineWidth = .015 * R;
			for (let k = 0; k < 8; k++) {
				const a0 = k / 8 * Math.PI * 2 + .08;
				const a1 = (k + 1) / 8 * Math.PI * 2 - .08;
				ctx.beginPath();
				ctx.arc(half, half, .84 * R, a0, a1);
				ctx.stroke();
			}
			ctx.fillStyle = "rgba(255,255,255,1.0)";
			for (let k = 0; k < 8; k++) {
				const a = k / 8 * Math.PI * 2;
				ctx.save();
				ctx.translate(half + Math.cos(a) * .84 * R, half + Math.sin(a) * .84 * R);
				ctx.rotate(a);
				ctx.beginPath();
				ctx.moveTo(.068 * R, 0);
				ctx.lineTo(0, -.028 * R);
				ctx.lineTo(-.068 * R, 0);
				ctx.lineTo(0, .028 * R);
				ctx.closePath();
				ctx.fill();
				ctx.restore();
			}
			copyChannel(0);
			ctx.clearRect(0, 0, S, S);
			ctx.strokeStyle = "rgba(255,255,255,0.88)";
			ctx.lineWidth = .012 * R;
			for (let k = 0; k < 24; k++) {
				const a0 = k / 24 * Math.PI * 2 + .04;
				const a1 = (k + .58) / 24 * Math.PI * 2;
				ctx.beginPath();
				ctx.arc(half, half, .64 * R, a0, a1);
				ctx.stroke();
			}
			ctx.strokeStyle = "rgba(255,255,255,0.82)";
			ctx.lineWidth = .009 * R;
			for (let k = 0; k < 32; k++) {
				const a = k / 32 * Math.PI * 2;
				ctx.beginPath();
				ctx.moveTo(half + Math.cos(a) * .69 * R, half + Math.sin(a) * .69 * R);
				ctx.lineTo(half + Math.cos(a) * .79 * R, half + Math.sin(a) * .79 * R);
				ctx.stroke();
			}
			copyChannel(1);
			ctx.clearRect(0, 0, S, S);
			const rng = createRng(90421);
			const drawBranch = (x, y, ang, len, widthPx, depth, alpha) => {
				const segs = depth === 0 ? 7 : 4;
				const step = len / segs;
				let cx = x, cy = y, ca = ang;
				for (let s = 0; s < segs; s++) {
					const u = s / segs;
					ca += (rng() - .5) * (depth === 0 ? .56 : .72);
					const nx = cx + Math.cos(ca) * step;
					const ny = cy + Math.sin(ca) * step;
					if (Math.hypot(nx - half, ny - half) / R > .94) break;
					ctx.strokeStyle = `rgba(255,255,255,${alpha * (1 - u * .65)})`;
					ctx.lineWidth = Math.max(1.1, widthPx * (1 - u * .72));
					ctx.beginPath();
					ctx.moveTo(cx, cy);
					ctx.lineTo(nx, ny);
					ctx.stroke();
					if (depth < 2 && s >= 1 && s <= segs - 2 && rng() > .42) {
						const forkSide = rng() > .5 ? 1 : -1;
						drawBranch(nx, ny, ca + forkSide * (.42 + rng() * .45), len * (.42 + rng() * .22), widthPx * .58, depth + 1, alpha * .78);
					}
					cx = nx;
					cy = ny;
				}
			};
			const mainRays = 8;
			for (let i = 0; i < mainRays; i++) drawBranch(half, half, i / mainRays * Math.PI * 2 + (rng() - .5) * .28, (.68 + rng() * .24) * R, 4.6 + rng() * 1.8, 0, 1);
			for (let i = 0; i < 5; i++) drawBranch(half, half, (i + .5) / 5 * Math.PI * 2 + (rng() - .5) * .4, (.44 + rng() * .22) * R, 2.8, 1, .75);
			copyChannel(2);
		}
		for (let i = 0, n = S * S; i < n; i++) rgba[i * 4 + 3] = 255;
		const tex = new three.DataTexture(rgba, S, S, three.RGBAFormat);
		tex.colorSpace = three.NoColorSpace;
		tex.wrapS = three.ClampToEdgeWrapping;
		tex.wrapT = three.ClampToEdgeWrapping;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.generateMipmaps = true;
		tex.anisotropy = 4;
		tex.needsUpdate = true;
		return tex;
	}
	function bakeSeamlessNoiseTexture() {
		const S = 128;
		const rgba = /* @__PURE__ */ new Uint8Array(65536);
		const hashPeriodic = (ix, iy, period, salt) => {
			const x = (ix % period + period) % period;
			const y = (iy % period + period) % period;
			let h = Math.imul(x + 37, 374761393) + Math.imul(y + 91, 668265263) + Math.imul(salt, 1442695041) | 0;
			h = Math.imul(h ^ h >>> 13, 1274126177);
			return ((h ^ h >>> 16) >>> 0) / 4294967296;
		};
		const tileNoise = (u, v, period, salt) => {
			const x = u * period;
			const y = v * period;
			const ix = Math.floor(x), iy = Math.floor(y);
			let fx = x - ix, fy = y - iy;
			fx = fx * fx * (3 - 2 * fx);
			fy = fy * fy * (3 - 2 * fy);
			const a = hashPeriodic(ix, iy, period, salt);
			const b = hashPeriodic(ix + 1, iy, period, salt);
			const c = hashPeriodic(ix, iy + 1, period, salt);
			const d = hashPeriodic(ix + 1, iy + 1, period, salt);
			return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
		};
		const tileFbm = (u, v, salt) => .56 * tileNoise(u, v, 8, salt) + .29 * tileNoise(u, v, 16, salt + 17) + .15 * tileNoise(u, v, 32, salt + 41);
		for (let y = 0; y < S; y++) {
			const v = y / S;
			for (let x = 0; x < S; x++) {
				const u = x / S;
				const o = (y * S + x) * 4;
				rgba[o] = Math.round(clamp(tileFbm(u, v, 11), 0, 1) * 255);
				rgba[o + 1] = Math.round(clamp(tileFbm(u, v, 73), 0, 1) * 255);
				rgba[o + 2] = Math.round(clamp(tileNoise(u, v, 24, 131), 0, 1) * 255);
				rgba[o + 3] = 255;
			}
		}
		const tex = new three.DataTexture(rgba, S, S, three.RGBAFormat);
		tex.colorSpace = three.NoColorSpace;
		tex.wrapS = three.RepeatWrapping;
		tex.wrapT = three.RepeatWrapping;
		tex.minFilter = three.LinearFilter;
		tex.magFilter = three.LinearFilter;
		tex.generateMipmaps = false;
		tex.needsUpdate = true;
		return tex;
	}
	function pushOutwardTri(positions, uvs, parts, indices, p0, p1, p2, uv0, uv1, uv2, partVal, refCenter) {
		const base = positions.length / 3;
		const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
		const e2x = p2[0] - p0[0], e2y = p2[1] - p0[1], e2z = p2[2] - p0[2];
		const nx = e1y * e2z - e1z * e2y;
		const ny = e1z * e2x - e1x * e2z;
		const nz = e1x * e2y - e1y * e2x;
		const cx = (p0[0] + p1[0] + p2[0]) / 3 - refCenter[0];
		const cy = (p0[1] + p1[1] + p2[1]) / 3 - refCenter[1];
		const cz = (p0[2] + p1[2] + p2[2]) / 3 - refCenter[2];
		const flip = nx * cx + ny * cy + nz * cz < 0;
		positions.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
		uvs.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
		parts.push(partVal, partVal, partVal);
		if (flip) indices.push(base, base + 2, base + 1);
		else indices.push(base, base + 1, base + 2);
	}
	function pushOutwardQuad(positions, uvs, parts, indices, p0, p1, p2, p3, uv0, uv1, uv2, uv3, partVal, refCenter) {
		pushOutwardTri(positions, uvs, parts, indices, p0, p1, p2, uv0, uv1, uv2, partVal, refCenter);
		pushOutwardTri(positions, uvs, parts, indices, p0, p2, p3, uv0, uv2, uv3, partVal, refCenter);
	}
	function createCruciformSwordGeometry() {
		const TOTAL_LEN = 2.9;
		const positions = [];
		const uvs = [];
		const parts = [];
		const indices = [];
		const along = (z) => clamp(-z / TOTAL_LEN, 0, 1);
		const bladeProfile = [
			[
				-2.9,
				0,
				0,
				1
			],
			[
				-2.74,
				.098,
				.068,
				1
			],
			[
				-2.58,
				.046,
				.044,
				1
			],
			[
				-2.24,
				.056,
				.048,
				1
			],
			[
				-2.14,
				.15,
				.075,
				1
			],
			[
				-2.04,
				.172,
				.066,
				0
			],
			[
				-1.68,
				.154,
				.058,
				0
			],
			[
				-1.12,
				.132,
				.052,
				0
			],
			[
				-.58,
				.096,
				.04,
				0
			],
			[
				-.24,
				.048,
				.022,
				0
			],
			[
				0,
				0,
				0,
				0
			]
		];
		const ringPts = (z, rx, ry) => [
			[
				rx,
				0,
				z
			],
			[
				0,
				ry,
				z
			],
			[
				-rx,
				0,
				z
			],
			[
				0,
				-ry,
				z
			]
		];
		const ringU = [
			0,
			1,
			0,
			1
		];
		for (let r = 0; r < bladeProfile.length - 1; r++) {
			const [z0, rx0, ry0, p0id] = bladeProfile[r];
			const [z1, rx1, ry1, p1id] = bladeProfile[r + 1];
			const v0 = along(z0);
			const v1 = along(z1);
			const ref = [
				0,
				0,
				(z0 + z1) * .5
			];
			const partVal = p1id;
			if (rx0 === 0 && ry0 === 0) {
				const apex = [
					0,
					0,
					z0
				];
				const pts1 = ringPts(z1, rx1, ry1);
				for (let k = 0; k < 4; k++) {
					const kn = k + 1 & 3;
					pushOutwardTri(positions, uvs, parts, indices, apex, pts1[kn], pts1[k], [.5, v0], [ringU[kn], v1], [ringU[k], v1], p0id, [
						0,
						0,
						(z0 + z1 * 2) / 3
					]);
				}
			} else if (rx1 === 0 && ry1 === 0) {
				const pts0 = ringPts(z0, rx0, ry0);
				const apex = [
					0,
					0,
					z1
				];
				for (let k = 0; k < 4; k++) {
					const kn = k + 1 & 3;
					pushOutwardTri(positions, uvs, parts, indices, pts0[k], pts0[kn], apex, [ringU[k], v0], [ringU[kn], v0], [1, v1], p0id, [
						0,
						0,
						(z0 * 2 + z1) / 3
					]);
				}
			} else {
				const pts0 = ringPts(z0, rx0, ry0);
				const pts1 = ringPts(z1, rx1, ry1);
				for (let k = 0; k < 4; k++) {
					const kn = k + 1 & 3;
					pushOutwardQuad(positions, uvs, parts, indices, pts0[k], pts0[kn], pts1[kn], pts1[k], [ringU[k], v0], [ringU[kn], v0], [ringU[kn], v1], [ringU[k], v1], partVal, ref);
				}
			}
		}
		const guardSections = [
			[
				.09,
				-2.14,
				.092,
				.074
			],
			[
				.26,
				-2.1,
				.068,
				.056
			],
			[
				.44,
				-2.02,
				.036,
				.034
			],
			[
				.54,
				-1.94,
				0,
				0
			]
		];
		for (const sign of [1, -1]) {
			const gPts = (sx, cz, rz, ry) => [
				[
					sx,
					0,
					cz + rz
				],
				[
					sx,
					ry,
					cz
				],
				[
					sx,
					0,
					cz - rz
				],
				[
					sx,
					-ry,
					cz
				]
			];
			for (let s = 0; s < guardSections.length - 1; s++) {
				const [x0, cz0, rz0, ry0] = guardSections[s];
				const [x1, cz1, rz1, ry1] = guardSections[s + 1];
				const sx0 = x0 * sign;
				const sx1 = x1 * sign;
				const ref = [
					(sx0 + sx1) * .5,
					0,
					(cz0 + cz1) * .5
				];
				if (rz1 === 0 && ry1 === 0) {
					const pts0 = gPts(sx0, cz0, rz0, ry0);
					const apex = [
						sx1,
						0,
						cz1
					];
					for (let k = 0; k < 4; k++) {
						const kn = k + 1 & 3;
						pushOutwardTri(positions, uvs, parts, indices, pts0[k], pts0[kn], apex, [.85, along(pts0[k][2])], [.85, along(pts0[kn][2])], [1, along(cz1)], 1, [
							sx0 * .8 + sx1 * .2,
							0,
							(cz0 * 2 + cz1) / 3
						]);
					}
				} else {
					const pts0 = gPts(sx0, cz0, rz0, ry0);
					const pts1 = gPts(sx1, cz1, rz1, ry1);
					for (let k = 0; k < 4; k++) {
						const kn = k + 1 & 3;
						pushOutwardQuad(positions, uvs, parts, indices, pts0[k], pts0[kn], pts1[kn], pts1[k], [.7, along(pts0[k][2])], [.95, along(pts0[kn][2])], [.95, along(pts1[kn][2])], [.7, along(pts1[k][2])], 1, ref);
					}
				}
			}
		}
		const gemZ = -2.11;
		const gemR = .085;
		const gemH = .095;
		const gCenter = [
			0,
			0,
			gemZ
		];
		const gRing = [
			[
				gemR,
				0,
				gemZ
			],
			[
				0,
				0,
				-2.0037499999999997
			],
			[
				-.085,
				0,
				gemZ
			],
			[
				0,
				0,
				gemZ - gemR * 1.25
			]
		];
		for (const sy of [1, -1]) {
			const apex = [
				0,
				sy * gemH,
				gemZ
			];
			for (let k = 0; k < 4; k++) {
				const kn = k + 1 & 3;
				pushOutwardTri(positions, uvs, parts, indices, gRing[k], gRing[kn], apex, [1, along(gRing[k][2])], [1, along(gRing[kn][2])], [1, along(gemZ)], 2, gCenter);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aPart", new three.Float32BufferAttribute(parts, 1));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	function createSwordAuraQuadGeometry() {
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(new Float32Array([
			-.5,
			0,
			-1.08,
			.5,
			0,
			-1.08,
			.5,
			0,
			.18,
			-.5,
			0,
			.18
		]), 3));
		geo.setAttribute("uv", new three.BufferAttribute(new Float32Array([
			0,
			1.08,
			1,
			1.08,
			1,
			-.18,
			0,
			-.18
		]), 2));
		geo.setIndex([
			0,
			1,
			2,
			0,
			2,
			3
		]);
		return geo;
	}
	function createSonicBoomRingsGeometry(radialSegs = 36) {
		const positions = [];
		const uvs = [];
		const ringIds = [];
		const indices = [];
		for (const sp of [{
			zFront: 0,
			zBack: -.26,
			rIn: .72,
			rOut: 1,
			id: 0
		}, {
			zFront: -.78,
			zBack: -.98,
			rIn: .84,
			rOut: 1.1,
			id: 1
		}]) {
			const base = positions.length / 3;
			for (let x = 0; x <= radialSegs; x++) {
				const u = x / radialSegs;
				const a = u * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				positions.push(ca * sp.rIn, sa * sp.rIn, sp.zFront);
				uvs.push(u, 0);
				ringIds.push(sp.id);
				positions.push(ca * sp.rOut, sa * sp.rOut, sp.zBack);
				uvs.push(u, 1);
				ringIds.push(sp.id);
			}
			for (let x = 0; x < radialSegs; x++) {
				const i0 = base + x * 2;
				indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
			}
		}
		const vaneCount = 4;
		const vaneSegs = 10;
		for (let k = 0; k < vaneCount; k++) {
			const base = positions.length / 3;
			const baseA = k / vaneCount * Math.PI * 2 + .35;
			for (let j = 0; j <= vaneSegs; j++) {
				const v = j / vaneSegs;
				const z = lerp(.52, -1.68, v);
				const r = lerp(.36, 1.08, Math.pow(v, .78));
				const ang = baseA + v * .28;
				const halfW = .085 * Math.sin(Math.pow(v, .7) * Math.PI);
				const ca = Math.cos(ang), sa = Math.sin(ang);
				const tx = -sa * halfW, ty = ca * halfW;
				positions.push(ca * r - tx, sa * r - ty, z);
				uvs.push(0, v);
				ringIds.push(2);
				positions.push(ca * r + tx, sa * r + ty, z);
				uvs.push(1, v);
				ringIds.push(2);
			}
			for (let j = 0; j < vaneSegs; j++) {
				const i0 = base + j * 2;
				indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aRingId", new three.Float32BufferAttribute(ringIds, 1));
		geo.setIndex(indices);
		return geo;
	}
	function createCrystalShardGeometry() {
		const positions = [];
		const uvs = [];
		const parts = [];
		const indices = [];
		const ref = [
			0,
			0,
			0
		];
		const top = [
			0,
			.145,
			0
		];
		const bot = [
			0,
			-.095,
			0
		];
		const ring = [
			[
				.036,
				.015,
				0
			],
			[
				0,
				.025,
				.028
			],
			[
				-.036,
				.015,
				0
			],
			[
				0,
				.005,
				-.028
			]
		];
		for (let k = 0; k < 4; k++) {
			const kn = k + 1 & 3;
			pushOutwardTri(positions, uvs, parts, indices, ring[k], ring[kn], top, [0, .5], [1, .5], [.5, 1], 0, ref);
			pushOutwardTri(positions, uvs, parts, indices, ring[kn], ring[k], bot, [1, .5], [0, .5], [.5, 0], 0, ref);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	function createCentralVortexGeometry() {
		const positions = [];
		const uvs = [];
		const strandIds = [];
		const indices = [];
		const strands = 6;
		const hSegs = 40;
		for (let s = 0; s < strands; s++) {
			const base = positions.length / 3;
			const baseAngle = s / strands * Math.PI * 2;
			const halfWidth = .22 + s % 2 * .08;
			for (let i = 0; i <= hSegs; i++) {
				const v = i / hSegs;
				const y = lerp(.06, 4.35, v);
				const r = lerp(2.75, 1.35, Math.sin(v * Math.PI * .82)) + s % 2 * .25;
				const theta = baseAngle + v * Math.PI * 2.1;
				const nx = Math.cos(theta), nz = Math.sin(theta);
				const tx = -nz * halfWidth * (.45 + .55 * Math.sin(v * Math.PI));
				const tz = nx * halfWidth * (.45 + .55 * Math.sin(v * Math.PI));
				const ty = .12 * halfWidth;
				positions.push(nx * r - tx, y - ty, nz * r - tz);
				uvs.push(0, v);
				strandIds.push(s / strands);
				positions.push(nx * r + tx, y + ty, nz * r + tz);
				uvs.push(1, v);
				strandIds.push(s / strands);
			}
			for (let i = 0; i < hSegs; i++) {
				const i0 = base + i * 2;
				indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aStrand", new three.Float32BufferAttribute(strandIds, 1));
		geo.setIndex(indices);
		return geo;
	}
	function createDomeHaloArcsGeometry() {
		const positions = [];
		const uvs = [];
		const arcIds = [];
		const indices = [];
		const ribbonSpecs = [
			{
				elevDeg: 24,
				r: 14.3,
				w: .44,
				tiltX: .07,
				tiltZ: -.05,
				segs: 64,
				id: 0
			},
			{
				elevDeg: 46,
				r: 15.3,
				w: .48,
				tiltX: -.08,
				tiltZ: .07,
				segs: 64,
				id: 1
			},
			{
				elevDeg: 68,
				r: 14,
				w: .4,
				tiltX: .09,
				tiltZ: .04,
				segs: 56,
				id: 2
			}
		];
		const m = new three.Matrix4();
		const vA = new three.Vector3();
		const vB = new three.Vector3();
		for (const spec of ribbonSpecs) {
			const base = positions.length / 3;
			const el = spec.elevDeg * Math.PI / 180;
			const ringR = Math.cos(el) * spec.r;
			const ringY = Math.sin(el) * spec.r;
			const dr = Math.sin(el) * spec.w * .5;
			const dy = Math.cos(el) * spec.w * .5;
			m.makeRotationX(spec.tiltX).multiply(new three.Matrix4().makeRotationZ(spec.tiltZ));
			for (let i = 0; i <= spec.segs; i++) {
				const u = i / spec.segs;
				const a = u * Math.PI * 2;
				const ca = Math.cos(a), sa = Math.sin(a);
				vA.set(ca * (ringR + dr), ringY - dy, sa * (ringR + dr)).applyMatrix4(m);
				vB.set(ca * (ringR - dr), ringY + dy, sa * (ringR - dr)).applyMatrix4(m);
				positions.push(vA.x, vA.y, vA.z, vB.x, vB.y, vB.z);
				uvs.push(u, 0, u, 1);
				arcIds.push(spec.id, spec.id);
			}
			for (let i = 0; i < spec.segs; i++) {
				const i0 = base + i * 2;
				indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
			}
		}
		for (let c = 0; c < 6; c++) {
			const base = positions.length / 3;
			const az0 = c / 6 * Math.PI * 2 + .25;
			const segs = 24;
			const r = 14.8 + c % 2 * .65;
			const hw = .34;
			for (let i = 0; i <= segs; i++) {
				const u = i / segs;
				const el = lerp(.32, 1.24, u);
				const az = az0 + u * .85 * (c % 2 === 0 ? 1 : -1);
				const hr = Math.cos(el) * r;
				const hy = Math.sin(el) * r;
				const cx = Math.cos(az) * hr;
				const cz = Math.sin(az) * hr;
				const taper = Math.sin(u * Math.PI);
				const px = -Math.sin(az) * hw * taper;
				const pz = Math.cos(az) * hw * taper;
				positions.push(cx - px, hy - hw * .35 * taper, cz - pz);
				uvs.push(u, 0);
				arcIds.push(3 + c);
				positions.push(cx + px, hy + hw * .35 * taper, cz + pz);
				uvs.push(u, 1);
				arcIds.push(3 + c);
			}
			for (let i = 0; i < segs; i++) {
				const i0 = base + i * 2;
				indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setAttribute("aArcId", new three.Float32BufferAttribute(arcIds, 1));
		geo.setIndex(indices);
		return geo;
	}
	function createAxialQuadGeometry() {
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(new Float32Array([
			-.5,
			0,
			-1,
			.5,
			0,
			-1,
			.5,
			0,
			0,
			-.5,
			0,
			0
		]), 3));
		geo.setAttribute("uv", new three.BufferAttribute(new Float32Array([
			0,
			1,
			1,
			1,
			1,
			0,
			0,
			0
		]), 2));
		geo.setIndex([
			0,
			1,
			2,
			0,
			2,
			3
		]);
		return geo;
	}
	function createUnitQuadGeometry() {
		return new three.PlaneGeometry(1, 1);
	}
	function createHorizontalQuadGeometry() {
		const g = new three.PlaneGeometry(1, 1);
		g.rotateX(-Math.PI / 2);
		return g;
	}
	function createSlashRingGeometry(segs = 36) {
		const positions = [];
		const uvs = [];
		const indices = [];
		for (let i = 0; i <= segs; i++) {
			const u = i / segs;
			const a = u * Math.PI * 2;
			const ca = Math.cos(a), sa = Math.sin(a);
			positions.push(ca * .58, sa * .58, 0);
			uvs.push(u, 0);
			positions.push(ca * 1, sa * 1, 0);
			uvs.push(u, 1);
		}
		for (let i = 0; i < segs; i++) {
			const i0 = i * 2;
			indices.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		return geo;
	}
	let _sharedCache = null;
	function acquireSharedResources() {
		if (!_sharedCache) _sharedCache = {
			refCount: 0,
			portalAtlas: bakePortalAtlasTexture(),
			radialAtlas: bakeRadialAtlasTexture(),
			noiseTex: bakeSeamlessNoiseTexture(),
			baseGeos: {
				sword: createCruciformSwordGeometry(),
				aura: createSwordAuraQuadGeometry(),
				cone: createSonicBoomRingsGeometry(36),
				shard: createCrystalShardGeometry(),
				vortex: createCentralVortexGeometry(),
				domeArc: createDomeHaloArcsGeometry(),
				axialQuad: createAxialQuadGeometry(),
				unitQuad: createUnitQuadGeometry(),
				horizQuad: createHorizontalQuadGeometry(),
				slashRing: createSlashRingGeometry(36)
			}
		};
		_sharedCache.refCount++;
		return _sharedCache;
	}
	function prewarmPrecisionSwordRainCache() {
		acquireSharedResources();
		releaseSharedResources();
		return true;
	}
	function clearPrecisionSwordRainCache() {
		if (!_sharedCache || _sharedCache.refCount > 0) return false;
		_sharedCache.portalAtlas.dispose();
		_sharedCache.radialAtlas.dispose();
		_sharedCache.noiseTex.dispose();
		for (const g of Object.values(_sharedCache.baseGeos)) g.dispose();
		_sharedCache = null;
		return true;
	}
	function releaseSharedResources() {
		if (!_sharedCache) return;
		_sharedCache.refCount--;
		if (_sharedCache.refCount <= 0) {
			_sharedCache.portalAtlas.dispose();
			_sharedCache.radialAtlas.dispose();
			_sharedCache.noiseTex.dispose();
			for (const g of Object.values(_sharedCache.baseGeos)) g.dispose();
			_sharedCache = null;
		}
	}
	function wrapSharedGeometry(baseGeo, isInstancedBuffer = false) {
		const geo = isInstancedBuffer ? new three.InstancedBufferGeometry() : new three.BufferGeometry();
		const sharedKeys = [];
		for (const [k, attr] of Object.entries(baseGeo.attributes)) {
			geo.setAttribute(k, attr);
			sharedKeys.push(k);
		}
		if (baseGeo.index) geo.setIndex(baseGeo.index);
		geo.boundingSphere = new three.Sphere(new three.Vector3(0, 6.5, 0), 26);
		geo.userData._sharedKeys = sharedKeys;
		return geo;
	}
	const BUILTIN_FULLSCREEN_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
	const BUILTIN_SANITIZE = `
vec3 sanitizeFinite(vec3 c) {
  float r = (c.r >= 0.0 && c.r <= 64.0) ? c.r : 0.0;
  float g = (c.g >= 0.0 && c.g <= 64.0) ? c.g : 0.0;
  float b = (c.b >= 0.0 && c.b <= 64.0) ? c.b : 0.0;
  return vec3(r, g, b);
}
`;
	const BUILTIN_EXTRACT_FRAG = `
uniform sampler2D tInput;
uniform vec2 uTexelSize;
varying vec2 vUv;
${BUILTIN_SANITIZE}
vec3 extractBright(vec3 raw) {
  vec3 c = sanitizeFinite(raw);
  float peak = max(c.r, max(c.g, c.b));
  float w = smoothstep(0.28, 0.86, peak);
  vec3 capped = c / (1.0 + max(0.0, peak - 0.95) * 0.82);
  return capped * w;
}
void main() {
  vec2 h = uTexelSize * 0.5;
  vec3 sum =
    extractBright(texture2D(tInput, vUv + vec2(-h.x, -h.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2( h.x, -h.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2(-h.x,  h.y)).rgb) +
    extractBright(texture2D(tInput, vUv + vec2( h.x,  h.y)).rgb);
  gl_FragColor = vec4(sum * 0.25, 1.0);
}
`;
	const BUILTIN_KAWASE_FRAG = `
uniform sampler2D tInput;
uniform vec2 uOffset;
varying vec2 vUv;
void main() {
  vec3 sum = texture2D(tInput, vUv).rgb * 0.28;
  sum += texture2D(tInput, vUv + vec2(-uOffset.x, -uOffset.y)).rgb * 0.18;
  sum += texture2D(tInput, vUv + vec2( uOffset.x, -uOffset.y)).rgb * 0.18;
  sum += texture2D(tInput, vUv + vec2(-uOffset.x,  uOffset.y)).rgb * 0.18;
  sum += texture2D(tInput, vUv + vec2( uOffset.x,  uOffset.y)).rgb * 0.18;
  gl_FragColor = vec4(sum, 1.0);
}
`;
	const BUILTIN_COMPOSITE_FRAG = `
uniform sampler2D tBase;
uniform sampler2D tTight;
uniform sampler2D tMid;
uniform sampler2D tWide;
uniform float uGlowStrength;
uniform float uLightBgScale;
varying vec2 vUv;
${BUILTIN_SANITIZE}
void main() {
  vec3 col = sanitizeFinite(texture2D(tBase, vUv).rgb);
  if (uGlowStrength > 0.001) {
    vec3 glow =
      texture2D(tTight, vUv).rgb * 0.44 +
      texture2D(tMid, vUv).rgb * 0.22 +
      texture2D(tWide, vUv).rgb * 0.075;
    col += glow * (uGlowStrength * uLightBgScale);
  }
  float maxC = max(col.r, max(col.g, col.b));
  if (maxC > 0.86) {
    float compressed = 0.86 + (maxC - 0.86) / (1.0 + (maxC - 0.86) * 1.18);
    col *= compressed / maxC;
  }
  col = clamp(col, 0.0, 1.0);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;
	function createInternalGlowRenderer(renderer, maxPyramidDim = 640) {
		const gl = renderer && typeof renderer.getContext === "function" ? renderer.getContext() : null;
		const isWebGL2 = Boolean(renderer.capabilities?.isWebGL2);
		const type = (gl ? isWebGL2 ? Boolean(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")) : Boolean(gl.getExtension("EXT_color_buffer_half_float") && gl.getExtension("OES_texture_half_float_linear")) : false) ? three.HalfFloatType : three.UnsignedByteType;
		const quadScene = new three.Scene();
		const quadCam = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
		const quadGeo = new three.BufferGeometry();
		quadGeo.setAttribute("position", new three.Float32BufferAttribute([
			-1,
			-1,
			0,
			3,
			-1,
			0,
			-1,
			3,
			0
		], 3));
		quadGeo.setAttribute("uv", new three.Float32BufferAttribute([
			0,
			0,
			2,
			0,
			0,
			2
		], 2));
		const extractMat = new three.ShaderMaterial({
			vertexShader: BUILTIN_FULLSCREEN_VERT,
			fragmentShader: BUILTIN_EXTRACT_FRAG,
			uniforms: {
				tInput: { value: null },
				uTexelSize: { value: new three.Vector2(1 / 1280, 1 / 720) }
			},
			depthTest: false,
			depthWrite: false,
			fog: false,
			toneMapped: false
		});
		const kawaseMat = new three.ShaderMaterial({
			vertexShader: BUILTIN_FULLSCREEN_VERT,
			fragmentShader: BUILTIN_KAWASE_FRAG,
			uniforms: {
				tInput: { value: null },
				uOffset: { value: new three.Vector2(1 / 640, 1 / 450) }
			},
			depthTest: false,
			depthWrite: false,
			fog: false,
			toneMapped: false
		});
		const compositeMat = new three.ShaderMaterial({
			vertexShader: BUILTIN_FULLSCREEN_VERT,
			fragmentShader: BUILTIN_COMPOSITE_FRAG,
			uniforms: {
				tBase: { value: null },
				tTight: { value: null },
				tMid: { value: null },
				tWide: { value: null },
				uGlowStrength: { value: 1 },
				uLightBgScale: { value: 1 }
			},
			depthTest: false,
			depthWrite: false,
			fog: false,
			toneMapped: false
		});
		const quad = new three.Mesh(quadGeo, extractMat);
		quad.frustumCulled = false;
		quadScene.add(quad);
		let w = 0, h = 0, cap = maxPyramidDim, targets = null;
		const savedViewport = new three.Vector4();
		const savedScissor = new three.Vector4();
		const savedColor = new three.Color();
		const savedVis = [];
		const autoBackdrop = [];
		const makeRT = (rw, rh, depth, samples = 0) => {
			const rt = new three.WebGLRenderTarget(Math.max(2, rw), Math.max(2, rh), {
				type,
				format: three.RGBAFormat,
				minFilter: three.LinearFilter,
				magFilter: three.LinearFilter,
				depthBuffer: depth,
				stencilBuffer: false,
				samples
			});
			rt.texture.colorSpace = three.LinearSRGBColorSpace;
			return rt;
		};
		const ensureSize = (rw, rh, desiredCap) => {
			const nextCap = Math.max(128, desiredCap || cap);
			if (targets && w === rw && h === rh && cap === nextCap) return;
			if (targets) Object.values(targets).forEach((rt) => rt && rt.dispose && rt.dispose());
			w = rw;
			h = rh;
			cap = nextCap;
			let w1 = Math.max(2, w >> 1), h1 = Math.max(2, h >> 1);
			const md = Math.max(w1, h1);
			if (md > cap) {
				const k = cap / md;
				w1 = Math.max(2, Math.floor(w1 * k));
				h1 = Math.max(2, Math.floor(h1 * k));
			}
			const w2 = Math.max(2, w1 >> 1), h2 = Math.max(2, h1 >> 1);
			const w3 = Math.max(2, w2 >> 1), h3 = Math.max(2, h2 >> 1);
			const hwMax = isWebGL2 ? renderer.capabilities.maxSamples || 0 : 0;
			const dpr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
			const samples = type === three.HalfFloatType && dpr < 1.5 ? Math.min(2, hwMax) : 0;
			targets = {
				base: makeRT(w, h, true, samples),
				vfxOnly: null,
				t1a: makeRT(w1, h1, false),
				t1b: makeRT(w1, h1, false),
				t2: makeRT(w2, h2, false),
				t3: makeRT(w3, h3, false)
			};
		};
		const pass = (mat, rt, face = 0, mip = 0) => {
			quad.material = mat;
			if (rt) renderer.setRenderTarget(rt, face, mip);
			else renderer.setRenderTarget(null);
			renderer.render(quadScene, quadCam);
		};
		return {
			async prewarmShaders() {
				const mats = [
					extractMat,
					kawaseMat,
					compositeMat
				];
				for (let i = 0; i < mats.length; i++) {
					quad.material = mats[i];
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(quadScene, quadCam);
					else if (typeof renderer.compile === "function") renderer.compile(quadScene, quadCam);
				}
			},
			render(scene, camera, vfxGroup, glowStrength, rw, rh, desiredCap, prevRT, prevFace, prevMip, opts = {}) {
				ensureSize(Math.max(2, Math.floor(rw)), Math.max(2, Math.floor(rh)), desiredCap);
				const prevAuto = renderer.autoClear;
				const prevScissorTest = renderer.getScissorTest();
				renderer.getViewport(savedViewport);
				renderer.getScissor(savedScissor);
				renderer.getClearColor(savedColor);
				const prevAlpha = renderer.getClearAlpha();
				renderer.setScissorTest(false);
				try {
					renderer.setRenderTarget(targets.base);
					renderer.clear(true, true, false);
					renderer.render(scene, camera);
					let brightSrc = targets.base.texture;
					let srcW = w, srcH = h;
					const bg = scene.background;
					const autoBright = Boolean(bg && bg.isColor && Math.max(bg.r, bg.g, bg.b) > .25);
					const isolateVfx = opts.isolateVfx !== void 0 ? Boolean(opts.isolateVfx) : autoBright;
					if (isolateVfx) {
						if (!targets.vfxOnly) targets.vfxOnly = makeRT(targets.t1a.width, targets.t1a.height, true, 0);
						let bgObjs = opts.backdropObjects;
						if (!bgObjs) {
							autoBackdrop.length = 0;
							for (let i = 0; i < scene.children.length; i++) {
								const child = scene.children[i];
								if (child === vfxGroup) continue;
								let containsVfx = false;
								let p = vfxGroup ? vfxGroup.parent : null;
								while (p) {
									if (p === child) {
										containsVfx = true;
										break;
									}
									p = p.parent;
								}
								if (!containsVfx) autoBackdrop.push(child);
							}
							bgObjs = autoBackdrop;
						}
						savedVis.length = bgObjs.length;
						for (let i = 0; i < bgObjs.length; i++) {
							savedVis[i] = bgObjs[i].visible;
							bgObjs[i].visible = false;
						}
						const prevBg = scene.background;
						scene.background = null;
						try {
							renderer.setClearColor(0, 0);
							renderer.setRenderTarget(targets.vfxOnly);
							renderer.clear(true, true, false);
							renderer.render(scene, camera);
						} finally {
							scene.background = prevBg;
							for (let i = 0; i < bgObjs.length; i++) bgObjs[i].visible = savedVis[i];
							renderer.setClearColor(savedColor, prevAlpha);
						}
						brightSrc = targets.vfxOnly.texture;
						srcW = targets.vfxOnly.width;
						srcH = targets.vfxOnly.height;
					}
					extractMat.uniforms.tInput.value = brightSrc;
					extractMat.uniforms.uTexelSize.value.set(1 / srcW, 1 / srcH);
					pass(extractMat, targets.t1a);
					kawaseMat.uniforms.tInput.value = targets.t1a.texture;
					kawaseMat.uniforms.uOffset.value.set(1.25 / targets.t1a.width, 1.25 / targets.t1a.height);
					pass(kawaseMat, targets.t1b);
					kawaseMat.uniforms.tInput.value = targets.t1b.texture;
					kawaseMat.uniforms.uOffset.value.set(1.85 / targets.t1a.width, 1.85 / targets.t1a.height);
					pass(kawaseMat, targets.t2);
					kawaseMat.uniforms.tInput.value = targets.t2.texture;
					kawaseMat.uniforms.uOffset.value.set(1.85 / targets.t2.width, 1.85 / targets.t2.height);
					pass(kawaseMat, targets.t3);
					compositeMat.uniforms.tBase.value = targets.base.texture;
					compositeMat.uniforms.tTight.value = targets.t1b.texture;
					compositeMat.uniforms.tMid.value = targets.t2.texture;
					compositeMat.uniforms.tWide.value = targets.t3.texture;
					compositeMat.uniforms.uGlowStrength.value = glowStrength;
					compositeMat.uniforms.uLightBgScale.value = isolateVfx ? .55 : 1;
					pass(compositeMat, prevRT, prevFace, prevMip);
				} finally {
					renderer.setRenderTarget(prevRT, prevFace, prevMip);
					renderer.setViewport(savedViewport);
					renderer.setScissor(savedScissor);
					renderer.setScissorTest(prevScissorTest);
					renderer.setClearColor(savedColor, prevAlpha);
					renderer.autoClear = prevAuto;
				}
			},
			dispose() {
				if (targets) Object.values(targets).forEach((rt) => rt && rt.dispose && rt.dispose());
				quadGeo.dispose();
				extractMat.dispose();
				kawaseMat.dispose();
				compositeMat.dispose();
			}
		};
	}
	const SHARED_GLOW_PIPELINES = /* @__PURE__ */ new WeakMap();
	function acquireGlowPipeline(renderer, owner, desiredCap) {
		let entry = SHARED_GLOW_PIPELINES.get(renderer);
		if (!entry) {
			entry = {
				pipeline: createInternalGlowRenderer(renderer, desiredCap),
				owners: /* @__PURE__ */ new Set(),
				renderer
			};
			SHARED_GLOW_PIPELINES.set(renderer, entry);
		}
		entry.owners.add(owner);
		return entry;
	}
	function releaseGlowPipeline(entry, owner) {
		if (!entry) return;
		entry.owners.delete(owner);
		if (entry.owners.size === 0) {
			entry.pipeline.dispose();
			if (SHARED_GLOW_PIPELINES.get(entry.renderer) === entry) SHARED_GLOW_PIPELINES.delete(entry.renderer);
		}
	}
	function createPrecisionSwordRainEffect(specOrOptions, maybeOptions) {
		const isSpec = Boolean(specOrOptions && typeof specOrOptions === "object" && typeof specOrOptions.id === "string");
		const spec = isSpec ? specOrOptions : { id: "precision-sword-rain" };
		const rawOptions = isSpec ? maybeOptions ?? {} : specOrOptions ?? {};
		const lifecycle = {
			start: PRECISION_SWORD_RAIN.start,
			end: PRECISION_SWORD_RAIN.end,
			...spec.lifecycle
		};
		const settings = normalizePrecisionSwordRainOptions(rawOptions);
		const rng = createRng(Math.floor(finiteRange(rawOptions.seed ?? spec.seed, 1, 2147483647, PRECISION_SWORD_RAIN.seed)));
		const shared = acquireSharedResources();
		const rootGroup = new three.Group();
		rootGroup.name = spec.id;
		const SWORD_LEN = 2.9;
		const initialPalette = derivePrecisionSwordRainPalette(settings.color, settings.secondaryColor);
		const uCoreColor = { value: new three.Color(initialPalette.core) };
		const uPrimaryColor = { value: new three.Color(initialPalette.primary) };
		const uAccentColor = { value: new three.Color(initialPalette.accent) };
		const uDeepColor = { value: new three.Color(initialPalette.deep) };
		const uSparkColor = { value: new three.Color(initialPalette.spark) };
		const uDissolveDeep = { value: new three.Color(initialPalette.dissolveDeep) };
		const uIntensity = { value: settings.intensity };
		const uTime = { value: 0 };
		const uPortalAtlas = { value: shared.portalAtlas };
		const uRadialAtlas = { value: shared.radialAtlas };
		const uNoiseTex = { value: shared.noiseTex };
		const sharedUniforms = () => ({
			uTime,
			uCoreColor,
			uPrimaryColor,
			uAccentColor,
			uDeepColor,
			uSparkColor,
			uDissolveDeep,
			uIntensity,
			uNoiseTex
		});
		const tierDefs = [
			{
				count: 14,
				elevMin: 21,
				elevMax: 33,
				rMin: 12.4,
				rMax: 14.6,
				azOffset: 0,
				hitRMin: 1.45,
				hitRMax: 2.65
			},
			{
				count: 16,
				elevMin: 38,
				elevMax: 55,
				rMin: 13.4,
				rMax: 16,
				azOffset: .21,
				hitRMin: .72,
				hitRMax: 1.75
			},
			{
				count: 10,
				elevMin: 60,
				elevMax: 78,
				rMin: 12.6,
				rMax: 15,
				azOffset: .48,
				hitRMin: .18,
				hitRMax: .92
			}
		];
		const fireSlotBySword = new Array(40);
		{
			const used = new Array(40).fill(false);
			let cursor = 3;
			for (let slot = 0; slot < 40; slot++) {
				while (used[cursor]) cursor = (cursor + 1) % 40;
				fireSlotBySword[cursor] = slot;
				used[cursor] = true;
				cursor = (cursor + 17) % 40;
			}
		}
		const swords = [];
		let idxCounter = 0;
		const _tmpQuat = new three.Quaternion();
		for (let tierIdx = 0; tierIdx < tierDefs.length; tierIdx++) {
			const td = tierDefs[tierIdx];
			for (let j = 0; j < td.count; j++) {
				const i = idxCounter++;
				const frac = j / td.count;
				const az = frac * Math.PI * 2 + td.azOffset + (rng() - .5) * .1;
				const elev = lerp(td.elevMin, td.elevMax, (j % 2 === 0 ? .28 : .78) + (rng() - .5) * .22) * Math.PI / 180;
				const baseRadius = lerp(td.rMin, td.rMax, rng());
				const cosE = Math.cos(elev);
				const domeDir = new three.Vector3(Math.cos(az) * cosE, Math.sin(elev), Math.sin(az) * cosE).normalize();
				const hitR = lerp(td.hitRMin, td.hitRMax, rng());
				const hitAz = az + (rng() - .5) * .26;
				const groundHitPos = new three.Vector3(Math.cos(hitAz) * hitR, 0, Math.sin(hitAz) * hitR);
				const portalDefault = domeDir.clone().multiplyScalar(baseRadius);
				const aimDir = groundHitPos.clone().sub(portalDefault).normalize();
				const outDir = aimDir.clone().negate();
				const worldUp = Math.abs(aimDir.y) > .94 ? new three.Vector3(1, 0, 0) : new three.Vector3(0, 1, 0);
				const sideAxis = new three.Vector3().crossVectors(worldUp, aimDir).normalize();
				const upAxis = new three.Vector3().crossVectors(aimDir, sideAxis).normalize();
				const rotMat = new three.Matrix4().makeBasis(sideAxis, upAxis, aimDir);
				const baseQuat = new three.Quaternion().setFromRotationMatrix(rotMat);
				const rollQuat = new three.Quaternion().setFromAxisAngle(aimDir, (rng() - .5) * .42);
				baseQuat.premultiply(rollQuat);
				const emergeStart = lerp(.04, 1.56, clamp((tierIdx * .36 + frac * .58 + rng() * .08) / 1.38, 0, 1));
				const emergeDuration = lerp(.34, .4, rng());
				const fireSlot = fireSlotBySword[i];
				const launchTime = 2 + fireSlot * .05;
				const flightDuration = .055;
				const hitTime = launchTime + flightDuration;
				const embedDepth = lerp(.42, .72, rng());
				const dissolveStart = 4.04 + tierIdx * .08 + rng() * .24;
				const dissolveDuration = lerp(1.52, 1.76, rng());
				const slashTilt = (rng() - .5) * .45;
				const crackRot = rng() * Math.PI * 2;
				_tmpQuat.setFromAxisAngle(sideAxis, slashTilt);
				const slashQuat = baseQuat.clone().premultiply(_tmpQuat);
				const slashPosX = groundHitPos.x + outDir.x * .35;
				const slashPosY = Math.max(.28, outDir.y * .35);
				const slashPosZ = groundHitPos.z + outDir.z * .35;
				const scaleFactor = lerp(.9, 1.15, rng());
				const entryAlongConst = clamp(embedDepth / SWORD_LEN, .1, .36);
				swords.push({
					id: i,
					tierIdx,
					fireSlot,
					groundHitPos,
					gx: groundHitPos.x,
					gz: groundHitPos.z,
					ox: outDir.x,
					oy: outDir.y,
					oz: outDir.z,
					ax: aimDir.x,
					ay: aimDir.y,
					az: aimDir.z,
					sx: sideAxis.x,
					sy: sideAxis.y,
					sz: sideAxis.z,
					ux: upAxis.x,
					uy: upAxis.y,
					uz: upAxis.z,
					qx: baseQuat.x,
					qy: baseQuat.y,
					qz: baseQuat.z,
					qw: baseQuat.w,
					sqx: slashQuat.x,
					sqy: slashQuat.y,
					sqz: slashQuat.z,
					sqw: slashQuat.w,
					slashPosX,
					slashPosY,
					slashPosZ,
					baseRadius,
					scaleFactor,
					phaseOffset: rng() * Math.PI * 2,
					emergeStart,
					emergeDuration,
					invEmergeDuration: 1 / emergeDuration,
					launchTime,
					flightDuration,
					invFlightDuration: 1 / flightDuration,
					hitTime,
					embedDepth,
					entryAlongConst,
					dissolveStart,
					dissolveDuration,
					invDissolveDuration: 1 / dissolveDuration,
					seedVal: rng(),
					slashSpinDir: rng() > .5 ? 1 : -1,
					crackRot,
					crackCos: Math.cos(crackRot),
					crackSin: Math.sin(crackRot),
					spinSign: i % 2 === 0 ? 1 : -1,
					crackY: .025 + i % 8 * .002,
					rippleY: .05 + i % 5 * .003
				});
			}
		}
		const SPARKS_PER_HIT = 6;
		const IMPACT_SPARK_COUNT = 240;
		const impactSparks = [];
		for (let i = 0; i < 40; i++) {
			const sw = swords[i];
			for (let k = 0; k < SPARKS_PER_HIT; k++) {
				const a = k / SPARKS_PER_HIT * Math.PI * 2 + rng() * .85;
				const horiz = lerp(.45, .92, rng());
				const upY = lerp(.45, 1.05, rng());
				const invLen = 1 / Math.hypot(Math.cos(a) * horiz, upY, Math.sin(a) * horiz);
				const dx = Math.cos(a) * horiz * invLen;
				const dy = upY * invLen;
				const dz = Math.sin(a) * horiz * invLen;
				const life = lerp(.38, .62, rng());
				const seed = rng();
				impactSparks.push({
					swordIdx: i,
					dx,
					dy,
					dz,
					speed: lerp(6.8, 12.8, rng()),
					life,
					invLife: 1 / life,
					hitTime: sw.hitTime,
					endTime: sw.hitTime + life,
					length: lerp(1.05, 1.95, rng()),
					width: lerp(.15, .24, rng()),
					colorMix: seed > .35 ? .88 : .2
				});
			}
		}
		const EMBERS_PER_SWORD = 10;
		const DISSOLVE_EMBER_COUNT = 400;
		const dissolveEmbers = [];
		for (let i = 0; i < 40; i++) {
			const sw = swords[i];
			const startAlong = Math.max(.08, sw.entryAlongConst - .04);
			const alongSpan = Math.max(.2, 1.05 - startAlong);
			for (let k = 0; k < EMBERS_PER_SWORD; k++) {
				const alongPos = lerp(.2, .98, (k + rng() * .65) / EMBERS_PER_SWORD);
				const lateralAngle = rng() * Math.PI * 2;
				const lateralRadius = lerp(.05, .24, rng()) * (alongPos > .7 && alongPos < .84 ? 1.85 : 1);
				const cLat = Math.cos(lateralAngle) * lateralRadius;
				const sLat = Math.sin(lateralAngle) * lateralRadius;
				const driftAngle = rng() * Math.PI * 2;
				const outSpeed = lerp(.45, 1.25, rng());
				const life = lerp(1.5, 2.35, rng());
				const birthFrac = clamp((alongPos - startAlong) / alongSpan, 0, .96);
				const birthTime = sw.dissolveStart + sw.dissolveDuration * birthFrac;
				const maxEndTime = Math.min(birthTime + life, 6.94);
				const effLife = Math.max(.32, maxEndTime - birthTime);
				const seed = rng();
				dissolveEmbers.push({
					swordIdx: i,
					alongPos,
					latOffX: sw.sx * cLat + sw.ux * sLat,
					latOffY: sw.sy * cLat + sw.uy * sLat,
					latOffZ: sw.sz * cLat + sw.uz * sLat,
					riseSpeed: lerp(1.25, 2.55, rng()),
					driftVX: Math.cos(driftAngle) * outSpeed,
					driftVZ: Math.sin(driftAngle) * outSpeed,
					swirlFreq: lerp(1.4, 3, rng()),
					swirlAmp: lerp(.16, .44, rng()),
					birthTime,
					maxEndTime,
					invEffLife: 1 / effLife,
					scale: lerp(.55, 1.38, Math.pow(rng(), .85)),
					rotSpeedX: (rng() - .5) * 4.2,
					rotSpeedY: (rng() - .5) * 4.8,
					rotSpeedZ: (rng() - .5) * 3.8,
					seed,
					seed628: seed * 6.2831853,
					seed114: seed * 11.4,
					seed47: seed * 4.7,
					seed25: seed * 25
				});
			}
		}
		const DUST_PER_SWORD = 7;
		const DISSOLVE_DUST_COUNT = 280;
		const dissolveDust = [];
		for (let i = 0; i < 40; i++) {
			const sw = swords[i];
			const startAlong = Math.max(.08, sw.entryAlongConst - .04);
			const alongSpan = Math.max(.2, 1.05 - startAlong);
			for (let k = 0; k < DUST_PER_SWORD; k++) {
				const alongPos = lerp(.18, .98, (k + rng() * .72) / DUST_PER_SWORD);
				const radialSpread = lerp(.08, .65, rng());
				const angle = rng() * Math.PI * 2;
				const cA = Math.cos(angle), sA = Math.sin(angle);
				const outSpeed = lerp(.38, 1.15, rng());
				const life = lerp(1.7, 2.6, rng());
				const birthFrac = clamp((alongPos - startAlong) / alongSpan, 0, .96);
				const birthTime = sw.dissolveStart - .04 + sw.dissolveDuration * birthFrac;
				const maxEndTime = Math.min(birthTime + life, 6.95);
				const effLife = Math.max(.35, maxEndTime - birthTime);
				const seed = rng();
				dissolveDust.push({
					swordIdx: i,
					alongPos,
					latOffX: (sw.sx * cA + sw.ux * sA) * radialSpread,
					latOffY: (sw.sy * cA + sw.uy * sA) * radialSpread,
					latOffZ: (sw.sz * cA + sw.uz * sA) * radialSpread,
					driftVX: cA * outSpeed,
					driftVZ: sA * outSpeed,
					riseSpeed: lerp(1.15, 2.35, rng()),
					birthTime,
					maxEndTime,
					invEffLife: 1 / effLife,
					size: lerp(.2, .46, rng()),
					twinkleFreq: lerp(4.8, 10.5, rng()),
					goldMix: .35 + seed * .65,
					seed628: seed * 6.2831853,
					seed19: seed * 19
				});
			}
		}
		const AMBIENT_STAR_COUNT = 120;
		const ambientStars = [];
		for (let i = 0; i < AMBIENT_STAR_COUNT; i++) {
			const az = rng() * Math.PI * 2;
			const elev = lerp(.08, Math.PI * .46, rng());
			const r = lerp(4, 16.8, Math.pow(rng(), .75));
			const seed = rng();
			const phase = rng() * Math.PI * 2;
			ambientStars.push({
				az,
				cosE: Math.cos(elev),
				sinE: Math.sin(elev),
				r,
				orbitSpeed: lerp(.06, .18, rng()) * (rng() > .5 ? 1 : -1),
				bobAmp: lerp(.2, .55, rng()),
				bobFreq: lerp(1, 2.4, rng()),
				size: lerp(.2, .46, rng()),
				phase,
				phase2: phase * 2,
				baseMix: seed > .48 ? .75 : .15
			});
		}
		const layers = {};
		const instanceDisposables = [];
		const instancedMeshes = [];
		const trackGeo = (g) => {
			instanceDisposables.push(g);
			return g;
		};
		const trackMat = (m) => {
			instanceDisposables.push(m);
			return m;
		};
		const sharedBounds = new three.Sphere(new three.Vector3(0, 6.5, 0), 26);
		const setupInstancedMesh = (geo, mat, maxCount, name, renderOrder) => {
			const m = new three.InstancedMesh(geo, mat, maxCount);
			m.name = name;
			m.frustumCulled = true;
			m.boundingSphere = sharedBounds;
			m.renderOrder = renderOrder;
			m.count = 0;
			m.visible = false;
			rootGroup.add(m);
			layers[name] = m;
			instancedMeshes.push(m);
			return m;
		};
		function makeBillboardLayer(name, maxCount, renderOrder, mat, stateAttrName) {
			const geo = trackGeo(wrapSharedGeometry(shared.baseGeos.unitQuad, true));
			const posSizeArr = new Float32Array(maxCount * 4);
			const posSizeAttr = new three.InstancedBufferAttribute(posSizeArr, 4);
			posSizeAttr.setUsage(three.DynamicDrawUsage);
			geo.setAttribute("aPosSize", posSizeAttr);
			const stateArr = new Float32Array(maxCount * 4);
			const stateAttr = new three.InstancedBufferAttribute(stateArr, 4);
			stateAttr.setUsage(three.DynamicDrawUsage);
			geo.setAttribute(stateAttrName, stateAttr);
			geo.instanceCount = 0;
			const mesh = new three.Mesh(geo, mat);
			mesh.name = name;
			mesh.frustumCulled = true;
			mesh.renderOrder = renderOrder;
			mesh.visible = false;
			rootGroup.add(mesh);
			layers[name] = mesh;
			return {
				mesh,
				geo,
				posSizeArr,
				posSizeAttr,
				stateArr,
				stateAttr
			};
		}
		const swordGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.sword));
		const swordStateArr = /* @__PURE__ */ new Float32Array(160);
		const swordStateAttr = new three.InstancedBufferAttribute(swordStateArr, 4);
		swordStateAttr.setUsage(three.DynamicDrawUsage);
		swordGeo.setAttribute("aSwordState", swordStateAttr);
		const swordMat = trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute float aPart;
      attribute vec4 aSwordState;
      varying vec2 vUv;
      varying float vPart;
      varying vec4 vState;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vPart = aPart;
        vState = aSwordState;
        vLocalPos = position;
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        mat3 nMat = mat3(modelMatrix) * mat3(instanceMatrix);
        vec3 nW = nMat * normal;
        vWorldNormal = nW / max(length(nW), 1e-5);
        vec3 vd = cameraPosition - worldPos.xyz;
        vViewDir = vd / max(length(vd), 1e-5);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
			fragmentShader: `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSparkColor;
      uniform vec3 uDissolveDeep;
      uniform float uIntensity;
      uniform sampler2D uNoiseTex;

      varying vec2 vUv;
      varying float vPart;
      varying vec4 vState;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;

      ${GLSL_SAFE_MATH}

      void main() {
        if (vWorldPos.y < 0.0) discard;

        float reveal = vState.x;
        float dissolveHeadCut = vState.y;
        float chargeFlash = vState.z;
        float seed = vState.w;
        if (reveal <= 0.002 || dissolveHeadCut >= 1.11) discard;

        float along = vUv.y;
        float spineFactor = vUv.x;

        // Branch-gated L1-cached noise lookup: ZERO noise work when sword is fully emerged & intact!
        float n = 0.5;
        if (reveal < 0.999 || dissolveHeadCut > 0.002) {
          n = texture2D(uNoiseTex, vec2(along * 0.96 + seed * 1.37, (vLocalPos.x + vLocalPos.y) * 0.72 - uTime * 0.11)).r;
        }

        float emergeEdgeDist = reveal - along;
        if (reveal < 0.999) {
          if (emergeEdgeDist < (n - 0.5) * 0.05) discard;
        }
        float emergeRim = reveal < 0.995
          ? smoothstep(0.10, 0.0, abs(emergeEdgeDist)) * (1.0 - smoothstep(0.95, 1.0, reveal))
          : 0.0;

        float dissolveRim = 0.0;
        float goldenWash = 0.0;
        if (dissolveHeadCut > 0.002) {
          float noisyCut = dissolveHeadCut + (n - 0.5) * 0.16;
          if (along < noisyCut) discard;
          float dDist = along - noisyCut;
          dissolveRim = smoothstep(0.16, 0.0, dDist);
          goldenWash = smoothstep(0.42, 0.0, dDist);
        }

        vec3 N = safeNorm(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 V = safeNorm(vViewDir);
        float ndl1 = dot(N, vec3(0.4508, 0.7513, 0.4883)) * 0.5 + 0.5;
        float ndl2 = dot(N, vec3(-0.6897, 0.2231, -0.6897)) * 0.5 + 0.5;
        float fres = 1.0 - clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = fres * fres;

        float facetBand = smoothstep(0.26, 0.34, ndl1) * 0.58 + smoothstep(0.64, 0.72, ndl1) * 0.42;
        float rimLight = smoothstep(0.48, 0.92, fresnel);

        float flowWave = 0.5 + 0.5 * sin(along * 15.0 + uTime * 6.5 + seed * 6.28318);
        float tipHot = smoothstep(0.26, 0.0, along);

        vec3 col;
        if (vPart < 0.5) {
          vec3 darkBevel = uDeepColor * 0.34;
          vec3 midBevel = mix(uDeepColor * 0.82, uPrimaryColor * 0.92, facetBand);
          vec3 edgeShade = mix(darkBevel, midBevel, smoothstep(0.08, 0.48, spineFactor));
          float fullerCore = smoothstep(0.76, 0.98, spineFactor);
          col = mix(edgeShade, mix(uPrimaryColor * 1.24, uCoreColor * 1.16, 0.45), fullerCore * (0.62 + 0.18 * flowWave));
          col += uPrimaryColor * (0.24 + 0.20 * ndl2) * rimLight;
          col = mix(col, mix(uPrimaryColor * 1.28, uCoreColor * 1.20, 0.42), tipHot * 0.42);
          float runeZone = smoothstep(0.56, 0.67, along) * smoothstep(0.74, 0.68, along);
          float runeDash = smoothstep(0.55, 0.85, sin(along * 52.0 + seed * 12.0));
          col += uAccentColor * runeZone * runeDash * 0.48;
        } else if (vPart < 1.5) {
          vec3 goldShadow = uAccentColor * 0.24 + uDeepColor * 0.08;
          vec3 goldMid = uAccentColor * 0.90;
          vec3 goldSpec = mix(uAccentColor, uCoreColor, 0.32) * 1.22;
          col = mix(goldShadow, goldMid, facetBand);
          col = mix(col, goldSpec, smoothstep(0.66, 0.94, ndl1) * 0.68 + rimLight * 0.36);
        } else {
          col = mix(uPrimaryColor * 1.08, mix(uPrimaryColor * 1.32, uCoreColor * 1.24, 0.45), 0.50 + 0.45 * rimLight);
        }

        float groundSeam = smoothstep(0.18, 0.0, vWorldPos.y) * smoothstep(0.95, 0.99, reveal);
        col += uAccentColor * groundSeam * 0.55;

        if (!gl_FrontFacing) {
          col = mix(uDissolveDeep * 1.25, uSparkColor * 1.38, 0.58);
        }

        col += mix(uPrimaryColor, uAccentColor, 0.36) * chargeFlash * 0.52;
        col += mix(uPrimaryColor, uCoreColor, 0.38) * emergeRim * 1.15;

        if (goldenWash > 0.001) {
          vec3 deepDissolve = uDissolveDeep * 1.12;
          vec3 brightDissolve = uSparkColor * 1.34;
          vec3 moltenRim = mix(deepDissolve * 1.28, brightDissolve + uCoreColor * 0.18, smoothstep(0.25, 0.85, dissolveRim));
          col = mix(col, mix(deepDissolve, uSparkColor * 1.14, facetBand), goldenWash * 0.72);
          col = mix(col, moltenRim, dissolveRim * 0.96);
        }

        col *= uIntensity;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
			side: three.DoubleSide,
			depthWrite: true,
			depthTest: true,
			transparent: false
		}));
		const swordMesh = setupInstancedMesh(swordGeo, swordMat, 40, "swordBlades3D", 0);
		const auraGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.aura));
		const auraStateArr = /* @__PURE__ */ new Float32Array(160);
		const auraStateAttr = new three.InstancedBufferAttribute(auraStateArr, 4);
		auraStateAttr.setUsage(three.DynamicDrawUsage);
		auraGeo.setAttribute("aAuraState", auraStateAttr);
		const auraMesh = setupInstancedMesh(auraGeo, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aAuraState;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vViewFactor;
      varying float vWorldY;

      void main() {
        vUv = uv;
        vState = aAuraState;

        mat4 m = modelMatrix * instanceMatrix;
        vec3 tipW = m[3].xyz;
        vec3 axisZ = m[2].xyz;
        float lenZ = length(axisZ);
        vec3 dirZ = axisZ / max(lenZ, 1e-4);
        float widthScale = length(m[0].xyz);

        vec3 spinePos = tipW + axisZ * position.z;
        vec3 toCam = cameraPosition - spinePos;
        toCam /= max(length(toCam), 1e-5);
        vec3 right = cross(dirZ, toCam);
        float sinAngle = length(right);
        vViewFactor = smoothstep(0.14, 0.38, sinAngle);
        right = sinAngle > 1e-4 ? (right / sinAngle) : vec3(1.0, 0.0, 0.0);

        vec3 worldPos = spinePos + right * (position.x * widthScale);
        vWorldY = worldPos.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
			fragmentShader: `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSparkColor;
      uniform vec3 uDissolveDeep;
      uniform float uIntensity;
      uniform sampler2D uNoiseTex;

      varying vec2 vUv;
      varying vec4 vState;
      varying float vViewFactor;
      varying float vWorldY;

      ${GLSL_SAFE_MATH}

      void main() {
        if (vWorldY < 0.0) discard;

        float reveal = vState.x;
        float dissolveHeadCut = vState.y;
        float weight = vState.z;
        float seed = vState.w;
        if (reveal <= 0.002 || dissolveHeadCut >= 1.11 || weight <= 0.002 || vViewFactor <= 0.002) discard;

        float along = vUv.y;
        float xDist = abs(vUv.x - 0.5) * 2.0;

        float quadMargin = smoothstep(-0.17, -0.02, along) * smoothstep(1.07, 0.96, along) * smoothstep(1.0, 0.80, xDist);
        if (quadMargin <= 0.002) discard;

        float revealMask = smoothstep(reveal + 0.03, reveal - 0.05, along);

        float dissolveMask = 1.0;
        if (dissolveHeadCut > 0.002) {
          float n = texture2D(uNoiseTex, vec2(along * 0.82 + seed * 1.14, vUv.x * 0.50 - uTime * 0.17)).r;
          float cut = dissolveHeadCut + (n - 0.5) * 0.13;
          dissolveMask = smoothstep(cut - 0.02, cut + 0.06, along);
        }

        float tipTaper = smoothstep(-0.12, 0.24, along);
        float tailTaper = smoothstep(1.04, 0.84, along);
        float bladeWidth = mix(0.018, 0.44, tipTaper) * tailTaper;
        float guardFlare = exp(-sq((along - 0.74) / 0.048)) * 0.72 * smoothstep(0.65, 0.85, reveal);
        float targetHalfW = max(bladeWidth, guardFlare);

        float softAura = exp(-sq(xDist / max(targetHalfW * 0.92, 0.025)));
        float razorEdge = exp(-sq(xDist / max(targetHalfW * 0.34, 0.015)));
        float tipPoint = exp(-sq((along - 0.01) / 0.085)) * exp(-sq(xDist / 0.18));

        float shimmer = 0.84 + 0.16 * sin(along * 22.0 + uTime * 8.5 + seed * 6.28318);
        float alpha = (softAura * 0.34 + razorEdge * 0.22 + tipPoint * 0.46)
          * revealMask * dissolveMask * quadMargin * vViewFactor * shimmer * weight;

        float goldMode = smoothstep(0.01, 0.22, dissolveHeadCut);
        float dEdge = dissolveHeadCut > 0.004
          ? exp(-sq((along - dissolveHeadCut) / 0.075)) * exp(-sq(xDist / 0.46)) * 0.38 * quadMargin * vViewFactor * weight
          : 0.0;
        alpha += dEdge;

        if (alpha < 0.004) discard;

        vec3 baseCol = mix(uDeepColor, uPrimaryColor, smoothstep(0.15, 0.70, softAura));
        baseCol = mix(baseCol, uAccentColor * 1.15, guardFlare * 0.65);
        baseCol = mix(baseCol, mix(uPrimaryColor * 1.26, uCoreColor * 1.14, 0.40), clamp(razorEdge * 0.40 + tipPoint * 0.60, 0.0, 1.0));
        vec3 goldAura = mix(uDissolveDeep * 1.18, uSparkColor * 1.32, smoothstep(0.2, 0.8, softAura + dEdge));
        vec3 col = mix(baseCol, goldAura, goldMode) * uIntensity * 0.78;

        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), 40, "swordSpriteAura", 5);
		const portalGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.unitQuad));
		const portalStateArr = /* @__PURE__ */ new Float32Array(160);
		const portalStateAttr = new three.InstancedBufferAttribute(portalStateArr, 4);
		portalStateAttr.setUsage(three.DynamicDrawUsage);
		portalGeo.setAttribute("aPortalState", portalStateAttr);
		const portalMesh = setupInstancedMesh(portalGeo, trackMat(new three.ShaderMaterial({
			uniforms: {
				...sharedUniforms(),
				uPortalAtlas
			},
			vertexShader: `
      attribute vec4 aPortalState;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        vUv = uv;
        vState = aPortalState;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSparkColor;
      uniform vec3 uDissolveDeep;
      uniform float uIntensity;
      uniform sampler2D uPortalAtlas;
      varying vec2 vUv;
      varying vec4 vState;

      void main() {
        float openA = vState.x;
        float spin = vState.y;
        float pulse = vState.z;
        float seed = vState.w;
        if (openA <= 0.004) discard;

        vec2 p = vUv - 0.5;
        float r2 = dot(p, p);
        if (r2 > 0.25) discard;
        float r = sqrt(r2) * 2.0;

        // Counter-rotating golden outer filigree & electric cyan inner sacred geometry (2 mipmapped taps!)
        float aG = spin * 0.55 + seed * 6.2831853;
        float cG = cos(aG), sG = sin(aG);
        vec2 uvGold = vec2(p.x * cG - p.y * sG, p.x * sG + p.y * cG) + 0.5;

        float aC = -spin * 0.95 + seed * 3.1415926;
        float cC = cos(aC), sC = sin(aC);
        vec2 uvCyan = vec2(p.x * cC - p.y * sC, p.x * sC + p.y * cC) + 0.5;

        vec3 texGold = texture2D(uPortalAtlas, uvGold).rgb;
        float rawCyan = texture2D(uPortalAtlas, uvCyan).g;

        float satMask = smoothstep(0.08, 0.42, texGold.b);
        float satJewel = smoothstep(0.62, 0.92, texGold.b);
        float centerRift = exp(-r * r * 20.0);

        float goldLift = smoothstep(0.03, 0.72, texGold.r);
        float goldMask = clamp(goldLift * 1.28, 0.0, 1.38);
        float cyanMask = clamp(smoothstep(0.03, 0.78, rawCyan) * (1.0 - satMask * 0.88) * 1.16 + centerRift * 0.58, 0.0, 1.32);

        float darkDisc = smoothstep(0.954, 0.880, r) * (0.48 + 0.22 * exp(-r * r * 3.2));
        float lineEnergy = clamp(goldMask + cyanMask, 0.0, 1.0);
        float edgeCut = smoothstep(0.995, 0.962, r);
        float alpha = clamp((lineEnergy * 0.98 + darkDisc * 0.72) * edgeCut * openA, 0.0, 0.98);
        if (alpha < 0.006) discard;

        vec3 voidBg = uDeepColor * 0.24;
        vec3 col = mix(voidBg, uPrimaryColor * 1.24, clamp(cyanMask * 0.94, 0.0, 1.0));
        col = mix(col, uAccentColor * 1.22, clamp(goldMask * 0.94, 0.0, 1.0));
        col += uPrimaryColor * (centerRift * 0.42 + rawCyan * centerRift * 0.32);
        col += uCoreColor * (satJewel * 0.26 + exp(-r * r * 68.0) * 0.14);
        col *= uIntensity * (0.96 + pulse * 0.34);

        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.NormalBlending,
			side: three.DoubleSide
		})), 40, "summonPortals", 3);
		const depthRingGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.unitQuad));
		const depthRingStateArr = /* @__PURE__ */ new Float32Array(160);
		const depthRingStateAttr = new three.InstancedBufferAttribute(depthRingStateArr, 4);
		depthRingStateAttr.setUsage(three.DynamicDrawUsage);
		depthRingGeo.setAttribute("aDepthState", depthRingStateAttr);
		const depthRingMesh = setupInstancedMesh(depthRingGeo, trackMat(new three.ShaderMaterial({
			uniforms: {
				...sharedUniforms(),
				uRadialAtlas
			},
			vertexShader: `
      attribute vec4 aDepthState;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        vUv = uv;
        vState = aDepthState;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform float uIntensity;
      uniform sampler2D uRadialAtlas;
      varying vec2 vUv;
      varying vec4 vState;

      void main() {
        float openA = vState.x;
        float spin = vState.y;
        float pulse = vState.z;
        if (openA <= 0.004) discard;

        vec2 p = vUv - 0.5;
        float r2 = dot(p, p);
        if (r2 > 0.25 || r2 < 0.032) discard;

        float c1 = cos(spin), s1 = sin(spin);
        vec2 uv1 = vec2(p.x * c1 - p.y * s1, p.x * s1 + p.y * c1) + 0.5;
        float c2 = cos(-spin * 1.5), s2 = sin(-spin * 1.5);
        vec2 uv2 = vec2(p.x * c2 - p.y * s2, p.x * s2 + p.y * c2) + 0.5;

        float outerPat = texture2D(uRadialAtlas, uv1).r;
        float innerPat = texture2D(uRadialAtlas, uv2).g;
        float pat = clamp(outerPat * 1.12 + innerPat * 0.88, 0.0, 1.0);
        float alpha = pat * smoothstep(0.25, 0.22, r2) * openA * 0.90;
        if (alpha < 0.005) discard;

        vec3 col = mix(uPrimaryColor * 1.22, uAccentColor * 1.30, clamp(outerPat * 1.1, 0.0, 1.0));
        col += mix(uPrimaryColor, uCoreColor, 0.35) * (outerPat * 0.22 + pulse * 0.30);
        col *= uIntensity * 0.92;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), 40, "portalDepthRings", 4);
		const glintMat = trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aPosSize;
      attribute vec4 aGlintState;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        vUv = uv;
        vState = aGlintState;
        vec4 centerW = modelMatrix * vec4(aPosSize.xyz, 1.0);
        float groupScale = length(modelMatrix[0].xyz);
        float s = aPosSize.w * groupScale;
        float c = cos(aGlintState.y);
        float sn = sin(aGlintState.y);
        vec2 rotP = vec2(position.x * c - position.y * sn, position.x * sn + position.y * c) * s;
        vec4 mvPos = viewMatrix * centerW;
        mvPos.xy += rotP;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        float a = vState.x;
        if (a <= 0.004) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float hSpike = exp(-abs(p.y) * 16.0) * exp(-abs(p.x) * 2.4);
        float vSpike = exp(-abs(p.x) * 16.0) * exp(-abs(p.y) * 2.4);
        float diag = exp(-abs(p.x + p.y) * 14.0) * exp(-abs(p.x - p.y) * 4.8) * 0.30
                   + exp(-abs(p.x - p.y) * 14.0) * exp(-abs(p.x + p.y) * 4.8) * 0.30;
        float core = exp(-r2 * 18.0);
        float shape = (hSpike + vSpike + diag + core * 1.05) * smoothstep(1.0, 0.52, r2);
        float alpha = clamp(shape * a, 0.0, 1.0);
        if (alpha < 0.004) discard;
        vec3 col = mix(uPrimaryColor, uAccentColor, vState.z);
        col = mix(col * 1.20, mix(col * 1.35, uCoreColor * 1.40, 0.42), clamp(core + (hSpike + vSpike) * 0.42, 0.0, 1.0));
        col *= uIntensity;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		}));
		const glintLayer = makeBillboardLayer("tipGlintStars", 40, 9, glintMat, "aGlintState");
		const sightGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.axialQuad));
		const sightStateArr = /* @__PURE__ */ new Float32Array(160);
		const sightStateAttr = new three.InstancedBufferAttribute(sightStateArr, 4);
		sightStateAttr.setUsage(three.DynamicDrawUsage);
		sightGeo.setAttribute("aSightState", sightStateAttr);
		const sightMesh = setupInstancedMesh(sightGeo, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aSightState;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        vUv = uv;
        vState = aSightState;
        mat4 m = modelMatrix * instanceMatrix;
        vec3 tipW = m[3].xyz;
        vec3 axisZ = m[2].xyz;
        float lenZ = length(axisZ);
        vec3 dirZ = axisZ / max(lenZ, 1e-4);
        float widthScale = length(m[0].xyz);
        vec3 spinePos = tipW + axisZ * position.z;
        vec3 toCam = cameraPosition - spinePos;
        toCam /= max(length(toCam), 1e-5);
        vec3 right = cross(dirZ, toCam);
        float rl = length(right);
        right = rl > 1e-4 ? (right / rl) : vec3(1.0, 0.0, 0.0);
        vec3 worldPos = spinePos + right * (position.x * widthScale);
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
			fragmentShader: `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        float a = vState.x;
        float lockBoost = vState.y;
        float seed = vState.w;
        if (a <= 0.003) discard;

        float xDist = abs(vUv.x - 0.5) * 2.0;
        float lineCore = exp(-xDist * xDist * 13.0);
        float endFade = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        float pulse = 0.62 + 0.38 * sin(vUv.y * 26.0 + uTime * 12.0 + seed * 6.28318);
        float alpha = lineCore * endFade * pulse * a;
        if (alpha < 0.003) discard;

        vec3 col = mix(uPrimaryColor * 1.15, uAccentColor * 1.35, lockBoost);
        col = mix(col, uCoreColor * 1.35, lineCore * (0.38 + lockBoost * 0.42));
        col *= uIntensity * (0.78 + lockBoost * 0.65);
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), 40, "aimSightlines", 3);
		const crackGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.horizQuad));
		const crackStateArr = /* @__PURE__ */ new Float32Array(160);
		const crackStateAttr = new three.InstancedBufferAttribute(crackStateArr, 4);
		crackStateAttr.setUsage(three.DynamicDrawUsage);
		crackGeo.setAttribute("aCrackState", crackStateAttr);
		const crackMesh = setupInstancedMesh(crackGeo, trackMat(new three.ShaderMaterial({
			uniforms: {
				...sharedUniforms(),
				uRadialAtlas
			},
			vertexShader: `
      attribute vec4 aCrackState;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        vUv = uv;
        vState = aCrackState;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uSparkColor;
      uniform vec3 uDissolveDeep;
      uniform float uIntensity;
      uniform sampler2D uRadialAtlas;
      varying vec2 vUv;
      varying vec4 vState;

      void main() {
        float a = vState.x;
        if (a <= 0.004) discard;

        vec2 p = (vUv - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;

        float hot = vState.y;
        float goldShift = vState.z;
        float bakedCrack = texture2D(uRadialAtlas, vUv).b;
        float entryPit = exp(-r2 * 14.0);
        float scorch = exp(-r2 * 4.5) * 0.44;

        float cracks = clamp(bakedCrack * 1.12 + entryPit * 0.90, 0.0, 1.0);
        float alpha = clamp((cracks * 0.92 + scorch * 0.50) * smoothstep(1.0, 0.62, r2) * a, 0.0, 0.94);
        if (alpha < 0.006) discard;

        vec3 scorchCol = vec3(0.04, 0.05, 0.10);
        vec3 hitVein = mix(uPrimaryColor * 1.18, uAccentColor * 1.26, 0.42 + hot * 0.30);
        vec3 goldVein = mix(uDissolveDeep * 1.26, uSparkColor * 1.38, 0.58);
        vec3 veinCol = mix(hitVein, goldVein, goldShift);
        vec3 col = mix(scorchCol, veinCol, clamp(cracks * 1.15, 0.0, 1.0));
        col += uCoreColor * (entryPit * (0.45 + hot * 0.55));
        col *= uIntensity * 0.92;

        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.NormalBlending,
			side: three.FrontSide
		})), 40, "groundImpactCracks", 1);
		const rippleGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.horizQuad));
		const rippleStateArr = /* @__PURE__ */ new Float32Array(160);
		const rippleStateAttr = new three.InstancedBufferAttribute(rippleStateArr, 4);
		rippleStateAttr.setUsage(three.DynamicDrawUsage);
		rippleGeo.setAttribute("aRippleState", rippleStateAttr);
		const rippleMesh = setupInstancedMesh(rippleGeo, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aRippleState;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        vUv = uv;
        vState = aRippleState;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform float uIntensity;
      uniform sampler2D uNoiseTex;
      varying vec2 vUv;
      varying vec4 vState;

      ${GLSL_SAFE_MATH}

      void main() {
        float a = vState.x;
        if (a <= 0.004) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 > 1.0 || r2 < 0.30) discard;
        float r = sqrt(r2);

        float age = vState.y;
        float seed = vState.z;
        vec2 nSample = texture2D(uNoiseTex, vUv * 1.45 + vec2(seed * 1.7, -age * 0.32)).rg;
        float waveR = 0.88 + (nSample.r - 0.5) * 0.045;
        float razorCrest = exp(-sq((r - waveR) / (0.026 + age * 0.016)));
        float innerEcho = exp(-sq((r - (waveR - 0.14)) / 0.018)) * 0.52 * (0.45 + 0.55 * nSample.g);
        float arcAccent = 0.55 + 0.45 * sin((p.x * 2.2 - p.y * 1.8) + seed * 9.0 - age * 4.0);
        float alpha = (razorCrest * arcAccent + innerEcho) * smoothstep(0.99, 0.92, r) * a;
        if (alpha < 0.006) discard;

        vec3 col = mix(uPrimaryColor * 1.45, uAccentColor * 1.44, clamp(innerEcho * 1.05 + age * 0.30, 0.0, 1.0));
        col = mix(col, mix(uPrimaryColor * 1.45, uCoreColor * 1.42, 0.42), clamp(razorCrest * 0.46, 0.0, 1.0));
        col *= uIntensity * 0.96;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.FrontSide
		})), 40, "groundShockRipples", 2);
		const streakGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.axialQuad));
		const streakStateArr = /* @__PURE__ */ new Float32Array(160);
		const streakStateAttr = new three.InstancedBufferAttribute(streakStateArr, 4);
		streakStateAttr.setUsage(three.DynamicDrawUsage);
		streakGeo.setAttribute("aStreakState", streakStateAttr);
		const streakMesh = setupInstancedMesh(streakGeo, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aStreakState;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vWorldY;
      void main() {
        vUv = uv;
        vState = aStreakState;
        mat4 m = modelMatrix * instanceMatrix;
        vec3 tipW = m[3].xyz;
        vec3 axisZ = m[2].xyz;
        float lenZ = length(axisZ);
        vec3 dirZ = axisZ / max(lenZ, 1e-4);
        float widthScale = length(m[0].xyz);
        vec3 spinePos = tipW + axisZ * position.z;
        vec3 toCam = cameraPosition - spinePos;
        toCam /= max(length(toCam), 1e-5);
        vec3 right = cross(dirZ, toCam);
        float rl = length(right);
        right = rl > 1e-4 ? (right / rl) : vec3(1.0, 0.0, 0.0);
        vec3 worldPos = spinePos + right * (position.x * widthScale);
        vWorldY = worldPos.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
			fragmentShader: `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDeepColor;
      uniform float uIntensity;
      uniform sampler2D uNoiseTex;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vWorldY;

      ${GLSL_SAFE_MATH}

      void main() {
        if (vWorldY < 0.0) discard;
        float a = vState.x;
        float seed = vState.w;
        if (a <= 0.004) discard;

        float along = clamp(vUv.y, 0.0, 1.0);
        float xDist = abs(vUv.x - 0.5) * 2.0;

        float widthProf = mix(0.82, 0.24, along) * smoothstep(0.0, 0.035, along);
        float xn = xDist / max(widthProf, 0.05);

        float n = texture2D(uNoiseTex, vec2(along * 0.72 - uTime * 2.2, vUv.x * 1.2 + seed * 1.7)).b;
        float sideLines = exp(-sq((abs(xn) - 0.54) / 0.14)) * 0.58;
        float coreBeam = exp(-xn * xn * 5.6);
        float outerWake = exp(-xn * xn * 2.4) * (0.55 + 0.45 * n);
        float invA = 1.0 - along;
        float lenEnv = smoothstep(0.0, 0.03, along) * invA * (1.0 - 0.16 * along);

        float alpha = (coreBeam * 1.15 + sideLines + outerWake * 0.54) * lenEnv * smoothstep(1.0, 0.85, xDist) * a;
        if (alpha < 0.004) discard;

        vec3 col = mix(uDeepColor * 0.85, uPrimaryColor * 1.32, clamp(outerWake + sideLines, 0.0, 1.0));
        col = mix(col, mix(uPrimaryColor * 1.48, uCoreColor * 1.38, 0.42), clamp(coreBeam * 0.82, 0.0, 1.0));
        col += uAccentColor * smoothstep(0.45, 0.0, along) * coreBeam * 0.30;
        col *= uIntensity * 0.96;

        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), 40, "flightStreakRibbons", 6);
		const coneGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.cone));
		const coneStateArr = /* @__PURE__ */ new Float32Array(160);
		const coneStateAttr = new three.InstancedBufferAttribute(coneStateArr, 4);
		coneStateAttr.setUsage(three.DynamicDrawUsage);
		coneGeo.setAttribute("aConeState", coneStateAttr);
		const coneMesh = setupInstancedMesh(coneGeo, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute float aRingId;
      attribute vec4 aConeState;
      varying vec2 vUv;
      varying float vRingId;
      varying vec4 vState;
      varying float vWorldY;
      void main() {
        vUv = uv;
        vRingId = aRingId;
        vState = aConeState;
        vec3 pos = position;
        float age = aConeState.y;
        if (aRingId < 1.5) {
          float ringScale = aRingId > 0.5 ? mix(0.62, 1.18, age) : mix(0.52, 1.28, age);
          pos.xy *= ringScale;
          pos.z -= aRingId * age * 0.42;
        } else {
          pos.xy *= mix(0.56, 1.12, age);
          pos.z *= mix(0.85, 1.30, age);
        }
        vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
        vWorldY = wp.y;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSparkColor;
      uniform vec3 uDissolveDeep;
      uniform float uIntensity;
      varying vec2 vUv;
      varying float vRingId;
      varying vec4 vState;
      varying float vWorldY;

      ${GLSL_SAFE_MATH}

      void main() {
        if (vWorldY < 0.0) discard;
        float a = vState.x;
        float age = vState.y;
        float seed = vState.z;
        if (a <= 0.004) discard;

        float u = vUv.x;
        float v = vUv.y;

        if (vRingId > 1.5) {
          float xDist = abs(u - 0.5) * 2.0;
          float coreLine = exp(-xDist * xDist * 7.5);
          float lenEnv = smoothstep(0.0, 0.14, v) * smoothstep(1.0, 0.25, v);
          float alpha = coreLine * lenEnv * 0.88 * a;
          if (alpha < 0.008) discard;
          vec3 col = mix(uPrimaryColor * 1.45, uCoreColor * 1.65, coreLine * 0.65);
          col = mix(col, uAccentColor * 1.45, smoothstep(0.35, 0.90, v) * 0.45);
          col *= uIntensity * 0.96;
          gl_FragColor = vec4(col * alpha, alpha);
          #include <colorspace_fragment>
          return;
        }

        float spin = age * (vRingId > 0.5 ? -0.95 : 1.15) + seed * 6.28318;
        float sweepWave = 0.5 + 0.5 * sin((u * 6.28318 + spin) * 2.0);
        float crescent = smoothstep(0.04 + age * 0.30, 0.34 + age * 0.26, sweepWave);
        float thickness = mix(0.55, 1.0, sweepWave);

        float innerRazor = exp(-sq((v - 0.16) / (0.075 * thickness + 0.025)));
        float outerBlade = exp(-sq((v - 0.36) / (0.20 * thickness + 0.04))) * 0.58;
        float cleanMask = smoothstep(0.0, 0.06, v) * smoothstep(1.0, 0.68, v);

        float ringWeight = vRingId > 0.5 ? 0.84 : 1.0;
        float alpha = (innerRazor * 1.15 + outerBlade) * mix(0.24, 1.0, crescent) * cleanMask * ringWeight * a;
        if (alpha < 0.008) discard;

        vec3 primaryRingCol = mix(uDeepColor * 0.65 + uPrimaryColor * 1.25, uPrimaryColor * 1.55, clamp(outerBlade + innerRazor * 0.5, 0.0, 1.0));
        vec3 echoRingCol = mix(uAccentColor * 1.38, uSparkColor * 1.58, clamp(innerRazor, 0.0, 1.0));
        vec3 col = vRingId > 0.5 ? echoRingCol : primaryRingCol;
        col = mix(col, uCoreColor * 1.65, clamp(innerRazor * 0.60, 0.0, 1.0));
        col *= uIntensity * 1.02;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), 40, "supersonicCones", 7);
		const hitFlashMat = trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aPosSize;
      attribute vec4 aFlashState;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vWorldY;
      void main() {
        vUv = uv;
        vState = aFlashState;
        vec4 cw = modelMatrix * vec4(aPosSize.xyz, 1.0);
        float groupScale = length(modelMatrix[0].xyz);
        float c = cos(aFlashState.y);
        float s = sin(aFlashState.y);
        vec2 rp = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * (aPosSize.w * groupScale);
        vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 wp = cw.xyz + camRight * rp.x + camUp * rp.y;
        vWorldY = wp.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vWorldY;

      void main() {
        if (vWorldY < 0.0) discard;
        float a = vState.x * smoothstep(0.0, 0.14, vWorldY);
        if (a <= 0.004) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float r = sqrt(r2);
        float ang = r > 1e-4 ? atan(p.y, p.x) : 0.0;

        float c4 = cos(ang * 4.0);
        float c42 = c4 * c4;
        float c46 = c42 * c42 * c42;
        float c7 = cos(ang * 7.0 + 0.9);
        float c72 = c7 * c7;
        float c74 = c72 * c72;
        float rays = c46 * 0.85 + (c74 * c74) * 0.52;

        float age = vState.z;
        float rayShape = rays * exp(-r * (2.6 + age * 2.2));
        float hotCore = exp(-r2 * (11.0 + age * 8.0));
        float outerHalo = exp(-r2 * 3.8) * 0.34;

        float alpha = (hotCore * 1.05 + rayShape * 0.85 + outerHalo) * smoothstep(1.0, 0.65, r) * a;
        if (alpha < 0.004) discard;

        vec3 col = mix(uPrimaryColor * 1.24, uAccentColor * 1.32, smoothstep(0.18, 0.68, r));
        col = mix(col, mix(uPrimaryColor * 1.42, uCoreColor * 1.45, 0.48), clamp(hotCore * 0.84 + rayShape * 0.28, 0.0, 1.0));
        col *= uIntensity * 0.92;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		}));
		const hitFlashLayer = makeBillboardLayer("impactCoreFlashes", 40, 10, hitFlashMat, "aFlashState");
		const slashRingGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.slashRing));
		const slashRingStateArr = /* @__PURE__ */ new Float32Array(160);
		const slashRingStateAttr = new three.InstancedBufferAttribute(slashRingStateArr, 4);
		slashRingStateAttr.setUsage(three.DynamicDrawUsage);
		slashRingGeo.setAttribute("aRingState", slashRingStateAttr);
		const slashRingMesh = setupInstancedMesh(slashRingGeo, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aRingState;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vWorldY;
      void main() {
        vUv = uv;
        vState = aRingState;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorldY = wp.y;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDeepColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vWorldY;

      ${GLSL_SAFE_MATH}

      void main() {
        if (vWorldY < 0.0) discard;
        float a = vState.x;
        if (a <= 0.004) discard;
        float age = vState.y;
        float spin = vState.z;
        float seed = vState.w;

        float u = fract(vUv.x + spin);
        float end1 = max(0.22, 0.64 - age * 0.36);
        float arc1 = smoothstep(0.06, 0.14, u) * smoothstep(end1, end1 - 0.14, u);
        float u2 = fract(u + 0.54 + seed * 0.08);
        float end2 = max(0.16, 0.38 - age * 0.24);
        float arc2 = smoothstep(0.04, 0.10, u2) * smoothstep(end2, end2 - 0.10, u2) * 0.72;
        float arcMask = max(arc1, arc2);

        float v = vUv.y;
        float sharpEdge = exp(-sq((v - 0.80) / 0.095));
        float colorTrail = smoothstep(0.15, 0.78, v) * smoothstep(1.0, 0.84, v) * 0.52;

        float alpha = arcMask * (sharpEdge * 0.95 + colorTrail) * smoothstep(0.0, 0.18, vWorldY) * a;
        if (alpha < 0.004) discard;

        vec3 tint = mix(uPrimaryColor * 1.25, uAccentColor * 1.32, seed > 0.5 ? 0.68 : 0.18);
        vec3 col = mix(uDeepColor * 0.9, tint, smoothstep(0.15, 0.75, v));
        col = mix(col, uCoreColor * 1.48, sharpEdge * 0.65);
        col *= uIntensity * 0.95;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), 40, "impactSlashRings", 8);
		const needleGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.axialQuad));
		const needleStateArr = /* @__PURE__ */ new Float32Array(960);
		const needleStateAttr = new three.InstancedBufferAttribute(needleStateArr, 4);
		needleStateAttr.setUsage(three.DynamicDrawUsage);
		needleGeo.setAttribute("aNeedleState", needleStateAttr);
		const needleMesh = setupInstancedMesh(needleGeo, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aNeedleState;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vWorldY;
      void main() {
        vUv = uv;
        vState = aNeedleState;
        mat4 m = modelMatrix * instanceMatrix;
        vec3 headW = m[3].xyz;
        vec3 axisZ = m[2].xyz;
        float lenZ = length(axisZ);
        vec3 dirZ = axisZ / max(lenZ, 1e-4);
        float wScale = length(m[0].xyz);
        vec3 spinePos = headW + axisZ * position.z;
        vec3 toCam = cameraPosition - spinePos;
        toCam /= max(length(toCam), 1e-5);
        vec3 right = cross(dirZ, toCam);
        float rl = length(right);
        right = rl > 1e-4 ? (right / rl) : vec3(1.0, 0.0, 0.0);
        vec3 worldPos = spinePos + right * (position.x * wScale);
        vWorldY = worldPos.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSparkColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec4 vState;
      varying float vWorldY;
      void main() {
        if (vWorldY < 0.0) discard;
        float a = vState.x;
        if (a <= 0.004) discard;
        float along = clamp(vUv.y, 0.0, 1.0);
        float xDist = abs(vUv.x - 0.5) * 2.0;

        float widthProf = smoothstep(0.0, 0.16, along) * smoothstep(1.0, 0.14, along);
        float xn = xDist / max(widthProf, 0.06);
        float needleCore = exp(-xn * xn * 3.8);
        float headBright = smoothstep(0.58, 0.04, along);

        float alpha = needleCore * smoothstep(1.0, 0.84, xDist) * smoothstep(0.0, 0.04, along) * smoothstep(1.0, 0.85, along) * a;
        if (alpha < 0.005) discard;

        vec3 col = mix(uPrimaryColor * 1.25, uSparkColor * 1.45, vState.y);
        col = mix(col, uCoreColor * 1.70, headBright * 0.72);
        col *= uIntensity * 1.05;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), IMPACT_SPARK_COUNT, "impactNeedleSparks", 8);
		const vortexGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.vortex));
		const vortexMat = trackMat(new three.ShaderMaterial({
			uniforms: {
				...sharedUniforms(),
				uAlpha: { value: 0 },
				uPower: { value: 0 },
				uDissolve: { value: 0 },
				uGoldShift: { value: 0 }
			},
			vertexShader: `
      attribute float aStrand;
      varying vec2 vUv;
      varying float vStrand;
      void main() {
        vUv = uv;
        vStrand = aStrand;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
			fragmentShader: `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSparkColor;
      uniform vec3 uDissolveDeep;
      uniform float uIntensity;
      uniform float uAlpha;
      uniform float uPower;
      uniform float uDissolve;
      uniform float uGoldShift;
      uniform sampler2D uNoiseTex;

      varying vec2 vUv;
      varying float vStrand;

      void main() {
        if (uAlpha <= 0.004) discard;
        float xDist = abs(vUv.x - 0.5) * 2.0;
        float v = vUv.y;
        float n = texture2D(uNoiseTex, vec2(v * 0.78 - uTime * (0.22 + uPower * 0.14), vUv.x * 0.34 + vStrand * 0.91)).r;
        float edge = exp(-xDist * xDist * 5.8);
        float ends = smoothstep(0.0, 0.18, v) * smoothstep(1.0, 0.76, v);
        float streak = smoothstep(0.30, 0.84, n);

        float alpha = edge * ends * (0.38 + 0.62 * streak) * uAlpha;
        if (uDissolve > 0.001) {
          alpha *= smoothstep(uDissolve, uDissolve + 0.22, n);
        }
        if (alpha < 0.004) discard;

        vec3 activeCol = mix(uDeepColor * 0.90, uPrimaryColor * 1.12, streak);
        activeCol = mix(activeCol, uAccentColor * 1.22, smoothstep(0.65, 0.95, streak) * 0.48);
        vec3 goldCol = mix(uDissolveDeep * 1.18, uSparkColor * 1.34, streak);
        vec3 col = mix(activeCol, goldCol, uGoldShift);
        col += uCoreColor * exp(-xDist * xDist * 18.0) * (0.18 + uPower * 0.20);
        col *= uIntensity * 0.70;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		}));
		const vortexMesh = new three.Mesh(vortexGeo, vortexMat);
		vortexMesh.name = "centralEnergyVortex";
		vortexMesh.frustumCulled = true;
		vortexMesh.renderOrder = 3;
		vortexMesh.visible = false;
		rootGroup.add(vortexMesh);
		layers.centralEnergyVortex = vortexMesh;
		const domeArcGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.domeArc));
		const domeArcMat = trackMat(new three.ShaderMaterial({
			uniforms: {
				...sharedUniforms(),
				uAlpha: { value: 0 },
				uSweep: { value: 0 }
			},
			vertexShader: `
      attribute float aArcId;
      varying vec2 vUv;
      varying float vArcId;
      void main() {
        vUv = uv;
        vArcId = aArcId;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
			fragmentShader: `
      uniform float uTime;
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDeepColor;
      uniform float uIntensity;
      uniform float uAlpha;
      uniform float uSweep;
      varying vec2 vUv;
      varying float vArcId;

      void main() {
        if (uAlpha <= 0.004) discard;
        float yDist = abs(vUv.y - 0.5) * 2.0;
        float coreLine = exp(-yDist * yDist * 14.0);
        float softBand = exp(-yDist * yDist * 2.8) * 0.40;

        float isOrbital = vArcId < 2.5 ? 1.0 : 0.0;
        float uFlow = fract(vUv.x + uTime * (isOrbital > 0.5 ? 0.044 : 0.024) * (mod(vArcId, 2.0) < 0.5 ? 1.0 : -1.0));
        float dashes = isOrbital > 0.5
          ? smoothstep(0.28, 0.65, sin(uFlow * 25.13272 + vArcId * 2.1))
          : smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float sweepMask = smoothstep(uSweep + 0.08, uSweep - 0.04, vUv.x);

        float alpha = clamp(((coreLine * 0.88 + softBand) * mix(0.12, 1.0, dashes)) * sweepMask * uAlpha, 0.0, 0.82);
        if (alpha < 0.005) discard;

        vec3 col = mix(uDeepColor * 0.85, uPrimaryColor * 1.15, smoothstep(0.15, 0.78, coreLine + softBand));
        col = mix(col, uAccentColor * 1.28, isOrbital > 0.5 ? 0.62 : 0.24);
        col += uCoreColor * coreLine * 0.22;
        col *= uIntensity * 0.84;
        gl_FragColor = vec4(col, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.NormalBlending,
			side: three.DoubleSide
		}));
		const domeArcMesh = new three.Mesh(domeArcGeo, domeArcMat);
		domeArcMesh.name = "domeHaloArcs";
		domeArcMesh.frustumCulled = true;
		domeArcMesh.renderOrder = 2;
		domeArcMesh.visible = false;
		rootGroup.add(domeArcMesh);
		layers.domeHaloArcs = domeArcMesh;
		const shardGeo = trackGeo(wrapSharedGeometry(shared.baseGeos.shard));
		const shardStateArr = new Float32Array(DISSOLVE_EMBER_COUNT * 4);
		const shardStateAttr = new three.InstancedBufferAttribute(shardStateArr, 4);
		shardStateAttr.setUsage(three.DynamicDrawUsage);
		shardGeo.setAttribute("aShardState", shardStateAttr);
		const shardMesh = setupInstancedMesh(shardGeo, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aShardState;
      varying vec4 vState;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vState = aShardState;
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 nW = mat3(modelMatrix) * mat3(instanceMatrix) * normal;
        vNormalW = nW / max(length(nW), 1e-5);
        vec3 vd = cameraPosition - wp.xyz;
        vViewDir = vd / max(length(vd), 1e-5);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uDissolveDeep;
      uniform vec3 uSparkColor;
      uniform float uIntensity;
      varying vec4 vState;
      varying vec3 vNormalW;
      varying vec3 vViewDir;

      ${GLSL_SAFE_MATH}

      void main() {
        float a = vState.x;
        if (a <= 0.005) discard;
        float hotness = vState.y;
        float twinkle = vState.z;
        float seed = vState.w;

        vec3 N = safeNorm(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 V = safeNorm(vViewDir);
        float ndl = clamp(dot(N, vec3(0.4237, 0.8003, 0.4237)) * 0.5 + 0.5, 0.0, 1.0);
        float glint = ndl * ndl;
        float f = 1.0 - clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = f * sqrt(f);

        vec3 shardShadow = uDissolveDeep * 0.56;
        vec3 shardRich = mix(uDissolveDeep * 1.12, uSparkColor * 1.24, 0.35 + 0.65 * seed);
        vec3 shardBright = mix(uSparkColor * 1.40, uCoreColor * 1.30, 0.22);
        vec3 col = mix(shardShadow, shardRich, 0.30 + 0.70 * ndl);
        col = mix(col, shardBright, hotness * 0.55 + glint * 0.45 * twinkle);
        col += uSparkColor * fresnel * 0.48 * twinkle;
        col *= uIntensity * 0.96;

        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.NormalBlending,
			side: three.DoubleSide
		})), DISSOLVE_EMBER_COUNT, "dissolveRimEmbers", 10);
		const dustLayer = makeBillboardLayer("dissolveSparkDust", DISSOLVE_DUST_COUNT, 9, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aPosSize;
      attribute vec4 aDustState;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        vUv = uv;
        vState = aDustState;
        vec4 cw = modelMatrix * vec4(aPosSize.xyz, 1.0);
        float groupScale = length(modelMatrix[0].xyz);
        vec4 mv = viewMatrix * cw;
        mv.xy += position.xy * (aPosSize.w * groupScale);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      uniform vec3 uDissolveDeep;
      uniform vec3 uSparkColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        float a = vState.x;
        if (a <= 0.004) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float orb = exp(-r2 * 5.0);
        float diamond = exp(-(abs(p.x) + abs(p.y)) * 5.6) * 0.72;
        float alpha = (orb * 0.58 + diamond * 0.65) * smoothstep(1.0, 0.38, r2) * a * vState.z;
        if (alpha < 0.004) discard;

        vec3 deepMote = uDissolveDeep * 1.24;
        vec3 col = mix(deepMote, uSparkColor * 1.38, vState.y);
        col += uSparkColor * diamond * 0.45;
        col *= uIntensity * 0.92;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), "aDustState");
		const starLayer = makeBillboardLayer("ambientStarField", AMBIENT_STAR_COUNT, 4, trackMat(new three.ShaderMaterial({
			uniforms: sharedUniforms(),
			vertexShader: `
      attribute vec4 aPosSize;
      attribute vec4 aStarState;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        vUv = uv;
        vState = aStarState;
        vec4 cw = modelMatrix * vec4(aPosSize.xyz, 1.0);
        float groupScale = length(modelMatrix[0].xyz);
        vec4 mv = viewMatrix * cw;
        mv.xy += position.xy * (aPosSize.w * groupScale);
        gl_Position = projectionMatrix * mv;
      }
    `,
			fragmentShader: `
      uniform vec3 uCoreColor;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSparkColor;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec4 vState;
      void main() {
        float a = vState.x;
        if (a <= 0.004) discard;
        vec2 p = (vUv - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;
        float crossS = exp(-abs(p.y) * 12.0) * exp(-abs(p.x) * 2.8)
                     + exp(-abs(p.x) * 12.0) * exp(-abs(p.y) * 2.8);
        float glow = exp(-r2 * 6.8) * 0.50;
        float alpha = (crossS * 0.70 + glow) * smoothstep(1.0, 0.42, r2) * a * vState.z;
        if (alpha < 0.004) discard;
        vec3 col = mix(uPrimaryColor * 1.12, uSparkColor * 1.32, vState.y);
        col = mix(col, uCoreColor * 1.42, clamp(crossS * 0.55 + glow * 0.42, 0.0, 1.0));
        col *= uIntensity * 0.85;
        gl_FragColor = vec4(col * alpha, alpha);
        #include <colorspace_fragment>
      }
    `,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			blending: three.AdditiveBlending,
			side: three.DoubleSide
		})), "aStarState");
		const swordMatArr = swordMesh.instanceMatrix.array;
		const auraMatArr = auraMesh.instanceMatrix.array;
		const portalMatArr = portalMesh.instanceMatrix.array;
		const depthRingMatArr = depthRingMesh.instanceMatrix.array;
		const sightMatArr = sightMesh.instanceMatrix.array;
		const crackMatArr = crackMesh.instanceMatrix.array;
		const rippleMatArr = rippleMesh.instanceMatrix.array;
		const streakMatArr = streakMesh.instanceMatrix.array;
		const coneMatArr = coneMesh.instanceMatrix.array;
		const slashRingMatArr = slashRingMesh.instanceMatrix.array;
		const needleMatArr = needleMesh.instanceMatrix.array;
		const shardMatArr = shardMesh.instanceMatrix.array;
		const impTipX = new Float32Array(40);
		const impTipY = new Float32Array(40);
		const impTipZ = new Float32Array(40);
		const swordEffLen = new Float32Array(40);
		const _quatScratch = new three.Quaternion();
		const _vecScratch = new three.Vector3();
		const _zAxis = new three.Vector3(0, 0, 1);
		let elapsed = 0;
		let lastEvalT = -1;
		let optionsDirty = true;
		let phase = "starting";
		let finished = false;
		let disposed = false;
		let timelineVersion = 0;
		const drawSize = new three.Vector2();
		const ownedPipelines = /* @__PURE__ */ new Set();
		const pipelineOwnerToken = {};
		function applyColorAndStaticSettings() {
			const pal = derivePrecisionSwordRainPalette(settings.color, settings.secondaryColor);
			uCoreColor.value.set(pal.core);
			uPrimaryColor.value.set(pal.primary);
			uAccentColor.value.set(pal.accent);
			uDeepColor.value.set(pal.deep);
			uSparkColor.value.set(pal.spark);
			uDissolveDeep.value.set(pal.dissolveDeep);
			uIntensity.value = settings.intensity;
			rootGroup.scale.setScalar(settings.size);
			optionsDirty = true;
		}
		applyColorAndStaticSettings();
		function commitInstancedMesh(mesh, stateAttr, count) {
			mesh.count = count;
			mesh.visible = count > 0;
			if (count > 0) {
				markPartialDirty(mesh.instanceMatrix, count * 16);
				markPartialDirty(stateAttr, count * 4);
			}
		}
		function commitBillboardLayer(layer, count) {
			layer.geo.instanceCount = count;
			layer.mesh.visible = count > 0;
			if (count > 0) {
				markPartialDirty(layer.posSizeAttr, count * 4);
				markPartialDirty(layer.stateAttr, count * 4);
			}
		}
		function seek(seconds) {
			if (disposed || !Number.isFinite(seconds)) return;
			const t = clamp(seconds, 0, PRECISION_SWORD_RAIN_DURATION);
			if (!optionsDirty && t === lastEvalT) return;
			lastEvalT = t;
			optionsDirty = false;
			elapsed = t;
			uTime.value = t;
			finished = disposed || t >= PRECISION_SWORD_RAIN_DURATION;
			if (finished) phase = "finished";
			else if (t < lifecycle.start) phase = "starting";
			else if (t < 4) phase = "active";
			else phase = "ending";
			if (finished || t >= 6.97) {
				rootGroup.visible = false;
				swordMesh.visible = auraMesh.visible = portalMesh.visible = depthRingMesh.visible = false;
				sightMesh.visible = crackMesh.visible = rippleMesh.visible = streakMesh.visible = false;
				coneMesh.visible = slashRingMesh.visible = needleMesh.visible = shardMesh.visible = false;
				vortexMesh.visible = domeArcMesh.visible = false;
				glintLayer.mesh.visible = hitFlashLayer.mesh.visible = dustLayer.mesh.visible = starLayer.mesh.visible = false;
				return;
			}
			rootGroup.visible = true;
			swordMat.side = t >= 4 ? three.DoubleSide : three.FrontSide;
			const rMult = settings.domeRadius;
			const swScaleBase = settings.swordScale;
			const qMult = settings.quality === "low" ? .45 : settings.quality === "medium" ? .7 : 1;
			const density = settings.density * qMult;
			const trailMult = settings.trailLength;
			const driftMult = settings.dissolveDrift;
			const act3GoldShift = smoothstep(3.98, 4.42, t);
			const streakDur = .28 * trailMult;
			const invStreakDur = 1 / Math.max(.01, streakDur);
			let swordCnt = 0, auraCnt = 0, portalCnt = 0, depthCnt = 0;
			let glintCnt = 0, sightCnt = 0, crackCnt = 0, rippleCnt = 0;
			let streakCnt = 0, coneCnt = 0, flashCnt = 0, slashCnt = 0;
			let landedCount = 0;
			let recentImpactEnergy = 0;
			for (let i = 0; i < 40; i++) {
				const sw = swords[i];
				const swScale = sw.scaleFactor * swScaleBase;
				const effLen = SWORD_LEN * swScale;
				swordEffLen[i] = effLen;
				const hoverR = sw.baseRadius * rMult;
				const pPosX = sw.gx + sw.ox * hoverR;
				const pPosY = sw.oy * hoverR;
				const pPosZ = sw.gz + sw.oz * hoverR;
				const effEmbed = sw.embedDepth * swScale;
				const itX = sw.gx + sw.ax * effEmbed;
				const itY = sw.ay * effEmbed;
				const itZ = sw.gz + sw.az * effEmbed;
				impTipX[i] = itX;
				impTipY[i] = itY;
				impTipZ[i] = itZ;
				const reveal = easeOutCubic((t - sw.emergeStart) * sw.invEmergeDuration);
				let dissolveHeadCut = 0;
				if (t > sw.dissolveStart) {
					const dRaw = clamp((t - sw.dissolveStart) * sw.invDissolveDuration, 0, 1);
					dissolveHeadCut = lerp(Math.max(.08, sw.entryAlongConst - .04), 1.12, dRaw * dRaw * (3 - 2 * dRaw));
				}
				let tipX = 0, tipY = 0, tipZ = 0;
				let stretchZ = 1;
				let chargeFlash = 0;
				let isFlying = false;
				let isLanded = false;
				let sinceHit = 0;
				const fullEmergedDist = effLen + .45;
				const antStart = sw.launchTime - .075;
				if (t < antStart) {
					const hoverBob = reveal >= .99 ? Math.sin(t * 2.4 + sw.phaseOffset) * .08 : 0;
					const d = reveal * fullEmergedDist + hoverBob;
					tipX = pPosX + sw.ax * d;
					tipY = pPosY + sw.ay * d;
					tipZ = pPosZ + sw.az * d;
				} else if (t < sw.launchTime) {
					const antU = clamp((t - antStart) * 13.333333, 0, 1);
					const d = fullEmergedDist - Math.sin(antU * 1.5707963) * .42;
					chargeFlash = antU;
					tipX = pPosX + sw.ax * d;
					tipY = pPosY + sw.ay * d;
					tipZ = pPosZ + sw.az * d;
				} else if (t < sw.hitTime) {
					isFlying = true;
					const flightU = clamp((t - sw.launchTime) * sw.invFlightDuration, 0, 1);
					const moveU = lerp(flightU, flightU * flightU * flightU, .5);
					const startD = fullEmergedDist - .42;
					const sx0 = pPosX + sw.ax * startD;
					const sy0 = pPosY + sw.ay * startD;
					const sz0 = pPosZ + sw.az * startD;
					tipX = sx0 + (itX - sx0) * moveU;
					tipY = sy0 + (itY - sy0) * moveU;
					tipZ = sz0 + (itZ - sz0) * moveU;
					stretchZ = 1 + Math.sin(flightU * 3.14159265) * .46;
					chargeFlash = 1;
				} else {
					isLanded = true;
					landedCount++;
					sinceHit = t - sw.hitTime;
					if (sinceHit < .22) recentImpactEnergy += Math.exp(-sinceHit * 14);
					const recoil = sinceHit < .16 ? Math.sin(sinceHit * 48) * Math.exp(-sinceHit * 26) * .12 : 0;
					tipX = itX + sw.ax * recoil;
					tipY = itY + sw.ay * recoil;
					tipZ = itZ + sw.az * recoil;
					chargeFlash = sinceHit < .55 ? Math.exp(-sinceHit * 11) * .55 : 0;
				}
				if (reveal > .002 && dissolveHeadCut < 1.11) {
					const s4 = swordCnt * 4;
					writeTRS(swordMatArr, swordCnt, tipX, tipY, tipZ, sw.qx, sw.qy, sw.qz, sw.qw, swScale, swScale, swScale * stretchZ);
					swordStateArr[s4] = reveal;
					swordStateArr[s4 + 1] = dissolveHeadCut;
					swordStateArr[s4 + 2] = chargeFlash;
					swordStateArr[s4 + 3] = sw.seedVal;
					swordCnt++;
					let auraWeight = .88 + chargeFlash * .45;
					if (isFlying) auraWeight = 1.38;
					else if (isLanded) auraWeight = lerp(.95, .24, easeOutCubic(clamp(sinceHit * 3.571428, 0, 1))) * (dissolveHeadCut > .01 ? 1 - smoothstep(.85, 1.11, dissolveHeadCut) : 1);
					if (auraWeight > .004) {
						const a4 = auraCnt * 4;
						writeTRS(auraMatArr, auraCnt, tipX, tipY, tipZ, sw.qx, sw.qy, sw.qz, sw.qw, .84 * swScale, 1, effLen * stretchZ);
						auraStateArr[a4] = reveal;
						auraStateArr[a4 + 1] = dissolveHeadCut;
						auraStateArr[a4 + 2] = auraWeight;
						auraStateArr[a4 + 3] = sw.seedVal;
						auraCnt++;
					}
				}
				const portalStart = sw.emergeStart > .14 ? sw.emergeStart - .14 : 0;
				const portalCloseStart = sw.launchTime + .015;
				const portalCloseEnd = sw.launchTime + .19;
				if (t >= portalStart && t <= portalCloseEnd) {
					let portalOpen = 0, portalScale = 0, portalPulse = 0;
					if (t < sw.emergeStart + .16) {
						const u = clamp((t - portalStart) * 4.166667, 0, 1);
						portalOpen = easeOutCubic(u);
						portalScale = lerp(.25, 2.55, easeOutExpo(u)) * sw.scaleFactor;
						portalPulse = (1 - u) * .85;
					} else if (t < portalCloseStart) {
						portalOpen = .9 + .1 * Math.sin(t * 4 + sw.phaseOffset);
						portalScale = (2.48 + chargeFlash * .42) * sw.scaleFactor;
						portalPulse = chargeFlash * .9;
					} else {
						const u = clamp((t - portalCloseStart) * 5.714286, 0, 1);
						portalOpen = 1 - u * u * u;
						portalScale = lerp(2.85, .08, u) * sw.scaleFactor;
						portalPulse = (1 - u) * .95;
					}
					if (portalOpen > .004) {
						const spinVal = t * (.55 + sw.seedVal * .35) * sw.spinSign;
						const p4 = portalCnt * 4;
						writeTRS(portalMatArr, portalCnt, pPosX, pPosY, pPosZ, sw.qx, sw.qy, sw.qz, sw.qw, portalScale, portalScale, 1);
						portalStateArr[p4] = portalOpen;
						portalStateArr[p4 + 1] = spinVal;
						portalStateArr[p4 + 2] = portalPulse;
						portalStateArr[p4 + 3] = sw.seedVal;
						portalCnt++;
						const d4 = depthCnt * 4;
						const off = .55 * sw.scaleFactor;
						const dScale = portalScale * .82;
						writeTRS(depthRingMatArr, depthCnt, pPosX + sw.ax * off, pPosY + sw.ay * off, pPosZ + sw.az * off, sw.qx, sw.qy, sw.qz, sw.qw, dScale, dScale, 1);
						depthRingStateArr[d4] = portalOpen;
						depthRingStateArr[d4 + 1] = -spinVal * 1.45;
						depthRingStateArr[d4 + 2] = portalPulse;
						depthRingStateArr[d4 + 3] = sw.seedVal;
						depthCnt++;
					}
				}
				const lockT = sw.emergeStart + sw.emergeDuration * .72;
				if (t >= lockT && t <= lockT + .36 || t >= sw.launchTime - .16 && t <= sw.launchTime + .06) {
					let glintAlpha = 0, glintSize = 0, glintMix = .2;
					if (t >= lockT && t <= lockT + .36) {
						const s = Math.sin((t - lockT) * 2.777778 * 3.14159265);
						glintAlpha = s * .92;
						glintSize = lerp(.65, 1.65, s) * swScale;
						glintMix = .35;
					}
					if (t >= sw.launchTime - .16 && t <= sw.launchTime + .06) {
						const s = Math.sin(clamp((t - (sw.launchTime - .16)) * 4.545455, 0, 1) * 3.14159265);
						const a2 = s * 1.25;
						if (a2 > glintAlpha) {
							glintAlpha = a2;
							glintSize = lerp(.85, 2.25, s) * swScale;
							glintMix = .78;
						}
					}
					if (glintAlpha > .004) {
						const g4 = glintCnt * 4;
						glintLayer.posSizeArr[g4] = tipX;
						glintLayer.posSizeArr[g4 + 1] = tipY;
						glintLayer.posSizeArr[g4 + 2] = tipZ;
						glintLayer.posSizeArr[g4 + 3] = glintSize;
						glintLayer.stateArr[g4] = glintAlpha;
						glintLayer.stateArr[g4 + 1] = sw.phaseOffset + t * 1.8;
						glintLayer.stateArr[g4 + 2] = glintMix;
						glintLayer.stateArr[g4 + 3] = 0;
						glintCnt++;
					}
				}
				if (reveal > .2 && t < sw.launchTime + .02) {
					const lineGrow = easeOutCubic(clamp((reveal - .2) * 1.388889, 0, 1));
					const distToGround = Math.hypot(tipX - sw.gx, tipY, tipZ - sw.gz);
					const lineLen = Math.max(.2, distToGround * lineGrow);
					const width = (.072 + chargeFlash * .088) * sw.scaleFactor;
					const sl4 = sightCnt * 4;
					writeTRS(sightMatArr, sightCnt, tipX + sw.ax * lineLen, tipY + sw.ay * lineLen, tipZ + sw.az * lineLen, sw.qx, sw.qy, sw.qz, sw.qw, width, 1, lineLen);
					sightStateArr[sl4] = (.26 + chargeFlash * .68) * lineGrow;
					sightStateArr[sl4 + 1] = chargeFlash;
					sightStateArr[sl4 + 2] = lineGrow;
					sightStateArr[sl4 + 3] = sw.seedVal;
					sightCnt++;
				}
				if (isLanded && t < 6.65) {
					const popIn = easeOutExpo(clamp(sinceHit * 12.5, 0, 1));
					const crackAlpha = popIn * (t > sw.dissolveStart + .2 ? 1 - smoothstep(sw.dissolveStart + .2, 6.55, t) : 1) * .88;
					if (crackAlpha > .005) {
						const cSize = lerp(.85, 2.05, popIn) * sw.scaleFactor;
						const c4 = crackCnt * 4;
						writeYRotScale(crackMatArr, crackCnt, sw.gx, sw.crackY, sw.gz, sw.crackCos, sw.crackSin, cSize);
						crackStateArr[c4] = crackAlpha;
						crackStateArr[c4 + 1] = sinceHit < .8 ? Math.exp(-sinceHit * 7.5) : 0;
						crackStateArr[c4 + 2] = act3GoldShift;
						crackStateArr[c4 + 3] = sw.seedVal;
						crackCnt++;
					}
				}
				if (isLanded && sinceHit <= .44) {
					const u = sinceHit * 2.272727;
					const rSize = lerp(.95, 5.2, easeOutCubic(u)) * sw.scaleFactor;
					const rAng = sw.crackRot + u * .35;
					const r4 = rippleCnt * 4;
					writeYRotScale(rippleMatArr, rippleCnt, sw.gx, sw.rippleY, sw.gz, Math.cos(rAng), Math.sin(rAng), rSize);
					rippleStateArr[r4] = Math.pow(1 - u, 1.35) * .86;
					rippleStateArr[r4 + 1] = u;
					rippleStateArr[r4 + 2] = sw.seedVal;
					rippleStateArr[r4 + 3] = 0;
					rippleCnt++;
				}
				let activeBeamLen = 0;
				if (t >= sw.launchTime && t <= sw.hitTime + streakDur) {
					const sAge = t - sw.launchTime;
					const hx = isFlying ? tipX : sw.gx;
					const hy = isFlying ? tipY : 0;
					const hz = isFlying ? tipZ : sw.gz;
					const tailCatch = isLanded ? easeOutCubic(clamp(sinceHit * invStreakDur, 0, 1)) : 0;
					const curLen = isFlying ? Math.max(.8, Math.hypot(pPosX - hx, pPosY - hy, pPosZ - hz)) : Math.max(.25, hoverR * (1 - tailCatch * .85));
					activeBeamLen = curLen;
					const streakAlpha = isLanded ? Math.pow(1 - tailCatch, 1.15) * .98 : 1;
					if (streakAlpha > .005 && curLen > .15) {
						const streakWidth = lerp(.88, .28, tailCatch) * sw.scaleFactor * (.78 + trailMult * .22);
						const st4 = streakCnt * 4;
						writeTRS(streakMatArr, streakCnt, hx, hy, hz, sw.qx, sw.qy, sw.qz, sw.qw, streakWidth, 1, curLen);
						streakStateArr[st4] = streakAlpha;
						streakStateArr[st4 + 1] = tailCatch;
						streakStateArr[st4 + 2] = sAge;
						streakStateArr[st4 + 3] = sw.seedVal;
						streakCnt++;
					}
				}
				const coneStart = sw.launchTime + .012;
				if (t >= coneStart && t <= coneStart + .155 && activeBeamLen > 1.8) {
					const cAge = clamp((t - coneStart) * 6.451613, 0, 1);
					const eAge = easeOutCubic(cAge);
					const desiredOut = lerp(hoverR * .78, hoverR * .34, eAge);
					const travelOut = isLanded ? Math.min(desiredOut, Math.max(2.4, activeBeamLen * .8)) : Math.max(3.2, desiredOut);
					const radScale = lerp(.62, 1.08, eAge) * sw.scaleFactor;
					const co4 = coneCnt * 4;
					writeTRS(coneMatArr, coneCnt, sw.gx + sw.ox * travelOut, sw.oy * travelOut, sw.gz + sw.oz * travelOut, sw.qx, sw.qy, sw.qz, sw.qw, radScale, radScale, sw.scaleFactor);
					coneStateArr[co4] = smoothstep(0, .12, cAge) * Math.pow(1 - cAge, 1.35);
					coneStateArr[co4 + 1] = cAge;
					coneStateArr[co4 + 2] = sw.seedVal;
					coneStateArr[co4 + 3] = 0;
					coneCnt++;
				}
				if (isLanded && sinceHit <= .16) {
					const fAge = sinceHit * 6.25;
					const f4 = flashCnt * 4;
					hitFlashLayer.posSizeArr[f4] = sw.gx;
					hitFlashLayer.posSizeArr[f4 + 1] = .24;
					hitFlashLayer.posSizeArr[f4 + 2] = sw.gz;
					hitFlashLayer.posSizeArr[f4 + 3] = lerp(2.35, 3.3, easeOutCubic(fAge)) * sw.scaleFactor;
					hitFlashLayer.stateArr[f4] = Math.pow(1 - fAge, 1.6) * .94;
					hitFlashLayer.stateArr[f4 + 1] = sw.phaseOffset + fAge * .35;
					hitFlashLayer.stateArr[f4 + 2] = fAge;
					hitFlashLayer.stateArr[f4 + 3] = 0;
					flashCnt++;
				}
				if (isLanded && sinceHit <= .42) {
					const rAge = sinceHit * 2.380952;
					const rRadius = lerp(.7, 3.1, easeOutCubic(rAge)) * sw.scaleFactor;
					const sr4 = slashCnt * 4;
					writeTRS(slashRingMatArr, slashCnt, sw.slashPosX, sw.slashPosY, sw.slashPosZ, sw.sqx, sw.sqy, sw.sqz, sw.sqw, rRadius, rRadius, 1);
					slashRingStateArr[sr4] = Math.pow(1 - rAge, 1.35) * .9;
					slashRingStateArr[sr4 + 1] = rAge;
					slashRingStateArr[sr4 + 2] = sw.seedVal + rAge * .78 * sw.slashSpinDir;
					slashRingStateArr[sr4 + 3] = sw.seedVal;
					slashCnt++;
				}
			}
			commitInstancedMesh(swordMesh, swordStateAttr, swordCnt);
			commitInstancedMesh(auraMesh, auraStateAttr, auraCnt);
			commitInstancedMesh(portalMesh, portalStateAttr, portalCnt);
			commitInstancedMesh(depthRingMesh, depthRingStateAttr, depthCnt);
			commitBillboardLayer(glintLayer, glintCnt);
			commitInstancedMesh(sightMesh, sightStateAttr, sightCnt);
			commitInstancedMesh(crackMesh, crackStateAttr, crackCnt);
			commitInstancedMesh(rippleMesh, rippleStateAttr, rippleCnt);
			commitInstancedMesh(streakMesh, streakStateAttr, streakCnt);
			commitInstancedMesh(coneMesh, coneStateAttr, coneCnt);
			commitBillboardLayer(hitFlashLayer, flashCnt);
			commitInstancedMesh(slashRingMesh, slashRingStateAttr, slashCnt);
			let needleCnt = 0;
			if (t >= 2 && t <= 4.68) {
				const activeSparks = Math.floor(IMPACT_SPARK_COUNT * density);
				for (let k = 0; k < activeSparks; k++) {
					const sp = impactSparks[k];
					if (t < sp.hitTime || t > sp.endTime) continue;
					const sw = swords[sp.swordIdx];
					const age = t - sp.hitTime;
					const u = age * sp.invLife;
					const eDrag = Math.exp(-age * 3.4);
					const dragDist = .25 + sp.speed * (1 - eDrag) * .2941176;
					const px = sw.gx + sp.dx * dragDist;
					const py = Math.max(.08, .14 + sp.dy * dragDist - 3.4 * age * age);
					const pz = sw.gz + sp.dz * dragDist;
					const curSpeed = sp.speed * eDrag;
					let vx = sp.dx * curSpeed;
					let vy = sp.dy * curSpeed - 6.8 * age;
					let vz = sp.dz * curSpeed;
					const vl = Math.hypot(vx, vy, vz);
					if (vl > .01) {
						vx /= vl;
						vy /= vl;
						vz /= vl;
					} else {
						vx = sp.dx;
						vy = sp.dy;
						vz = sp.dz;
					}
					_vecScratch.set(vx, vy, vz);
					_quatScratch.setFromUnitVectors(_zAxis, _vecScratch);
					const len = sp.length * lerp(1.3, .36, u);
					const wid = sp.width * lerp(1.15, .5, u);
					const n4 = needleCnt * 4;
					writeTRS(needleMatArr, needleCnt, px, py, pz, _quatScratch.x, _quatScratch.y, _quatScratch.z, _quatScratch.w, wid, 1, len);
					needleStateArr[n4] = Math.pow(1 - u, 1.12);
					needleStateArr[n4 + 1] = sp.colorMix;
					needleStateArr[n4 + 2] = u;
					needleStateArr[n4 + 3] = 0;
					needleCnt++;
				}
			}
			commitInstancedMesh(needleMesh, needleStateAttr, needleCnt);
			const landedRatio = landedCount * .025;
			let vAlpha = 0, vDissolve = 0;
			if (t >= 2 && t < 4.05) vAlpha = landedRatio * .48 + Math.min(.16, recentImpactEnergy * .1);
			else if (t >= 4.05 && t < 6.4) {
				const u = clamp((t - 4.05) * .425532, 0, 1);
				vAlpha = (1 - u * u * (3 - 2 * u)) * .52;
				vDissolve = smoothstep(.08, .9, u);
			}
			vortexMesh.visible = vAlpha > .005;
			if (vortexMesh.visible) {
				vortexMesh.rotation.y = t * (.85 + landedRatio * 1.05);
				const vScale = lerp(.95, 1.25, landedRatio) * (t > 4.05 ? lerp(1, 1.28, clamp((t - 4.05) * .425532, 0, 1)) : 1);
				vortexMesh.scale.set(vScale, 1 + (t > 4.05 ? (t - 4.05) * .12 : 0), vScale);
				vortexMat.uniforms.uAlpha.value = vAlpha;
				vortexMat.uniforms.uPower.value = landedRatio;
				vortexMat.uniforms.uDissolve.value = vDissolve;
				vortexMat.uniforms.uGoldShift.value = act3GoldShift;
			}
			let domeAlpha = 0;
			if (t < 2) domeAlpha = smoothstep(0, 1.15, t) * .56;
			else if (t < 4.1) domeAlpha = lerp(.56, 0, smoothstep(2.9, 4.05, t));
			domeArcMesh.visible = domeAlpha > .004;
			if (domeArcMesh.visible) {
				domeArcMesh.scale.setScalar(rMult);
				domeArcMesh.rotation.y = t * .045;
				domeArcMat.uniforms.uAlpha.value = domeAlpha;
				domeArcMat.uniforms.uSweep.value = easeOutCubic(clamp(t * .606061, 0, 1));
			}
			let shardCnt = 0;
			if (t >= 4 && t <= 6.95) {
				const activeEmbers = Math.floor(DISSOLVE_EMBER_COUNT * density);
				for (let k = 0; k < activeEmbers; k++) {
					const em = dissolveEmbers[k];
					if (t < em.birthTime || t > em.maxEndTime) continue;
					const sw = swords[em.swordIdx];
					const age = t - em.birthTime;
					const u = age * em.invEffLife;
					const negAlong = -em.alongPos * swordEffLen[em.swordIdx];
					const driftAge = age * (1 + .04 * age) * driftMult;
					const swirl = Math.sin(age * em.swirlFreq + em.seed628) * em.swirlAmp * u;
					const px = impTipX[em.swordIdx] + sw.ax * negAlong + em.latOffX + em.driftVX * driftAge + swirl;
					const py = Math.max(.08, impTipY[em.swordIdx] + sw.ay * negAlong + em.latOffY) + em.riseSpeed * driftAge + .18 * Math.sin(age * 2 + em.seed628) * u;
					const pz = impTipZ[em.swordIdx] + sw.az * negAlong + em.latOffZ + em.driftVZ * driftAge - swirl * .8;
					const sCurve = smoothstep(0, .14, u) * lerp(1, .58, u * u * u);
					writeEulerUniformScale(shardMatArr, shardCnt, px, py, pz, em.seed628 + age * em.rotSpeedX, em.seed114 + age * em.rotSpeedY, em.seed47 + age * em.rotSpeedZ, em.scale * sCurve * swScaleBase);
					const e4 = shardCnt * 4;
					shardStateArr[e4] = smoothstep(0, .12, u) * Math.pow(1 - u, 1.22) * .96;
					shardStateArr[e4 + 1] = 1 - smoothstep(0, .5, u);
					shardStateArr[e4 + 2] = .65 + .35 * Math.sin(age * 10.5 + em.seed25);
					shardStateArr[e4 + 3] = em.seed;
					shardCnt++;
				}
			}
			commitInstancedMesh(shardMesh, shardStateAttr, shardCnt);
			let dustCnt = 0;
			if (t >= 3.94 && t <= 6.96) {
				const activeDust = Math.floor(DISSOLVE_DUST_COUNT * density);
				for (let k = 0; k < activeDust; k++) {
					const dm = dissolveDust[k];
					if (t < dm.birthTime || t > dm.maxEndTime) continue;
					const sw = swords[dm.swordIdx];
					const age = t - dm.birthTime;
					const u = age * dm.invEffLife;
					const negAlong = -dm.alongPos * swordEffLen[dm.swordIdx];
					const dAge = age * driftMult;
					const px = impTipX[dm.swordIdx] + sw.ax * negAlong + dm.latOffX + dm.driftVX * dAge + Math.sin(age * 1.9 + dm.seed628) * .32 * u;
					const py = Math.max(.08, impTipY[dm.swordIdx] + sw.ay * negAlong + dm.latOffY) + dm.riseSpeed * dAge;
					const pz = impTipZ[dm.swordIdx] + sw.az * negAlong + dm.latOffZ + dm.driftVZ * dAge + Math.cos(age * 1.7 + dm.seed628) * .32 * u;
					const d4 = dustCnt * 4;
					dustLayer.posSizeArr[d4] = px;
					dustLayer.posSizeArr[d4 + 1] = py;
					dustLayer.posSizeArr[d4 + 2] = pz;
					dustLayer.posSizeArr[d4 + 3] = dm.size * lerp(.8, 1.35, Math.sin(u * 3.14159265)) * swScaleBase;
					dustLayer.stateArr[d4] = smoothstep(0, .15, u) * Math.pow(1 - u, 1.28) * .92;
					dustLayer.stateArr[d4 + 1] = dm.goldMix;
					dustLayer.stateArr[d4 + 2] = .58 + .42 * Math.sin(age * dm.twinkleFreq + dm.seed19);
					dustLayer.stateArr[d4 + 3] = 0;
					dustCnt++;
				}
			}
			commitBillboardLayer(dustLayer, dustCnt);
			let starCnt = 0;
			const starGlobalEnv = smoothstep(0, .85, t) * (1 - smoothstep(5.2, 6.92, t));
			if (starGlobalEnv > .004 && settings.quality !== "low") {
				const activeStars = Math.floor(AMBIENT_STAR_COUNT * density);
				const rScale = rMult * (t > 2 && t < 4 ? lerp(1, .84, (t - 2) * .5) : t >= 4 ? lerp(.84, 1.06, (t - 4) * .333333) : 1);
				const liftY = t > 4 ? (t - 4) * .55 : 0;
				const starAlpha = starGlobalEnv * .72;
				const goldAdd = act3GoldShift * .85;
				for (let k = 0; k < activeStars; k++) {
					const st = ambientStars[k];
					const az = st.az + t * st.orbitSpeed;
					const r = st.r * rScale;
					const hr = st.cosE * r;
					const st4 = starCnt * 4;
					starLayer.posSizeArr[st4] = Math.cos(az) * hr;
					starLayer.posSizeArr[st4 + 1] = .5 + st.sinE * r + Math.sin(t * st.bobFreq + st.phase) * st.bobAmp + liftY;
					starLayer.posSizeArr[st4 + 2] = Math.sin(az) * hr;
					starLayer.posSizeArr[st4 + 3] = st.size;
					starLayer.stateArr[st4] = starAlpha;
					starLayer.stateArr[st4 + 1] = clamp(st.baseMix + goldAdd, 0, 1);
					starLayer.stateArr[st4 + 2] = .45 + .55 * Math.sin(t * 4.2 + st.phase2);
					starLayer.stateArr[st4 + 3] = 0;
					starCnt++;
				}
			}
			commitBillboardLayer(starLayer, starCnt);
		}
		function update(deltaSeconds) {
			if (disposed || !(deltaSeconds > 0) || !Number.isFinite(deltaSeconds)) return;
			timelineVersion++;
			const next = elapsed + deltaSeconds * settings.speed;
			seek(next >= PRECISION_SWORD_RAIN_DURATION ? PRECISION_SWORD_RAIN_DURATION : next);
		}
		function reset() {
			if (disposed) return;
			timelineVersion++;
			optionsDirty = true;
			seek(0);
		}
		function setOptions(partial = {}) {
			if (disposed) return;
			timelineVersion++;
			const merged = normalizePrecisionSwordRainOptions({
				...settings,
				...partial
			});
			Object.assign(settings, merged);
			applyColorAndStaticSettings();
			seek(elapsed);
		}
		function render(renderer, scene, camera, renderOptions = {}) {
			if (disposed || !renderer || !scene || !camera) return false;
			if (!(rootGroup.visible && !finished && elapsed > .001 && elapsed < 6.97) || settings.glowIntensity <= .001) {
				renderer.render(scene, camera);
				return false;
			}
			const prevRT = typeof renderer.getRenderTarget === "function" ? renderer.getRenderTarget() : null;
			const prevFace = typeof renderer.getActiveCubeFace === "function" ? renderer.getActiveCubeFace() : 0;
			const prevMip = typeof renderer.getActiveMipmapLevel === "function" ? renderer.getActiveMipmapLevel() : 0;
			let width, height;
			if (prevRT) {
				width = prevRT.width;
				height = prevRT.height;
			} else if (typeof renderer.getDrawingBufferSize === "function") {
				renderer.getDrawingBufferSize(drawSize);
				width = drawSize.x;
				height = drawSize.y;
			} else {
				renderer.render(scene, camera);
				return false;
			}
			const cap = settings.quality === "low" ? 360 : settings.quality === "medium" ? 480 : 640;
			const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, cap);
			ownedPipelines.add(entry);
			entry.pipeline.render(scene, camera, rootGroup, settings.glowIntensity, width, height, cap, prevRT, prevFace, prevMip, renderOptions);
			return true;
		}
		async function prewarm(renderer, cameraArg, sceneArg) {
			if (disposed || !renderer || !cameraArg) return false;
			const swapped = Boolean(cameraArg.isScene && sceneArg && sceneArg.isCamera);
			const camera = swapped ? sceneArg : cameraArg;
			const scene = swapped ? cameraArg : sceneArg;
			const startVersion = timelineVersion;
			const prevT = elapsed;
			const prevVisible = rootGroup.visible;
			let tempScene = null;
			let prevParent = null;
			try {
				const targetScene = scene || (() => {
					tempScene = new three.Scene();
					prevParent = rootGroup.parent;
					tempScene.add(rootGroup);
					return tempScene;
				})();
				const compilePass = async () => {
					if (typeof renderer.compileAsync === "function") await renderer.compileAsync(targetScene, camera);
					else if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
				};
				optionsDirty = true;
				seek(2.85);
				await compilePass();
				optionsDirty = true;
				seek(5.15);
				await compilePass();
				if (settings.glowIntensity > .001 && typeof renderer.getDrawingBufferSize === "function") {
					const cap = settings.quality === "low" ? 360 : settings.quality === "medium" ? 480 : 640;
					const entry = acquireGlowPipeline(renderer, pipelineOwnerToken, cap);
					ownedPipelines.add(entry);
					await entry.pipeline.prewarmShaders();
				}
				return true;
			} finally {
				if (tempScene && prevParent) prevParent.add(rootGroup);
				else if (tempScene) tempScene.remove(rootGroup);
				if (!disposed) {
					optionsDirty = true;
					if (timelineVersion === startVersion) {
						seek(prevT);
						rootGroup.visible = prevVisible;
					} else seek(elapsed);
				}
			}
		}
		function dispose() {
			if (disposed) return;
			disposed = true;
			elapsed = PRECISION_SWORD_RAIN_DURATION;
			finished = true;
			phase = "finished";
			rootGroup.visible = false;
			for (const entry of ownedPipelines) releaseGlowPipeline(entry, pipelineOwnerToken);
			ownedPipelines.clear();
			for (const m of instancedMeshes) if (m && typeof m.dispose === "function") m.dispose();
			for (const item of instanceDisposables) {
				if (!item || typeof item.dispose !== "function") continue;
				if (item.isBufferGeometry && item.userData && item.userData._sharedKeys) {
					for (const k of item.userData._sharedKeys) item.deleteAttribute(k);
					item.setIndex(null);
				}
				item.dispose();
			}
			if (rootGroup.parent) rootGroup.parent.remove(rootGroup);
			releaseSharedResources();
		}
		seek(0);
		return {
			group: rootGroup,
			layers,
			lifecycle,
			settings,
			duration: PRECISION_SWORD_RAIN_DURATION,
			get elapsed() {
				return elapsed;
			},
			get phase() {
				return phase;
			},
			get finished() {
				return finished;
			},
			seek,
			update,
			reset,
			setOptions,
			prewarm,
			render,
			dispose
		};
	}

//#endregion
exports.PRECISION_SWORD_RAIN = PRECISION_SWORD_RAIN;
exports.PRECISION_SWORD_RAIN_DEFAULTS = PRECISION_SWORD_RAIN_DEFAULTS;
exports.PRECISION_SWORD_RAIN_DURATION = PRECISION_SWORD_RAIN_DURATION;
exports.SWORD_COUNT = SWORD_COUNT;
exports.clearPrecisionSwordRainCache = clearPrecisionSwordRainCache;
exports.createPrecisionSwordRainEffect = createPrecisionSwordRainEffect;
exports.derivePrecisionSwordRainPalette = derivePrecisionSwordRainPalette;
exports.normalizePrecisionSwordRainOptions = normalizePrecisionSwordRainOptions;
exports.prewarmPrecisionSwordRainCache = prewarmPrecisionSwordRainCache;
return exports;
}
