// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/fireworksBloom.js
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
//#region src/effects/fireworks-bloom-runtime.js
	const FIREWORKS_BLOOM_DEFAULTS = Object.freeze({
		colorA: "#00e5ff",
		colorB: "#ff0055",
		colorC: "#ffcc00",
		colorD: "#0066ff",
		hueShift: 0,
		saturation: 1.25,
		fireworkCount: 36,
		scale: 1,
		burstSize: 1,
		glowIntensity: 1,
		particleDensity: 1,
		gravityDroop: 1,
		launchSpread: 1,
		speed: 1,
		groundY: 0,
		quality: "high",
		seed: 20261208,
		onComplete: null
	});
	const FIREWORKS_BLOOM_TIMING = Object.freeze({
		openingEnd: .55,
		firstWaveEnd: 1.75,
		climaxEnd: 3.1,
		finaleEnd: 4.35,
		duration: 5
	});
	const FIREWORKS_BLOOM_LAYERS = Object.freeze([
		{
			id: "ground-launch-flash",
			name: "地面發射口火光環",
			phase: "0.00–3.58s",
			role: "Flat ground-aligned radial mortar ignition ring grounding each launch tube on the floor"
		},
		{
			id: "mortar-muzzle-jet",
			name: "砲口噴射氣流錐",
			phase: "0.00–3.50s",
			role: "Welded slender upward tapered volumetric muzzle thrust cone firing out of each ground launcher"
		},
		{
			id: "mortar-launch-sparks",
			name: "發射口濺射火星",
			phase: "0.00–3.88s",
			role: "Velocity-stretched low-altitude ballistic fountain sparks spraying from mortar launch points"
		},
		{
			id: "rocket-comet-heads",
			name: "升空煙火彈彗星核",
			phase: "0.00–3.72s",
			role: "Incandescent teardrop comet head tracking each shell upward along its curved trajectory"
		},
		{
			id: "rocket-ascent-trails",
			name: "升空流光拖尾帶",
			phase: "0.00–4.18s",
			role: "Curved 3D camera-facing tapered luminous ribbons tracing every rising rocket path"
		},
		{
			id: "rocket-trail-smoke",
			name: "升空煙霧流縷",
			phase: "0.02–4.58s",
			role: "Continuous curved FBM-feathered smoke ribbons trailing softly behind every rising rocket"
		},
		{
			id: "burst-ignition-flash",
			name: "爆心瞬發白熱核",
			phase: "0.48–4.85s",
			role: "Zero-delay incandescent detonation core flash with sustained luminous radiant heart"
		},
		{
			id: "burst-anamorphic-flare",
			name: "爆心星芒十字光刺",
			phase: "0.48–4.15s",
			role: "Sharp anisotropic 6-point diamond lens-star spike snapping rapidly at detonation instant"
		},
		{
			id: "burst-shock-ring",
			name: "綻放衝擊光暈環",
			phase: "0.48–3.98s",
			role: "Brief organic broken translucent atmospheric vapor puff expanding swiftly from epicenter"
		},
		{
			id: "chrysanthemum-rays",
			name: "菊花綻放主光針帶",
			phase: "0.48–4.98s",
			role: "Curved 3D ballistic needle ribbons forming the iconic razor-crisp anime bursts"
		},
		{
			id: "willow-droop-filaments",
			name: "垂柳金絲長尾簾",
			phase: "0.58–5.00s",
			role: "Long slow-fading weeping golden/silver cascades drooping gracefully under gravity"
		},
		{
			id: "pistil-inner-crown",
			name: "雙重花蕊內環珠串",
			phase: "0.49–4.96s",
			role: "Compact contrasting-hue inner pistil shell burst nested inside outer chrysanthemum crowns"
		},
		{
			id: "trail-glitter-stardust",
			name: "光跡閃爍星塵微粒",
			phase: "0.50–5.00s",
			role: "Ultra-fine high-density twinkling glitter powder clinging tightly along hero ray wakes"
		},
		{
			id: "crackle-tip-subbursts",
			name: "末梢噼啪二次星爆",
			phase: "1.00–5.00s",
			role: "Delayed secondary micro-pop spark clusters snapping outward near outer ray tips"
		},
		{
			id: "stylized-crescent-embers",
			name: "風格化星月殘火片",
			phase: "0.62–5.00s",
			role: "Delicate anime pinpoint star glints & rare tiny warm amber crescents drifting through sky"
		},
		{
			id: "burst-illuminated-clouds",
			name: "焰光照亮夜空煙雲",
			phase: "0.52–5.00s",
			role: "Soft painterly volumetric night clouds rim-lit from behind by each overhead firework core"
		},
		{
			id: "sky-ambient-halo",
			name: "夜空染彩漫射光暈",
			phase: "0.48–4.98s",
			role: "Soft localized colored atmospheric sky radiance & warm core glow framing each burst"
		},
		{
			id: "ground-sky-bounce",
			name: "地面焰光漫反射影",
			phase: "0.48–4.98s",
			role: "Soft colored overhead firework light reflection pulsing across the 3D ground plane"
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
	function resolveQualityDensity(quality) {
		if (quality === "low") return .4;
		if (quality === "medium") return .65;
		if (quality === "auto") {
			const isMobile = typeof navigator !== "undefined" && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || "");
			const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
			if (isMobile || cores <= 2) return .45;
			if (cores <= 4) return .7;
			return 1;
		}
		return 1;
	}
	const SHELL_SCHEDULE = Object.freeze([
		{
			id: 0,
			launchTime: 0,
			flightDur: .48,
			burstDur: 1.55,
			launchPos: [
				-13.5,
				0,
				-3.8
			],
			burstPos: [
				-20,
				19.5,
				-4.5
			],
			curveOffset: [
				-1.8,
				.5,
				.6
			],
			radius: 7.4,
			palette: 4,
			pistilPalette: 0,
			archetype: "chrysanthemum",
			rays: 130,
			willow: 0,
			pistil: 48,
			glitter: 260,
			crackle: 72,
			embers: 16,
			clouds: 6
		},
		{
			id: 1,
			launchTime: .03,
			flightDur: .5,
			burstDur: 1.62,
			launchPos: [
				-6.4,
				0,
				-1.8
			],
			burstPos: [
				-9.8,
				16.2,
				-2.2
			],
			curveOffset: [
				1.5,
				.4,
				-.5
			],
			radius: 8.6,
			palette: 0,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 168,
			willow: 28,
			pistil: 64,
			glitter: 420,
			crackle: 96,
			embers: 18,
			clouds: 6
		},
		{
			id: 2,
			launchTime: .06,
			flightDur: .52,
			burstDur: 1.65,
			launchPos: [
				.4,
				0,
				-4.8
			],
			burstPos: [
				1.2,
				23.8,
				-5.8
			],
			curveOffset: [
				-1.6,
				.6,
				.5
			],
			radius: 8.2,
			palette: 2,
			pistilPalette: 1,
			archetype: "willow",
			rays: 132,
			willow: 112,
			pistil: 52,
			glitter: 300,
			crackle: 96,
			embers: 18,
			clouds: 6
		},
		{
			id: 3,
			launchTime: .1,
			flightDur: .48,
			burstDur: 1.58,
			launchPos: [
				6.8,
				0,
				-2
			],
			burstPos: [
				11.6,
				19.2,
				-2.6
			],
			curveOffset: [
				-1.4,
				.4,
				.6
			],
			radius: 7.8,
			palette: 3,
			pistilPalette: 0,
			archetype: "cobalt-needle",
			rays: 148,
			willow: 0,
			pistil: 52,
			glitter: 280,
			crackle: 76,
			embers: 16,
			clouds: 6
		},
		{
			id: 4,
			launchTime: .14,
			flightDur: .52,
			burstDur: 1.72,
			launchPos: [
				13.2,
				0,
				-1.4
			],
			burstPos: [
				21.2,
				15.8,
				-2
			],
			curveOffset: [
				1.7,
				.4,
				-.5
			],
			radius: 7.8,
			palette: 2,
			pistilPalette: 2,
			archetype: "willow",
			rays: 124,
			willow: 108,
			pistil: 48,
			glitter: 280,
			crackle: 92,
			embers: 18,
			clouds: 6
		},
		{
			id: 5,
			launchTime: .22,
			flightDur: .54,
			burstDur: 1.62,
			launchPos: [
				-2.8,
				0,
				1.4
			],
			burstPos: [
				-3.4,
				13.8,
				1.8
			],
			curveOffset: [
				1.2,
				.4,
				-.4
			],
			radius: 8.8,
			palette: 1,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 176,
			willow: 24,
			pistil: 72,
			glitter: 420,
			crackle: 96,
			embers: 18,
			clouds: 6
		},
		{
			id: 6,
			launchTime: .3,
			flightDur: .56,
			burstDur: 1.58,
			launchPos: [
				-10.8,
				0,
				-6.2
			],
			burstPos: [
				-15.8,
				25,
				-7.2
			],
			curveOffset: [
				1.3,
				.5,
				.5
			],
			radius: 6.4,
			palette: 5,
			pistilPalette: 0,
			archetype: "pastel-crown",
			rays: 108,
			willow: 0,
			pistil: 40,
			glitter: 240,
			crackle: 64,
			embers: 14,
			clouds: 5
		},
		{
			id: 7,
			launchTime: .38,
			flightDur: .54,
			burstDur: 1.62,
			launchPos: [
				9.8,
				0,
				1.2
			],
			burstPos: [
				15.4,
				13.6,
				1.4
			],
			curveOffset: [
				-1.4,
				.4,
				.4
			],
			radius: 8,
			palette: 1,
			pistilPalette: 0,
			archetype: "chrysanthemum",
			rays: 152,
			willow: 26,
			pistil: 58,
			glitter: 340,
			crackle: 84,
			embers: 16,
			clouds: 6
		},
		{
			id: 8,
			launchTime: .68,
			flightDur: .56,
			burstDur: 1.68,
			launchPos: [
				-15.2,
				0,
				-1.6
			],
			burstPos: [
				-23,
				14.5,
				-2
			],
			curveOffset: [
				-1.6,
				.4,
				.5
			],
			radius: 7.6,
			palette: 2,
			pistilPalette: 1,
			archetype: "willow",
			rays: 118,
			willow: 104,
			pistil: 44,
			glitter: 260,
			crackle: 88,
			embers: 16,
			clouds: 5
		},
		{
			id: 9,
			launchTime: .76,
			flightDur: .58,
			burstDur: 1.64,
			launchPos: [
				-5,
				0,
				-6.5
			],
			burstPos: [
				-6.8,
				25.4,
				-7.8
			],
			curveOffset: [
				1.5,
				.5,
				-.5
			],
			radius: 7.4,
			palette: 3,
			pistilPalette: 0,
			archetype: "cobalt-needle",
			rays: 136,
			willow: 0,
			pistil: 48,
			glitter: 260,
			crackle: 72,
			embers: 16,
			clouds: 5
		},
		{
			id: 10,
			launchTime: .84,
			flightDur: .56,
			burstDur: 1.68,
			launchPos: [
				4.2,
				0,
				-6
			],
			burstPos: [
				7.4,
				24.8,
				-7
			],
			curveOffset: [
				-1.5,
				.5,
				.4
			],
			radius: 7.6,
			palette: 4,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 136,
			willow: 0,
			pistil: 48,
			glitter: 280,
			crackle: 76,
			embers: 16,
			clouds: 5
		},
		{
			id: 11,
			launchTime: .94,
			flightDur: .54,
			burstDur: 1.6,
			launchPos: [
				14.8,
				0,
				-5.2
			],
			burstPos: [
				22.4,
				22.8,
				-6.2
			],
			curveOffset: [
				1.6,
				.5,
				-.4
			],
			radius: 7.2,
			palette: 5,
			pistilPalette: 0,
			archetype: "pastel-crown",
			rays: 116,
			willow: 0,
			pistil: 42,
			glitter: 260,
			crackle: 68,
			embers: 14,
			clouds: 5
		},
		{
			id: 12,
			launchTime: 1.04,
			flightDur: .58,
			burstDur: 1.72,
			launchPos: [
				-.8,
				0,
				-2.4
			],
			burstPos: [
				-.6,
				19.6,
				-2.8
			],
			curveOffset: [
				1.8,
				.5,
				.5
			],
			radius: 9.2,
			palette: 0,
			pistilPalette: 1,
			archetype: "chrysanthemum",
			rays: 174,
			willow: 42,
			pistil: 68,
			glitter: 460,
			crackle: 104,
			embers: 18,
			clouds: 6
		},
		{
			id: 13,
			launchTime: 1.14,
			flightDur: .56,
			burstDur: 1.68,
			launchPos: [
				-11.8,
				0,
				.8
			],
			burstPos: [
				-17.6,
				12.6,
				1
			],
			curveOffset: [
				-1.3,
				.4,
				-.5
			],
			radius: 8.2,
			palette: 1,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 156,
			willow: 28,
			pistil: 60,
			glitter: 360,
			crackle: 88,
			embers: 16,
			clouds: 6
		},
		{
			id: 14,
			launchTime: 1.38,
			flightDur: .6,
			burstDur: 1.72,
			launchPos: [
				-13,
				0,
				-4.2
			],
			burstPos: [
				-20.4,
				23.6,
				-5
			],
			curveOffset: [
				-1.8,
				.5,
				.5
			],
			radius: 8.2,
			palette: 4,
			pistilPalette: 1,
			archetype: "chrysanthemum",
			rays: 162,
			willow: 0,
			pistil: 62,
			glitter: 420,
			crackle: 88,
			embers: 18,
			clouds: 6
		},
		{
			id: 15,
			launchTime: 1.5,
			flightDur: .58,
			burstDur: 1.58,
			launchPos: [
				-8.2,
				0,
				-6.2
			],
			burstPos: [
				-13.2,
				24.4,
				-6.8
			],
			curveOffset: [
				1,
				.4,
				-.5
			],
			radius: 6.2,
			palette: 5,
			pistilPalette: 0,
			archetype: "pastel-crown",
			rays: 118,
			willow: 0,
			pistil: 46,
			glitter: 320,
			crackle: 68,
			embers: 14,
			clouds: 5
		},
		{
			id: 16,
			launchTime: 1.24,
			flightDur: .64,
			burstDur: 2.02,
			launchPos: [
				2.4,
				0,
				.8
			],
			burstPos: [
				5.4,
				14.2,
				1.2
			],
			curveOffset: [
				-1.5,
				.5,
				.6
			],
			radius: 12,
			palette: 1,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 310,
			willow: 48,
			pistil: 168,
			glitter: 1120,
			crackle: 160,
			embers: 28,
			clouds: 8
		},
		{
			id: 17,
			launchTime: 1.44,
			flightDur: .62,
			burstDur: 2.05,
			launchPos: [
				-5.6,
				0,
				3
			],
			burstPos: [
				-9.2,
				13.8,
				3.6
			],
			curveOffset: [
				1.4,
				.4,
				-.6
			],
			radius: 13.2,
			palette: 0,
			pistilPalette: 4,
			archetype: "chrysanthemum",
			rays: 348,
			willow: 56,
			pistil: 164,
			glitter: 2150,
			crackle: 188,
			embers: 30,
			clouds: 9
		},
		{
			id: 18,
			launchTime: 1.56,
			flightDur: .58,
			burstDur: 1.72,
			launchPos: [
				8.4,
				0,
				-2.6
			],
			burstPos: [
				14.8,
				22.8,
				-3
			],
			curveOffset: [
				-1.3,
				.5,
				.5
			],
			radius: 8.8,
			palette: 3,
			pistilPalette: 0,
			archetype: "cobalt-needle",
			rays: 204,
			willow: 0,
			pistil: 76,
			glitter: 460,
			crackle: 96,
			embers: 18,
			clouds: 6
		},
		{
			id: 19,
			launchTime: 1.62,
			flightDur: .58,
			burstDur: 1.92,
			launchPos: [
				14.2,
				0,
				-1
			],
			burstPos: [
				22.8,
				15.6,
				-1.4
			],
			curveOffset: [
				1.4,
				.4,
				.4
			],
			radius: 9.4,
			palette: 2,
			pistilPalette: 2,
			archetype: "willow",
			rays: 192,
			willow: 148,
			pistil: 78,
			glitter: 540,
			crackle: 128,
			embers: 22,
			clouds: 8
		},
		{
			id: 20,
			launchTime: 1.68,
			flightDur: .62,
			burstDur: 1.68,
			launchPos: [
				-1.2,
				0,
				-8.5
			],
			burstPos: [
				-1.4,
				26.8,
				-9.5
			],
			curveOffset: [
				1.6,
				.5,
				.4
			],
			radius: 8.2,
			palette: 3,
			pistilPalette: 4,
			archetype: "cobalt-needle",
			rays: 164,
			willow: 0,
			pistil: 58,
			glitter: 360,
			crackle: 84,
			embers: 16,
			clouds: 5
		},
		{
			id: 21,
			launchTime: 1.74,
			flightDur: .56,
			burstDur: 1.76,
			launchPos: [
				-16.2,
				0,
				1
			],
			burstPos: [
				-23.4,
				13,
				1.2
			],
			curveOffset: [
				-1.3,
				.3,
				-.5
			],
			radius: 7.4,
			palette: 2,
			pistilPalette: 0,
			archetype: "willow",
			rays: 124,
			willow: 108,
			pistil: 48,
			glitter: 320,
			crackle: 92,
			embers: 16,
			clouds: 6
		},
		{
			id: 22,
			launchTime: 1.82,
			flightDur: .54,
			burstDur: 1.62,
			launchPos: [
				11.6,
				0,
				2.8
			],
			burstPos: [
				16.8,
				10.6,
				3.4
			],
			curveOffset: [
				-1,
				.3,
				.4
			],
			radius: 6.8,
			palette: 1,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 132,
			willow: 20,
			pistil: 52,
			glitter: 340,
			crackle: 80,
			embers: 14,
			clouds: 5
		},
		{
			id: 23,
			launchTime: 1.96,
			flightDur: .88,
			burstDur: 1.84,
			launchPos: [
				-4.2,
				0,
				-7.2
			],
			burstPos: [
				-15.8,
				24.4,
				-6.2
			],
			curveOffset: [
				2.8,
				.6,
				.5
			],
			radius: 9.2,
			palette: 4,
			pistilPalette: 0,
			archetype: "chrysanthemum",
			rays: 178,
			willow: 42,
			pistil: 68,
			glitter: 440,
			crackle: 96,
			embers: 18,
			clouds: 6
		},
		{
			id: 24,
			launchTime: 2.02,
			flightDur: .92,
			burstDur: 1.96,
			launchPos: [
				-1,
				0,
				-7.8
			],
			burstPos: [
				.4,
				24.6,
				-5.8
			],
			curveOffset: [
				-2.4,
				.6,
				-.5
			],
			radius: 12.2,
			palette: 2,
			pistilPalette: 1,
			archetype: "willow",
			rays: 210,
			willow: 260,
			pistil: 86,
			glitter: 680,
			crackle: 176,
			embers: 26,
			clouds: 8
		},
		{
			id: 25,
			launchTime: 2.1,
			flightDur: .9,
			burstDur: 1.84,
			launchPos: [
				3.2,
				0,
				-7
			],
			burstPos: [
				13.2,
				18.8,
				-2.4
			],
			curveOffset: [
				-2,
				.5,
				.5
			],
			radius: 10.2,
			palette: 0,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 214,
			willow: 98,
			pistil: 80,
			glitter: 720,
			crackle: 128,
			embers: 22,
			clouds: 6
		},
		{
			id: 26,
			launchTime: 2.22,
			flightDur: .84,
			burstDur: 1.78,
			launchPos: [
				7.6,
				0,
				-6.4
			],
			burstPos: [
				21.6,
				20.6,
				-2.6
			],
			curveOffset: [
				-1.8,
				.5,
				-.5
			],
			radius: 9.4,
			palette: 2,
			pistilPalette: 0,
			archetype: "willow",
			rays: 158,
			willow: 180,
			pistil: 62,
			glitter: 460,
			crackle: 124,
			embers: 20,
			clouds: 6
		},
		{
			id: 27,
			launchTime: 2.34,
			flightDur: .8,
			burstDur: 1.74,
			launchPos: [
				-9.2,
				0,
				-5.6
			],
			burstPos: [
				-22.4,
				18.4,
				-2.8
			],
			curveOffset: [
				2.2,
				.5,
				.4
			],
			radius: 9.2,
			palette: 0,
			pistilPalette: 4,
			archetype: "chrysanthemum",
			rays: 172,
			willow: 84,
			pistil: 64,
			glitter: 540,
			crackle: 112,
			embers: 20,
			clouds: 6
		},
		{
			id: 28,
			launchTime: 2.48,
			flightDur: .74,
			burstDur: 1.68,
			launchPos: [
				.8,
				0,
				-1
			],
			burstPos: [
				3.8,
				17.6,
				.8
			],
			curveOffset: [
				-1.4,
				.4,
				.5
			],
			radius: 11.2,
			palette: 1,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 236,
			willow: 92,
			pistil: 96,
			glitter: 780,
			crackle: 140,
			embers: 24,
			clouds: 7
		},
		{
			id: 29,
			launchTime: 2.62,
			flightDur: .68,
			burstDur: 1.62,
			launchPos: [
				-6.4,
				0,
				1.4
			],
			burstPos: [
				-9.4,
				16.4,
				1.8
			],
			curveOffset: [
				1.5,
				.4,
				-.5
			],
			radius: 10.6,
			palette: 1,
			pistilPalette: 0,
			archetype: "chrysanthemum",
			rays: 218,
			willow: 88,
			pistil: 88,
			glitter: 660,
			crackle: 132,
			embers: 22,
			clouds: 6
		},
		{
			id: 30,
			launchTime: 2.72,
			flightDur: .66,
			burstDur: 1.56,
			launchPos: [
				-13.6,
				0,
				-1.2
			],
			burstPos: [
				-18.8,
				21.8,
				-1.6
			],
			curveOffset: [
				-1.2,
				.4,
				.4
			],
			radius: 9.2,
			palette: 2,
			pistilPalette: 1,
			archetype: "willow",
			rays: 142,
			willow: 164,
			pistil: 56,
			glitter: 420,
			crackle: 116,
			embers: 18,
			clouds: 6
		},
		{
			id: 31,
			launchTime: 2.8,
			flightDur: .64,
			burstDur: 1.5,
			launchPos: [
				10.4,
				0,
				.6
			],
			burstPos: [
				16.8,
				16.2,
				1.2
			],
			curveOffset: [
				-1.4,
				.4,
				-.4
			],
			radius: 9.8,
			palette: 2,
			pistilPalette: 0,
			archetype: "willow",
			rays: 154,
			willow: 178,
			pistil: 60,
			glitter: 460,
			crackle: 124,
			embers: 20,
			clouds: 6
		},
		{
			id: 32,
			launchTime: 2.88,
			flightDur: .64,
			burstDur: 1.44,
			launchPos: [
				4.4,
				0,
				-4.4
			],
			burstPos: [
				7.6,
				25.2,
				-4.8
			],
			curveOffset: [
				1.3,
				.4,
				.5
			],
			radius: 8.8,
			palette: 3,
			pistilPalette: 0,
			archetype: "cobalt-needle",
			rays: 172,
			willow: 56,
			pistil: 64,
			glitter: 420,
			crackle: 104,
			embers: 18,
			clouds: 5
		},
		{
			id: 33,
			launchTime: 2.94,
			flightDur: .62,
			burstDur: 1.38,
			launchPos: [
				-4.8,
				0,
				-4.6
			],
			burstPos: [
				-7.2,
				24.8,
				-5
			],
			curveOffset: [
				-1.4,
				.4,
				-.5
			],
			radius: 8.8,
			palette: 5,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 164,
			willow: 62,
			pistil: 62,
			glitter: 420,
			crackle: 104,
			embers: 18,
			clouds: 5
		},
		{
			id: 34,
			launchTime: 3.02,
			flightDur: .6,
			burstDur: 1.32,
			launchPos: [
				0,
				0,
				2.2
			],
			burstPos: [
				-.4,
				15.8,
				2.6
			],
			curveOffset: [
				1,
				.3,
				-.4
			],
			radius: 11.6,
			palette: 2,
			pistilPalette: 1,
			archetype: "willow",
			rays: 196,
			willow: 224,
			pistil: 84,
			glitter: 720,
			crackle: 164,
			embers: 24,
			clouds: 7
		},
		{
			id: 35,
			launchTime: 3.12,
			flightDur: .56,
			burstDur: 1.26,
			launchPos: [
				-11,
				0,
				2
			],
			burstPos: [
				-14.2,
				14.8,
				2.4
			],
			curveOffset: [
				-1.1,
				.3,
				.4
			],
			radius: 8.6,
			palette: 0,
			pistilPalette: 2,
			archetype: "chrysanthemum",
			rays: 166,
			willow: 72,
			pistil: 62,
			glitter: 520,
			crackle: 112,
			embers: 18,
			clouds: 5
		}
	]);
	const WAVE_RANGES = Object.freeze([{
		start: 0,
		end: 14
	}, {
		start: 14,
		end: 36
	}]);
	const SHELL_PRIORITY_ORDER = Object.freeze([
		17,
		1,
		16,
		24,
		5,
		19,
		28,
		3,
		18,
		25,
		2,
		34,
		12,
		14,
		29,
		0,
		4,
		35,
		20,
		23,
		7,
		26,
		21,
		13,
		27,
		6,
		31,
		22,
		8,
		30,
		15,
		9,
		32,
		10,
		33,
		11
	]);
	const SHELL_RANK_BY_ID = new Float32Array(SHELL_SCHEDULE.length);
	for (let r = 0; r < SHELL_PRIORITY_ORDER.length; r++) SHELL_RANK_BY_ID[SHELL_PRIORITY_ORDER[r]] = r;
	const MAJOR_SHAKE_SHELLS = Object.freeze([
		{
			id: 1,
			t: .53
		},
		{
			id: 12,
			t: 1.62
		},
		{
			id: 17,
			t: 2.06
		},
		{
			id: 24,
			t: 2.94
		},
		{
			id: 34,
			t: 3.62
		}
	]);
	function fireworksBloomShakeTimes(count = 36) {
		const limit = clamp(Math.round(Number(count) || 36), 4, SHELL_SCHEDULE.length);
		const times = [];
		for (let i = 0; i < MAJOR_SHAKE_SHELLS.length; i++) {
			const s = MAJOR_SHAKE_SHELLS[i];
			if (SHELL_RANK_BY_ID[s.id] < limit) times.push(s.t);
		}
		return times;
	}
	let sharedTexCache = null;
	let sharedTexRefCount = 0;
	function acquireSharedTextures(THREE) {
		sharedTexRefCount++;
		if (sharedTexCache) return sharedTexCache;
		const size = 256;
		const data = new Uint8Array(size * size * 4);
		const rand = mulberry32(819273);
		const grid = new Uint8Array(size * size);
		for (let i = 0; i < grid.length; i++) grid[i] = Math.floor(rand() * 256);
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
			const idx = y * size + x;
			const sx = x + 37 & 255;
			const sy = y + 17 & 255;
			data[idx * 4 + 0] = grid[idx];
			data[idx * 4 + 1] = grid[sy * size + sx];
			data[idx * 4 + 2] = grid[(y + 91 & 255) * size + (x + 53 & 255)];
			data[idx * 4 + 3] = 255;
		}
		const noiseTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
		noiseTex.wrapS = THREE.RepeatWrapping;
		noiseTex.wrapT = THREE.RepeatWrapping;
		noiseTex.minFilter = THREE.LinearFilter;
		noiseTex.magFilter = THREE.LinearFilter;
		noiseTex.generateMipmaps = false;
		noiseTex.needsUpdate = true;
		sharedTexCache = { noiseTex };
		return sharedTexCache;
	}
	function releaseSharedTextures() {
		if (sharedTexRefCount <= 0) return;
		sharedTexRefCount--;
		if (sharedTexRefCount === 0 && sharedTexCache) {
			sharedTexCache.noiseTex.dispose();
			sharedTexCache = null;
		}
	}
	const GLSL_SHARED_HEADER = `
uniform float uTime;
uniform float uFireworkCount;
uniform float uBurstSize;
uniform float uGravityDroop;
uniform float uLaunchSpread;
uniform float uGroundY;
uniform float uUseGround;
uniform float uEmissionPass;
uniform float uMasterFade;
uniform vec3 uPalette[6];

float sm(float a, float b, float x) {
  float d = b - a;
  if (abs(d) < 0.0001) return step(a, x);
  float t = clamp((x - a) / d, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

vec3 getPaletteColor(float idx) {
  int i = int(clamp(floor(idx + 0.5), 0.0, 5.0));
  if (i == 0) return uPalette[0];
  if (i == 1) return uPalette[1];
  if (i == 2) return uPalette[2];
  if (i == 3) return uPalette[3];
  if (i == 4) return uPalette[4];
  return uPalette[5];
}

// Analytical rocket position AND exact velocity tangent in 1 evaluation (zero finite differences!)
void evalRocketPosAndVel(vec3 launchPos, vec3 burstPos, vec3 curveOffset, float u, out vec3 pos, out vec3 vel) {
  float t = clamp(u, 0.0, 1.0);
  float omt = max(0.0001, 1.0 - t);
  float yEase = 1.0 - pow(omt, 1.72);
  float dyEase = 1.72 * pow(omt, 0.72);
  float xzEase = 0.58 * t + 0.42 * yEase;
  float dxzEase = 0.58 + 0.42 * dyEase;

  float lx = launchPos.x * uLaunchSpread;
  float lz = launchPos.z * uLaunchSpread;
  float bx = burstPos.x * uLaunchSpread;
  float bz = burstPos.z * uLaunchSpread;
  float ly = uGroundY;
  float by = uGroundY + burstPos.y;

  float ang1 = t * 3.14159265;
  float ang2 = t * 6.28318530;
  float s1 = sin(ang1), c1 = cos(ang1);
  float s2 = sin(ang2), c2 = cos(ang2);
  float cx = curveOffset.x * uLaunchSpread;
  float cz = curveOffset.z * uLaunchSpread;

  pos = vec3(
    mix(lx, bx, xzEase) + cx * s1 + cz * (0.14 * s2),
    mix(ly, by, yEase),
    mix(lz, bz, xzEase) + cz * s1 - cx * (0.14 * s2)
  );
  vel = vec3(
    (bx - lx) * dxzEase + cx * (3.14159265 * c1) + cz * (0.8796459 * c2),
    (by - ly) * dyEase,
    (bz - lz) * dxzEase + cz * (3.14159265 * c1) - cx * (0.8796459 * c2)
  );
}

// Analytical ballistic star position AND exact velocity tangent using ONLY ONE exp()!
void evalStarPosAndVel(vec3 origin, vec3 vel0, float drag, float grav, float age, out vec3 pos, out vec3 vel) {
  float tau = max(0.0, age);
  float e = exp(-drag * tau);
  float invDrag = 1.0 / max(0.001, drag);
  float oneMinusE = 1.0 - e;
  float gEff = grav * uGravityDroop;
  vec3 disp = vel0 * (oneMinusE * invDrag);
  disp.y -= (gEff * invDrag) * (tau - oneMinusE * invDrag);
  pos = origin + disp;
  if (uUseGround > 0.5) {
    pos.y = max(uGroundY + 0.12, pos.y);
  }
  vel = vel0 * e;
  vel.y -= gEff * (oneMinusE * invDrag);
}

vec3 evalStarPosOnly(vec3 origin, vec3 vel0, float drag, float grav, float age) {
  float tau = max(0.0, age);
  float invDrag = 1.0 / max(0.001, drag);
  float oneMinusE = 1.0 - exp(-drag * tau);
  float gEff = grav * uGravityDroop;
  vec3 disp = vel0 * (oneMinusE * invDrag);
  disp.y -= (gEff * invDrag) * (tau - oneMinusE * invDrag);
  vec3 p = origin + disp;
  if (uUseGround > 0.5) {
    p.y = max(uGroundY + 0.12, p.y);
  }
  return p;
}
`;
	const GLSL_NOISE_FRAG = `
uniform sampler2D uNoiseTex;
float vnoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture2D(uNoiseTex, (i + f + 0.5) * (1.0 / 256.0)).r;
}
float fbm2(vec2 p) {
  float v = 0.56 * vnoise2(p);
  v += 0.28 * vnoise2(p * 2.07 + vec2(9.1, 4.7));
  v += 0.16 * vnoise2(p * 4.11 + vec2(2.3, 15.9));
  return v;
}
`;
	const sharedGlowPipelines = /* @__PURE__ */ new WeakMap();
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
		const blur0H = makeRT(2, 2, false);
		const blur0V = makeRT(2, 2, false);
		const blur1 = makeRT(2, 2, false);
		const blur2 = makeRT(2, 2, false);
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
        c = clamp(c, vec3(0.0), vec3(5.6));
        float l = max(c.r, max(c.g, c.b));
        return c * smoothstep(0.14, 0.56, l);
      }
      void main() {
        vec3 c = sampleExtract(vUv) * 0.227027;
        c += (sampleExtract(vUv + stepSize * 1.384615) + sampleExtract(vUv - stepSize * 1.384615)) * 0.316216;
        c += (sampleExtract(vUv + stepSize * 3.230769) + sampleExtract(vUv - stepSize * 3.230769)) * 0.070270;
        gl_FragColor = vec4(c, 1.0);
      }
    `
		});
		const blurVMat = new THREE.ShaderMaterial({
			depthTest: false,
			depthWrite: false,
			uniforms: {
				source: { value: blur0H.texture },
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
		const kawaseDownMat = new THREE.ShaderMaterial({
			depthTest: false,
			depthWrite: false,
			uniforms: {
				source: { value: null },
				halfPixel: { value: new THREE.Vector2() }
			},
			vertexShader: screenVS,
			fragmentShader: `
      uniform sampler2D source;
      uniform vec2 halfPixel;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(source, vUv).rgb * 0.28;
        c += texture2D(source, vUv + vec2(-halfPixel.x, -halfPixel.y)).rgb * 0.18;
        c += texture2D(source, vUv + vec2( halfPixel.x, -halfPixel.y)).rgb * 0.18;
        c += texture2D(source, vUv + vec2(-halfPixel.x,  halfPixel.y)).rgb * 0.18;
        c += texture2D(source, vUv + vec2( halfPixel.x,  halfPixel.y)).rgb * 0.18;
        gl_FragColor = vec4(c, 1.0);
      }
    `
		});
		const compositeMat = new THREE.ShaderMaterial({
			depthTest: false,
			depthWrite: false,
			uniforms: {
				baseImage: { value: baseRT.texture },
				tightGlow: { value: blur0V.texture },
				mediumGlow: { value: blur1.texture },
				wideGlow: { value: blur2.texture },
				weights: { value: new THREE.Vector3(.56, .26, .12) }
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
        if (peak > 0.96) {
          float over = peak - 0.96;
          float mapped = 0.96 + over / (1.0 + over * 1.18);
          vec3 scaled = c * (mapped / peak);
          float hotCore = smoothstep(2.8, 7.0, peak) * 0.10;
          c = mix(scaled, vec3(mapped), hotCore);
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
		const savedObjects = [];
		const effectOwnedSet = /* @__PURE__ */ new Set();
		const activeHooks = [];
		const culledHooks = [];
		const hiddenNonEmissive = [];
		function ensureSize(w, h) {
			if (w === width && h === height) return;
			width = Math.max(2, w);
			height = Math.max(2, h);
			const w2 = Math.max(2, width >> 1);
			const h2 = Math.max(2, height >> 1);
			const w4 = Math.max(2, width >> 2);
			const h4 = Math.max(2, height >> 2);
			const w8 = Math.max(2, width >> 3);
			const h8 = Math.max(2, height >> 3);
			baseRT.setSize(width, height);
			emitRT.setSize(w2, h2);
			blur0H.setSize(w2, h2);
			blur0V.setSize(w2, h2);
			blur1.setSize(w4, h4);
			blur2.setSize(w8, h8);
		}
		function collectHooksCb(obj) {
			const hook = obj.userData && obj.userData.__fwbHook;
			if (!hook || !hook.isVisible()) return;
			const sph = hook.getWorldBoundingSphere();
			if (sph && !frustumScratch.intersectsSphere(sph)) {
				culledHooks.push(hook);
				return;
			}
			activeHooks.push(hook);
		}
		function markOwnedCb(obj) {
			effectOwnedSet.add(obj);
			if (obj.visible && obj.userData && obj.userData.nonEmissive) {
				hiddenNonEmissive.push(obj);
				obj.visible = false;
			}
		}
		function swapNonEffectCb(obj) {
			if (!obj.visible || effectOwnedSet.has(obj)) return;
			if (obj.userData && obj.userData.noGlowOcclude) {
				savedObjects.push({
					obj,
					kind: "vis",
					prev: true
				});
				obj.visible = false;
				return;
			}
			if (obj.isPoints || obj.isLine || obj.isSprite) {
				savedObjects.push({
					obj,
					kind: "vis",
					prev: true
				});
				obj.visible = false;
				return;
			}
			if (obj.isMesh) {
				const m = obj.material;
				if (m && !Array.isArray(m) && m.depthWrite === false) {
					savedObjects.push({
						obj,
						kind: "vis",
						prev: true
					});
					obj.visible = false;
				} else {
					savedObjects.push({
						obj,
						kind: "mat",
						prev: m
					});
					obj.material = blackMat;
				}
			}
		}
		function render(renderer, scene, camera, fallbackGroup, glowIntensity, fallbackEmissionUniform, fallbackVisible) {
			if (disposed) return null;
			renderer.getDrawingBufferSize(sizeScratch);
			ensureSize(sizeScratch.x, sizeScratch.y);
			camera.updateMatrixWorld();
			projScreenScratch.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
			frustumScratch.setFromProjectionMatrix(projScreenScratch);
			const prevTarget = renderer.getRenderTarget();
			const prevAutoClear = renderer.autoClear;
			const prevTone = renderer.toneMapping;
			const prevScissor = renderer.getScissorTest();
			renderer.getViewport(vpScratch);
			renderer.getScissor(scScratch);
			activeHooks.length = 0;
			culledHooks.length = 0;
			scene.traverse(collectHooksCb);
			for (let i = 0; i < culledHooks.length; i++) culledHooks[i].group.visible = false;
			let maxGlow = 0;
			for (let i = 0; i < activeHooks.length; i++) maxGlow = Math.max(maxGlow, activeHooks[i].getGlowIntensity());
			if (activeHooks.length === 0 && culledHooks.length === 0 && fallbackVisible) maxGlow = glowIntensity;
			if (maxGlow <= .001) {
				renderer.setRenderTarget(prevTarget);
				const calls0 = renderer.info.render.calls;
				const tris0 = renderer.info.render.triangles;
				renderer.render(scene, camera);
				for (let i = 0; i < culledHooks.length; i++) culledHooks[i].group.visible = true;
				const dc = Math.max(0, renderer.info.render.calls - calls0);
				const dt = Math.max(0, renderer.info.render.triangles - tris0);
				lastRenderStats.baseCalls = dc;
				lastRenderStats.baseTriangles = dt;
				lastRenderStats.totalCalls = dc;
				lastRenderStats.totalTriangles = dt;
				return lastRenderStats;
			}
			renderer.setScissorTest(false);
			renderer.toneMapping = THREE.NoToneMapping;
			const autoReset = renderer.info.autoReset;
			let sumCalls = 0;
			let sumTris = 0;
			let prevCalls = renderer.info.render.calls;
			let prevTris = renderer.info.render.triangles;
			const countPass = () => {
				if (autoReset) {
					sumCalls += renderer.info.render.calls;
					sumTris += renderer.info.render.triangles;
				} else {
					sumCalls += Math.max(0, renderer.info.render.calls - prevCalls);
					sumTris += Math.max(0, renderer.info.render.triangles - prevTris);
					prevCalls = renderer.info.render.calls;
					prevTris = renderer.info.render.triangles;
				}
			};
			for (let i = 0; i < activeHooks.length; i++) activeHooks[i].setEmissionPass(0);
			if (fallbackEmissionUniform) fallbackEmissionUniform.value = 0;
			renderer.setRenderTarget(baseRT);
			renderer.autoClear = true;
			renderer.render(scene, camera);
			countPass();
			const baseCalls = sumCalls;
			const baseTriangles = sumTris;
			effectOwnedSet.clear();
			hiddenNonEmissive.length = 0;
			if (activeHooks.length > 0) for (let i = 0; i < activeHooks.length; i++) {
				activeHooks[i].group.traverse(markOwnedCb);
				activeHooks[i].setEmissionPass(1);
			}
			else if (fallbackGroup) {
				fallbackGroup.traverse(markOwnedCb);
				if (fallbackEmissionUniform) fallbackEmissionUniform.value = 1;
			}
			savedObjects.length = 0;
			scene.traverse(swapNonEffectCb);
			const prevBg = scene.background;
			scene.background = blackBg;
			renderer.setRenderTarget(emitRT);
			renderer.render(scene, camera);
			countPass();
			scene.background = prevBg;
			for (let i = 0; i < savedObjects.length; i++) {
				const s = savedObjects[i];
				if (s.kind === "vis") s.obj.visible = s.prev;
				else s.obj.material = s.prev;
			}
			savedObjects.length = 0;
			for (let i = 0; i < hiddenNonEmissive.length; i++) hiddenNonEmissive[i].visible = true;
			hiddenNonEmissive.length = 0;
			for (let i = 0; i < activeHooks.length; i++) activeHooks[i].setEmissionPass(0);
			if (fallbackEmissionUniform) fallbackEmissionUniform.value = 0;
			quad.material = extractBlurHMat;
			extractBlurHMat.uniforms.stepSize.value.set(1 / emitRT.width, 0);
			renderer.setRenderTarget(blur0H);
			renderer.render(screenScene, screenCamera);
			countPass();
			quad.material = blurVMat;
			blurVMat.uniforms.stepSize.value.set(0, 1 / blur0H.height);
			renderer.setRenderTarget(blur0V);
			renderer.render(screenScene, screenCamera);
			countPass();
			quad.material = kawaseDownMat;
			kawaseDownMat.uniforms.source.value = blur0V.texture;
			kawaseDownMat.uniforms.halfPixel.value.set(1.5 / blur0V.width, 1.5 / blur0V.height);
			renderer.setRenderTarget(blur1);
			renderer.render(screenScene, screenCamera);
			countPass();
			kawaseDownMat.uniforms.source.value = blur1.texture;
			kawaseDownMat.uniforms.halfPixel.value.set(2.2 / blur1.width, 2.2 / blur1.height);
			renderer.setRenderTarget(blur2);
			renderer.render(screenScene, screenCamera);
			countPass();
			compositeMat.uniforms.weights.value.set(.56 * maxGlow, .26 * maxGlow, .12 * maxGlow);
			quad.material = compositeMat;
			renderer.setRenderTarget(prevTarget);
			renderer.setViewport(vpScratch);
			renderer.setScissor(scScratch);
			renderer.setScissorTest(prevScissor);
			renderer.render(screenScene, screenCamera);
			countPass();
			for (let i = 0; i < culledHooks.length; i++) culledHooks[i].group.visible = true;
			renderer.autoClear = prevAutoClear;
			renderer.toneMapping = prevTone;
			lastRenderStats.baseCalls = baseCalls;
			lastRenderStats.baseTriangles = baseTriangles;
			lastRenderStats.totalCalls = sumCalls;
			lastRenderStats.totalTriangles = sumTris;
			return lastRenderStats;
		}
		function dispose() {
			if (disposed) return;
			disposed = true;
			baseRT.dispose();
			emitRT.dispose();
			blur0H.dispose();
			blur0V.dispose();
			blur1.dispose();
			blur2.dispose();
			quadGeo.dispose();
			extractBlurHMat.dispose();
			blurVMat.dispose();
			kawaseDownMat.dispose();
			compositeMat.dispose();
			blackMat.dispose();
		}
		return {
			render,
			getLastStats: () => lastRenderStats,
			dispose
		};
	}
	function createRibbonStripGeometry(THREE, segments) {
		const verts = (segments + 1) * 2;
		const pos = new Float32Array(verts * 3);
		const uv = new Float32Array(verts * 2);
		const idx = [];
		for (let i = 0; i <= segments; i++) {
			const t = i / segments;
			const v0 = i * 2;
			const v1 = v0 + 1;
			pos[v0 * 3] = t;
			pos[v0 * 3 + 1] = -1;
			pos[v0 * 3 + 2] = 0;
			pos[v1 * 3] = t;
			pos[v1 * 3 + 1] = 1;
			pos[v1 * 3 + 2] = 0;
			uv[v0 * 2] = t;
			uv[v0 * 2 + 1] = 0;
			uv[v1 * 2] = t;
			uv[v1 * 2 + 1] = 1;
			if (i < segments) {
				const n0 = (i + 1) * 2;
				const n1 = n0 + 1;
				idx.push(v0, n0, v1, v1, n0, n1);
			}
		}
		const g = new THREE.InstancedBufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
		g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		g.setIndex(idx);
		return g;
	}
	function createBillboardQuadGeometry(THREE) {
		const pos = new Float32Array([
			-1,
			-1,
			0,
			1,
			-1,
			0,
			1,
			1,
			0,
			-1,
			1,
			0
		]);
		const uv = new Float32Array([
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		]);
		const g = new THREE.InstancedBufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
		g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		g.setIndex([
			0,
			1,
			2,
			0,
			2,
			3
		]);
		return g;
	}
	function createHexBillboardGeometry(THREE) {
		const s = 1.1547005;
		const h = .5773503;
		const pos = new Float32Array([
			0,
			0,
			0,
			s,
			0,
			0,
			h,
			1,
			0,
			-.5773503,
			1,
			0,
			-1.1547005,
			0,
			0,
			-.5773503,
			-1,
			0,
			h,
			-1,
			0
		]);
		const uv = new Float32Array([
			.5,
			.5,
			1.0773502499999998,
			.5,
			.78867515,
			1,
			.5 - h * .5,
			1,
			.5 - s * .5,
			.5,
			.5 - h * .5,
			0,
			.78867515,
			0
		]);
		const g = new THREE.InstancedBufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
		g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		g.setIndex([
			0,
			1,
			2,
			0,
			2,
			3,
			0,
			3,
			4,
			0,
			4,
			5,
			0,
			5,
			6,
			0,
			6,
			1
		]);
		return g;
	}
	function createGroundHexGeometry(THREE) {
		const s = 1.1547005;
		const h = .5773503;
		const pos = new Float32Array([
			0,
			0,
			0,
			s,
			0,
			0,
			h,
			0,
			-1,
			-.5773503,
			0,
			-1,
			-1.1547005,
			0,
			0,
			-.5773503,
			0,
			1,
			h,
			0,
			1
		]);
		const uv = new Float32Array([
			.5,
			.5,
			1.0773502499999998,
			.5,
			.78867515,
			1,
			.5 - h * .5,
			1,
			.5 - s * .5,
			.5,
			.5 - h * .5,
			0,
			.78867515,
			0
		]);
		const g = new THREE.InstancedBufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
		g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		g.setIndex([
			0,
			1,
			2,
			0,
			2,
			3,
			0,
			3,
			4,
			0,
			4,
			5,
			0,
			5,
			6,
			0,
			6,
			1
		]);
		return g;
	}
	function createPinpointTriangleGeometry(THREE) {
		return createBillboardQuadGeometry(THREE);
	}
	function createGroundQuadGeometry(THREE) {
		const pos = new Float32Array([
			-1,
			0,
			1,
			1,
			0,
			1,
			1,
			0,
			-1,
			-1,
			0,
			-1
		]);
		const uv = new Float32Array([
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		]);
		const g = new THREE.InstancedBufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
		g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		g.setIndex([
			0,
			1,
			2,
			0,
			2,
			3
		]);
		return g;
	}
	function createMortarJetConeGeometry(THREE, radialSegments = 10) {
		const base = new THREE.CylinderGeometry(.48, .08, 1, radialSegments, 1, true);
		base.translate(0, .5, 0);
		const g = new THREE.InstancedBufferGeometry();
		g.setAttribute("position", base.attributes.position);
		g.setAttribute("normal", base.attributes.normal);
		g.setAttribute("uv", base.attributes.uv);
		if (base.index) g.setIndex(base.index);
		return g;
	}
	function fibDirection(index, total, rand, jitter = .16) {
		const golden = Math.PI * (3 - Math.sqrt(5));
		const y = 1 - (index + .5) / total * 2;
		const r = Math.sqrt(Math.max(0, 1 - y * y));
		const theta = golden * index;
		let dx = Math.cos(theta) * r + (rand() - .5) * jitter;
		let dy = y + (rand() - .5) * jitter;
		let dz = Math.sin(theta) * r + (rand() - .5) * jitter;
		const len = Math.hypot(dx, dy, dz) || 1;
		return [
			dx / len,
			dy / len,
			dz / len
		];
	}
	function computePaletteColors(THREE, settings, outArray) {
		const cA = new THREE.Color(settings.colorA);
		const cB = new THREE.Color(settings.colorB);
		const cC = new THREE.Color(settings.colorC);
		const cD = new THREE.Color(settings.colorD);
		const hB = {
			h: 0,
			s: 0,
			l: 0
		}, hD = {
			h: 0,
			s: 0,
			l: 0
		};
		const hA = {
			h: 0,
			s: 0,
			l: 0
		}, hC = {
			h: 0,
			s: 0,
			l: 0
		};
		cB.getHSL(hB);
		cD.getHSL(hD);
		cA.getHSL(hA);
		cC.getHSL(hC);
		const lerpHue = (a, b, t) => {
			let d = b - a;
			if (d > .5) d -= 1;
			if (d < -.5) d += 1;
			return ((a + d * t) % 1 + 1) % 1;
		};
		const raw = [
			cA,
			cB,
			cC,
			cD,
			new THREE.Color().setHSL(lerpHue(hB.h, hD.h, .52), 1, .5),
			new THREE.Color().setHSL(lerpHue(hA.h, hC.h, .38), 1, .5)
		];
		const hueRad = (Number(settings.hueShift) || 0) / 360;
		const satMul = clamp(Number(settings.saturation) || 1, .2, 1.8);
		const hsl = {
			h: 0,
			s: 0,
			l: 0
		};
		for (let i = 0; i < 6; i++) {
			raw[i].getHSL(hsl);
			const h = ((hsl.h + hueRad) % 1 + 1) % 1;
			const s = clamp(Math.max(hsl.s, hsl.s * satMul), 0, 1);
			const lMax = satMul >= 1 ? .54 : .72;
			outArray[i].setHSL(h, s, clamp(hsl.l, .08, lMax));
		}
	}
	function createFireworksBloomCore(threeOrOptions = three, maybeOptions) {
		const isThreeLike = Boolean(threeOrOptions && typeof threeOrOptions.Scene === "function" && typeof threeOrOptions.ShaderMaterial === "function");
		const THREE = isThreeLike ? threeOrOptions : three;
		const userOptions = isThreeLike ? maybeOptions || {} : threeOrOptions || {};
		const settings = {
			...FIREWORKS_BLOOM_DEFAULTS,
			...userOptions
		};
		const rand = mulberry32(settings.seed >>> 0);
		const sharedTex = acquireSharedTextures(THREE);
		const group = new THREE.Group();
		group.name = "FireworksBloomVFX";
		const layers = /* @__PURE__ */ new Map();
		const layerUserVis = /* @__PURE__ */ new Map();
		const managedMeshes = [];
		const disposables = [];
		const sharedMaterials = [];
		const ownedPipelines = /* @__PURE__ */ new Set();
		let lastGlowEntry = null;
		let elapsed = 0;
		let stopAge = -1;
		let finished = false;
		let completeNotified = false;
		let disposed = false;
		const paletteVecs = Array.from({ length: 6 }, () => new THREE.Color());
		computePaletteColors(THREE, settings, paletteVecs);
		const u = {
			uTime: { value: 0 },
			uFireworkCount: { value: 36 },
			uBurstSize: { value: settings.burstSize },
			uGravityDroop: { value: settings.gravityDroop },
			uLaunchSpread: { value: settings.launchSpread },
			uGroundY: { value: settings.groundY === false ? 0 : Number(settings.groundY) || 0 },
			uUseGround: { value: settings.groundY === false ? 0 : 1 },
			uEmissionPass: { value: 0 },
			uMasterFade: { value: 1 },
			uPalette: { value: paletteVecs },
			uNoiseTex: { value: sharedTex.noiseTex }
		};
		new THREE.Vector3(0, 14.5, -2);
		const worldBounds = new THREE.Sphere(new THREE.Vector3(), 46);
		const worldScaleScratch = new THREE.Vector3();
		function getWorldBoundingSphere() {
			group.updateWorldMatrix(true, false);
			const spread = Math.max(1, u.uLaunchSpread.value);
			const bSize = Math.max(1, u.uBurstSize.value);
			const gY = u.uGroundY.value;
			worldBounds.center.set(0, gY + 14.5, -2 * spread).applyMatrix4(group.matrixWorld);
			worldScaleScratch.setFromMatrixScale(group.matrixWorld);
			const maxAxisScale = Math.max(worldScaleScratch.x, worldScaleScratch.y, worldScaleScratch.z);
			worldBounds.radius = (34 * spread + 14 * bSize) * maxAxisScale;
			return worldBounds;
		}
		function registerManagedMesh(layerId, mesh, opts) {
			mesh.frustumCulled = false;
			mesh.userData.layerId = layerId;
			if (opts.nonEmissive) mesh.userData.nonEmissive = true;
			group.add(mesh);
			if (!layers.has(layerId)) {
				layers.set(layerId, []);
				layerUserVis.set(layerId, true);
			}
			layers.get(layerId).push(mesh);
			managedMeshes.push({
				layerId,
				mesh,
				geometry: mesh.geometry,
				maxInstances: opts.maxInstances || 0,
				scalableByDensity: Boolean(opts.scalableByDensity),
				groundOnly: Boolean(opts.groundOnly),
				minT: opts.minT !== void 0 ? opts.minT : 0,
				maxT: opts.maxT !== void 0 ? opts.maxT : FIREWORKS_BLOOM_TIMING.duration,
				birthSteps: opts.birthSteps || null
			});
			disposables.push(mesh.geometry);
			if (opts.ownMaterial !== false) disposables.push(mesh.material);
			return mesh;
		}
		function makeMat(cfg) {
			const uniforms = {
				uTime: u.uTime,
				uFireworkCount: u.uFireworkCount,
				uBurstSize: u.uBurstSize,
				uGravityDroop: u.uGravityDroop,
				uLaunchSpread: u.uLaunchSpread,
				uGroundY: u.uGroundY,
				uUseGround: u.uUseGround,
				uEmissionPass: u.uEmissionPass,
				uMasterFade: u.uMasterFade,
				uPalette: u.uPalette,
				...cfg.needsNoise ? { uNoiseTex: u.uNoiseTex } : {}
			};
			const mat = new THREE.ShaderMaterial({
				uniforms,
				vertexShader: GLSL_SHARED_HEADER + cfg.vertexShader,
				fragmentShader: GLSL_SHARED_HEADER + (cfg.needsNoise ? GLSL_NOISE_FRAG : "") + cfg.fragmentShader,
				transparent: true,
				depthWrite: false,
				depthTest: cfg.depthTest !== false,
				blending: cfg.blending || THREE.AdditiveBlending,
				side: cfg.side !== void 0 ? cfg.side : THREE.DoubleSide
			});
			if (cfg.shared) {
				sharedMaterials.push(mat);
				disposables.push(mat);
			}
			return mat;
		}
		const shellCount = SHELL_SCHEDULE.length;
		function buildLaunchSteps(perShell) {
			const steps = [];
			for (let i = 0; i < shellCount; i++) steps.push([SHELL_SCHEDULE[i].launchTime, (i + 1) * perShell]);
			return steps;
		}
		{
			const g = createGroundQuadGeometry(THREE);
			const aLaunchPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aTiming = new Float32Array(shellCount * 2);
			for (let i = 0; i < shellCount; i++) {
				const sh = SHELL_SCHEDULE[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				aLaunchPos.set(sh.launchPos, i * 3);
				aTiming[i * 2 + 0] = sh.launchTime;
				aTiming[i * 2 + 1] = sh.palette;
			}
			g.setAttribute("aLaunchPos", new THREE.InstancedBufferAttribute(aLaunchPos, 3));
			g.setAttribute("aTiming", new THREE.InstancedBufferAttribute(aTiming, 2));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aLaunchPos;
        attribute vec2 aTiming;
        varying vec2 vUv;
        varying float vLife;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aTiming.x;
          float dur = 0.42;
          vLife = age / dur;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vPalCol = getPaletteColor(aTiming.y);
          float rad = mix(1.15, 4.65, 1.0 - pow(1.0 - vLife, 2.3));
          vec3 center = vec3(aLaunchPos.x * uLaunchSpread, uGroundY + 0.04, aLaunchPos.z * uLaunchSpread);
          vec3 wp = center + position * rad;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vLife;
        varying vec3 vPalCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float r = sqrt(r2);
          float oml = 1.0 - vLife;
          float core = exp(-r2 * 10.0) * pow(oml, 1.65);
          float ringPos = mix(0.16, 0.88, 1.0 - oml * oml);
          float dr = (r - ringPos) * 9.09;
          float ring = exp(-dr * dr) * oml * 0.92;
          float mask = (core + ring) * uMasterFade;
          vec3 col = mix(vPalCol, vec3(1.0, 0.96, 0.84), clamp(core * 1.25, 0.0, 0.95));
          float emitMul = mix(1.45, 0.94, uEmissionPass);
          gl_FragColor = vec4(col * mask * emitMul, clamp(mask, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("ground-launch-flash", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				groundOnly: true,
				minT: 0,
				maxT: SHELL_SCHEDULE[shellCount - 1].launchTime + .44,
				birthSteps: buildLaunchSteps(1)
			});
			m.renderOrder = 3;
		}
		{
			const g = createMortarJetConeGeometry(THREE, 10);
			const aLaunchPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aTiming = new Float32Array(shellCount * 2);
			for (let i = 0; i < shellCount; i++) {
				const sh = SHELL_SCHEDULE[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				aLaunchPos.set(sh.launchPos, i * 3);
				aTiming[i * 2 + 0] = sh.launchTime;
				aTiming[i * 2 + 1] = sh.palette;
			}
			g.setAttribute("aLaunchPos", new THREE.InstancedBufferAttribute(aLaunchPos, 3));
			g.setAttribute("aTiming", new THREE.InstancedBufferAttribute(aTiming, 2));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				side: THREE.DoubleSide,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aLaunchPos;
        attribute vec2 aTiming;
        varying vec2 vUv;
        varying float vEnv;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aTiming.x;
          float dur = 0.34;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          float h = mix(1.35, 6.8, 1.0 - pow(1.0 - life, 2.2));
          float w = mix(0.55, 1.38, life) * (1.0 - life * 0.42);
          vec3 local = vec3(position.x * w, position.y * h, position.z * w);
          vec3 wp = vec3(aLaunchPos.x * uLaunchSpread, uGroundY + 0.03, aLaunchPos.z * uLaunchSpread) + local;
          vec3 wNorm = normalize(mat3(modelMatrix) * normal);
          vec3 vDir = normalize(cameraPosition - (modelMatrix * vec4(wp, 1.0)).xyz);
          vEnv = pow(abs(dot(wNorm, vDir)), 0.7) * pow(1.0 - life, 1.35) * uMasterFade;
          vPalCol = getPaletteColor(aTiming.y);
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vEnv;
        varying vec3 vPalCol;
        void main() {
          float vertical = sm(0.0, 0.14, vUv.y) * (1.0 - sm(0.22, 1.0, vUv.y));
          float alpha = vertical * vEnv;
          if (alpha < 0.004) discard;
          vec3 col = mix(vPalCol, vec3(1.0, 0.96, 0.82), sm(0.0, 0.48, 1.0 - vUv.y));
          float emitMul = mix(1.65, 1.12, uEmissionPass);
          gl_FragColor = vec4(col * alpha * emitMul, clamp(alpha, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("mortar-muzzle-jet", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				groundOnly: true,
				minT: 0,
				maxT: SHELL_SCHEDULE[shellCount - 1].launchTime + .36,
				birthSteps: buildLaunchSteps(1)
			});
			m.renderOrder = 4;
		}
		{
			const perShell = 28;
			const total = shellCount * perShell;
			const g = createPinpointTriangleGeometry(THREE);
			const aOrigin = new Float32Array(total * 3);
			const aShellRank = new Float32Array(total);
			const aVel = new Float32Array(total * 3);
			const aMeta = new Float32Array(total * 4);
			let k = 0;
			for (let s = 0; s < shellCount; s++) {
				const sh = SHELL_SCHEDULE[s];
				for (let i = 0; i < perShell; i++) {
					const ang = rand() * Math.PI * 2;
					const spread = 1.8 + rand() * 5.2;
					const up = 6.2 + rand() * 9.5;
					aOrigin.set(sh.launchPos, k * 3);
					aVel[k * 3 + 0] = Math.cos(ang) * spread;
					aVel[k * 3 + 1] = up;
					aVel[k * 3 + 2] = Math.sin(ang) * spread;
					aMeta[k * 4 + 0] = sh.launchTime + rand() * .04;
					aMeta[k * 4 + 1] = .36 + rand() * .36;
					aMeta[k * 4 + 2] = .075 + rand() * .095;
					aMeta[k * 4 + 3] = rand() < .65 ? 2 : sh.palette;
					aShellRank[k] = SHELL_RANK_BY_ID[sh.id];
					k++;
				}
			}
			g.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 3));
			g.setAttribute("aVel", new THREE.InstancedBufferAttribute(aVel, 3));
			g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = total;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aOrigin;
        attribute vec3 aVel;
        attribute vec4 aMeta;
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float dur = aMeta.y;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          vFade = pow(1.0 - life, 1.35) * uMasterFade;
          vPalCol = getPaletteColor(aMeta.w);
          vec3 orig = vec3(aOrigin.x * uLaunchSpread, uGroundY + 0.08, aOrigin.z * uLaunchSpread);
          vec3 pNow, velNow;
          evalStarPosAndVel(orig, aVel, 1.65, 11.5, age, pNow, velNow);
          float speedLen = length(velNow) * 0.032;
          vec3 forward = speedLen > 0.0005 ? normalize(mat3(modelMatrix) * velNow) : vec3(0.0, 1.0, 0.0);
          vec3 wpCenter = (modelMatrix * vec4(pNow, 1.0)).xyz;
          vec3 viewDir = normalize(cameraPosition - wpCenter);
          vec3 right = cross(forward, viewDir);
          float rLen = length(right);
          right = rLen > 0.001 ? right / rLen : vec3(1.0, 0.0, 0.0);
          float w = aMeta.z * (1.0 - life * 0.55);
          float l = max(w * 2.2, speedLen * 1.45);
          vec3 wp = wpCenter + right * (position.x * w) + forward * (position.y * l * 0.5);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vPalCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float d2 = p.x * p.x * 2.25 + p.y * p.y;
          if (d2 > 1.0) discard;
          float core = exp(-d2 * 5.2);
          float a = core * vFade;
          vec3 col = mix(vPalCol, vec3(1.0, 0.97, 0.88), sm(0.35, 0.95, core));
          float emitMul = mix(1.65, 1.19, uEmissionPass);
          gl_FragColor = vec4(col * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("mortar-launch-sparks", new THREE.Mesh(g, mat), {
				maxInstances: total,
				scalableByDensity: true,
				groundOnly: true,
				minT: 0,
				maxT: SHELL_SCHEDULE[shellCount - 1].launchTime + .78,
				birthSteps: buildLaunchSteps(perShell)
			});
			m.renderOrder = 6;
		}
		{
			const g = createBillboardQuadGeometry(THREE);
			const aLaunchPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aBurstPos = new Float32Array(shellCount * 3);
			const aCurve = new Float32Array(shellCount * 3);
			const aTiming = new Float32Array(shellCount * 3);
			let maxFlightEnd = 0;
			for (let i = 0; i < shellCount; i++) {
				const sh = SHELL_SCHEDULE[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				maxFlightEnd = Math.max(maxFlightEnd, sh.launchTime + sh.flightDur);
				aLaunchPos.set(sh.launchPos, i * 3);
				aBurstPos.set(sh.burstPos, i * 3);
				aCurve.set(sh.curveOffset, i * 3);
				aTiming[i * 3 + 0] = sh.launchTime;
				aTiming[i * 3 + 1] = sh.flightDur;
				aTiming[i * 3 + 2] = sh.palette;
			}
			g.setAttribute("aLaunchPos", new THREE.InstancedBufferAttribute(aLaunchPos, 3));
			g.setAttribute("aBurstPos", new THREE.InstancedBufferAttribute(aBurstPos, 3));
			g.setAttribute("aCurve", new THREE.InstancedBufferAttribute(aCurve, 3));
			g.setAttribute("aTiming", new THREE.InstancedBufferAttribute(aTiming, 3));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aLaunchPos;
        attribute vec3 aBurstPos;
        attribute vec3 aCurve;
        attribute vec3 aTiming;
        varying vec2 vUv;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aTiming.x;
          float dur = aTiming.y;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float uVal = age / dur;
          vPalCol = getPaletteColor(aTiming.z);
          vec3 p, v;
          evalRocketPosAndVel(aLaunchPos, aBurstPos, aCurve, uVal, p, v);
          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float size = mix(0.50, 0.72, sm(0.75, 1.0, uVal));
          vec3 wp = wpCenter + (camRight * position.x + camUp * position.y) * size;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying vec3 vPalCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float core = exp(-r2 * 14.0);
          float halo = exp(-r2 * 3.2) * 0.72;
          vec2 ap = abs(p);
          float star = exp(-ap.x * 14.0 - ap.y * 2.4) * 0.52
                     + exp(-ap.y * 14.0 - ap.x * 2.4) * 0.52;
          float a = (core + halo + star) * uMasterFade;
          vec3 col = mix(vPalCol, vec3(1.0, 0.99, 0.95), clamp(core * 1.25 + star * 0.5, 0.0, 1.0));
          float emitMul = mix(1.95, 1.66, uEmissionPass);
          gl_FragColor = vec4(col * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("rocket-comet-heads", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				minT: 0,
				maxT: maxFlightEnd + .02,
				birthSteps: buildLaunchSteps(1)
			});
			m.renderOrder = 9;
		}
		{
			const g = createRibbonStripGeometry(THREE, 10);
			const aLaunchPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aBurstPos = new Float32Array(shellCount * 3);
			const aCurve = new Float32Array(shellCount * 3);
			const aTiming = new Float32Array(shellCount * 3);
			let maxEnd = 0;
			for (let i = 0; i < shellCount; i++) {
				const sh = SHELL_SCHEDULE[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				maxEnd = Math.max(maxEnd, sh.launchTime + sh.flightDur + .46);
				aLaunchPos.set(sh.launchPos, i * 3);
				aBurstPos.set(sh.burstPos, i * 3);
				aCurve.set(sh.curveOffset, i * 3);
				aTiming[i * 3 + 0] = sh.launchTime;
				aTiming[i * 3 + 1] = sh.flightDur;
				aTiming[i * 3 + 2] = sh.palette;
			}
			g.setAttribute("aLaunchPos", new THREE.InstancedBufferAttribute(aLaunchPos, 3));
			g.setAttribute("aBurstPos", new THREE.InstancedBufferAttribute(aBurstPos, 3));
			g.setAttribute("aCurve", new THREE.InstancedBufferAttribute(aCurve, 3));
			g.setAttribute("aTiming", new THREE.InstancedBufferAttribute(aTiming, 3));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aLaunchPos;
        attribute vec3 aBurstPos;
        attribute vec3 aCurve;
        attribute vec3 aTiming;
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aTiming.x;
          float dur = aTiming.y;
          float linger = 0.45;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur + linger) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vPalCol = getPaletteColor(aTiming.z);
          float headU = min(1.0, age / dur);
          float tailU = max(0.0, (age - dur * 0.72) / dur);
          if (age > dur) {
            tailU = mix(tailU, 1.0, sm(0.0, linger, age - dur));
          }
          float sampleU = mix(tailU, headU, position.x);
          vec3 p, tang;
          evalRocketPosAndVel(aLaunchPos, aBurstPos, aCurve, sampleU, p, tang);

          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 wTang = normalize(mat3(modelMatrix) * (tang + vec3(0.0, 0.001, 0.0)));
          vec3 viewDir = normalize(cameraPosition - wpCenter);
          vec3 side = cross(wTang, viewDir);
          float sLen = length(side);
          side = sLen > 0.001 ? side / sLen : vec3(1.0, 0.0, 0.0);

          float postFade = age > dur ? (1.0 - sm(0.0, linger, age - dur)) : 1.0;
          vFade = postFade * sm(0.0, 0.06, headU - tailU) * uMasterFade;
          float width = mix(0.055, 0.225, pow(position.x, 1.35)) * (0.48 + 0.52 * postFade);
          vec3 wp = wpCenter + side * (position.y * width);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vPalCol;
        void main() {
          if (vFade <= 0.002) discard;
          float across = abs(vUv.y * 2.0 - 1.0);
          float ac2 = across * across;
          float core = exp(-ac2 * 9.5);
          float edgeGlow = exp(-ac2 * 2.4) * 0.62;
          float along = pow(vUv.x, 1.2) * (1.0 - sm(0.95, 1.0, vUv.x) * 0.12);
          float shimmer = 0.88 + 0.12 * sin(vUv.x * 38.0 - uTime * 22.0);
          float a = (core + edgeGlow) * along * vFade * shimmer;
          vec3 warmTip = mix(vPalCol, vec3(1.0, 0.99, 0.95), sm(0.38, 1.0, vUv.x) * sm(0.22, 0.88, core));
          float emitMul = mix(1.95, 1.60, uEmissionPass);
          gl_FragColor = vec4(warmTip * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("rocket-ascent-trails", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				minT: 0,
				maxT: maxEnd,
				birthSteps: buildLaunchSteps(1)
			});
			m.renderOrder = 8;
		}
		{
			const g = createRibbonStripGeometry(THREE, 10);
			const aLaunchPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aBurstPos = new Float32Array(shellCount * 3);
			const aCurve = new Float32Array(shellCount * 3);
			const aTiming = new Float32Array(shellCount * 4);
			let maxEnd = 0;
			for (let i = 0; i < shellCount; i++) {
				const sh = SHELL_SCHEDULE[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				maxEnd = Math.max(maxEnd, sh.launchTime + sh.flightDur + .9);
				aLaunchPos.set(sh.launchPos, i * 3);
				aBurstPos.set(sh.burstPos, i * 3);
				aCurve.set(sh.curveOffset, i * 3);
				aTiming[i * 4 + 0] = sh.launchTime;
				aTiming[i * 4 + 1] = sh.flightDur;
				aTiming[i * 4 + 2] = sh.palette;
				aTiming[i * 4 + 3] = rand() * 6.283;
			}
			g.setAttribute("aLaunchPos", new THREE.InstancedBufferAttribute(aLaunchPos, 3));
			g.setAttribute("aBurstPos", new THREE.InstancedBufferAttribute(aBurstPos, 3));
			g.setAttribute("aCurve", new THREE.InstancedBufferAttribute(aCurve, 3));
			g.setAttribute("aTiming", new THREE.InstancedBufferAttribute(aTiming, 4));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				needsNoise: true,
				blending: THREE.NormalBlending,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aLaunchPos;
        attribute vec3 aBurstPos;
        attribute vec3 aCurve;
        attribute vec4 aTiming;
        varying vec2 vUv;
        varying float vAgeFade;
        varying float vSeed;
        varying vec3 vSmokeCol;
        void main() {
          vUv = uv;
          float age = uTime - aTiming.x;
          float dur = aTiming.y;
          float linger = 0.88;
          vSeed = aTiming.w;
          if (aShellRank >= uFireworkCount || age < 0.02 || age > dur + linger || uEmissionPass > 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float headU = min(1.0, age / dur);
          float sampleU = position.x * headU;
          float localAge = max(0.0, age - sampleU * dur);
          float smokeAge = clamp(localAge / 0.95, 0.0, 1.0);
          float postFade = age > dur ? (1.0 - sm(0.0, linger, age - dur)) : 1.0;
          vAgeFade = (1.0 - sm(0.28, 1.0, smokeAge)) * postFade * uMasterFade;
          vec3 pal = getPaletteColor(aTiming.z);
          vSmokeCol = mix(vec3(0.20, 0.27, 0.42), pal * 0.55 + vec3(0.30), (1.0 - smokeAge) * 0.52);

          vec3 p, tang;
          evalRocketPosAndVel(aLaunchPos, aBurstPos, aCurve, sampleU, p, tang);
          p.y += localAge * 0.42;
          p.x += sin(aTiming.w + sampleU * 9.0 + localAge * 1.8) * 0.24 * localAge;
          p.z += cos(aTiming.w * 1.3 + sampleU * 7.0 + localAge * 1.5) * 0.20 * localAge;

          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 wTang = normalize(mat3(modelMatrix) * (tang + vec3(0.0, 0.001, 0.0)));
          vec3 viewDir = normalize(cameraPosition - wpCenter);
          vec3 side = cross(wTang, viewDir);
          float sLen = length(side);
          side = sLen > 0.001 ? side / sLen : vec3(1.0, 0.0, 0.0);

          float width = mix(0.14, 0.62, sm(0.0, 1.0, smokeAge)) * sm(0.0, 0.08, headU);
          vec3 wp = wpCenter + side * (position.y * width);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vAgeFade;
        varying float vSeed;
        varying vec3 vSmokeCol;
        void main() {
          if (vAgeFade <= 0.003) discard;
          float across = abs(vUv.y * 2.0 - 1.0);
          float oma = max(0.0, 1.0 - across);
          // Single-tap dual-channel texture noise (replaces 4 bilinear taps!)
          vec2 nrg = texture2D(uNoiseTex, (vec2(vUv.x * 6.5 - uTime * 0.35 + vSeed, vUv.y * 2.4 + vSeed * 0.5)) * (1.0 / 32.0)).rg;
          float n = nrg.r * 0.65 + nrg.g * 0.35;
          float wisp = oma * oma * sm(0.16, 0.86, n + oma * 0.35);
          float ends = sm(0.0, 0.08, vUv.x) * (1.0 - sm(0.90, 1.0, vUv.x));
          float alpha = wisp * ends * vAgeFade * 0.19;
          if (alpha < 0.003) discard;
          gl_FragColor = vec4(vSmokeCol, alpha);
        }
      `
			});
			const m = registerManagedMesh("rocket-trail-smoke", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				nonEmissive: true,
				minT: .01,
				maxT: maxEnd,
				birthSteps: buildLaunchSteps(1)
			});
			m.renderOrder = 2;
		}
		const shellsByBurst = [...SHELL_SCHEDULE].sort((a, b) => a.launchTime + a.flightDur - (b.launchTime + b.flightDur));
		const minBurstT = shellsByBurst[0].launchTime + shellsByBurst[0].flightDur;
		const burstSteps1 = shellsByBurst.map((sh, i) => [sh.launchTime + sh.flightDur, i + 1]);
		{
			const g = createHexBillboardGeometry(THREE);
			const aBurstPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aMeta = new Float32Array(shellCount * 4);
			for (let i = 0; i < shellCount; i++) {
				const sh = shellsByBurst[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				aBurstPos.set(sh.burstPos, i * 3);
				aMeta[i * 4 + 0] = sh.launchTime + sh.flightDur;
				aMeta[i * 4 + 1] = sh.burstDur;
				aMeta[i * 4 + 2] = sh.radius;
				aMeta[i * 4 + 3] = sh.palette;
			}
			g.setAttribute("aBurstPos", new THREE.InstancedBufferAttribute(aBurstPos, 3));
			g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aBurstPos;
        attribute vec4 aMeta;
        varying vec2 vUv;
        varying float vPunchEnv;
        varying float vHeartEnv;
        varying float vPalIdx;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float maxT = aMeta.y * 0.85;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > maxT) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / maxT;
          float punchT = clamp(age / 0.28, 0.0, 1.0);
          vPunchEnv = pow(1.0 - punchT, 2.4) * 1.35 * uMasterFade;
          vHeartEnv = pow(1.0 - life, 1.28) * uMasterFade;
          vPalIdx = aMeta.w;
          vPalCol = getPaletteColor(aMeta.w);
          vec3 bp = vec3(aBurstPos.x * uLaunchSpread, uGroundY + aBurstPos.y, aBurstPos.z * uLaunchSpread);
          vec3 wpCenter = (modelMatrix * vec4(bp, 1.0)).xyz;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float sz = aMeta.z * uBurstSize * mix(0.55, 0.88, 1.0 - pow(1.0 - life, 2.2));
          vec3 wp = wpCenter + (camRight * position.x + camUp * position.y) * sz;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vPunchEnv;
        varying float vHeartEnv;
        varying float vPalIdx;
        varying vec3 vPalCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float punchCore = exp(-r2 * 12.0) * vPunchEnv;
          float ang = atan(p.y, p.x);
          float rayMod = 0.80 + 0.20 * sin(ang * 14.0 + vPalIdx * 2.0);
          float innerWhite = exp(-r2 * 8.2) * vHeartEnv * 0.78 * rayMod;
          float coloredHeart = exp(-r2 * 2.9) * vHeartEnv * 0.68;
          float a = punchCore + innerWhite + coloredHeart;
          vec3 col = mix(vPalCol, vec3(1.0, 0.99, 0.98), clamp(punchCore * 0.72 + innerWhite * 0.30, 0.0, 0.68));
          float emitMul = mix(1.46, 1.05, uEmissionPass);
          gl_FragColor = vec4(col * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("burst-ignition-flash", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				minT: minBurstT,
				maxT: 5,
				birthSteps: burstSteps1
			});
			m.renderOrder = 12;
		}
		{
			const g = createBillboardQuadGeometry(THREE);
			const aBurstPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aMeta = new Float32Array(shellCount * 4);
			let maxFlareEnd = 0;
			for (let i = 0; i < shellCount; i++) {
				const sh = shellsByBurst[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				const bt = sh.launchTime + sh.flightDur;
				maxFlareEnd = Math.max(maxFlareEnd, bt + .44);
				aBurstPos.set(sh.burstPos, i * 3);
				aMeta[i * 4 + 0] = bt;
				aMeta[i * 4 + 1] = sh.radius;
				aMeta[i * 4 + 2] = sh.palette;
				aMeta[i * 4 + 3] = (rand() - .5) * .35;
			}
			g.setAttribute("aBurstPos", new THREE.InstancedBufferAttribute(aBurstPos, 3));
			g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aBurstPos;
        attribute vec4 aMeta;
        varying vec2 vUv;
        varying float vEnv;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float dur = 0.42;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          float oml = 1.0 - life;
          vEnv = oml * oml * uMasterFade;
          vPalCol = getPaletteColor(aMeta.z);
          vec3 bp = vec3(aBurstPos.x * uLaunchSpread, uGroundY + aBurstPos.y, aBurstPos.z * uLaunchSpread);
          vec3 wpCenter = (modelMatrix * vec4(bp, 1.0)).xyz;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float c = cos(aMeta.w), s = sin(aMeta.w);
          vec2 rot = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
          float sz = aMeta.y * uBurstSize * mix(1.22, 0.34, sm(0.0, 1.0, life));
          vec3 wp = wpCenter + (camRight * rot.x + camUp * rot.y) * sz;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vEnv;
        varying vec3 vPalCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          if (dot(p, p) > 1.0) discard;
          vec2 ap = abs(p);
          float hRay = exp(-ap.y * 34.0 - ap.x * 2.1);
          float vRay = exp(-ap.x * 34.0 - ap.y * 3.2) * 0.72;
          vec2 ad = abs(vec2(p.x - p.y, p.x + p.y)) * 0.70710678;
          float diag = (exp(-ad.y * 42.0 - ad.x * 4.2) + exp(-ad.x * 42.0 - ad.y * 4.2)) * 0.45;
          float star = (hRay + vRay + diag) * vEnv;
          if (star < 0.004) discard;
          vec3 col = mix(vPalCol, vec3(1.0), clamp(star * 0.95, 0.0, 0.95));
          float emitMul = mix(1.50, 1.05, uEmissionPass);
          gl_FragColor = vec4(col * star * emitMul, clamp(star, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("burst-anamorphic-flare", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				minT: minBurstT,
				maxT: maxFlareEnd,
				birthSteps: burstSteps1
			});
			m.renderOrder = 13;
		}
		{
			const g = createBillboardQuadGeometry(THREE);
			const aBurstPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aMeta = new Float32Array(shellCount * 4);
			let maxShockEnd = 0;
			for (let i = 0; i < shellCount; i++) {
				const sh = shellsByBurst[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				const bt = sh.launchTime + sh.flightDur;
				maxShockEnd = Math.max(maxShockEnd, bt + .28);
				aBurstPos.set(sh.burstPos, i * 3);
				aMeta[i * 4 + 0] = bt;
				aMeta[i * 4 + 1] = sh.radius;
				aMeta[i * 4 + 2] = sh.palette;
				aMeta[i * 4 + 3] = rand() * 6.283;
			}
			g.setAttribute("aBurstPos", new THREE.InstancedBufferAttribute(aBurstPos, 3));
			g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				needsNoise: true,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aBurstPos;
        attribute vec4 aMeta;
        varying vec2 vUv;
        varying float vLife;
        varying float vFade;
        varying float vSeed;
        varying vec3 vCol;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float dur = 0.26;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vLife = age / dur;
          vFade = pow(1.0 - vLife, 2.15) * 0.28 * uMasterFade;
          vSeed = aMeta.w;
          vec3 pal = getPaletteColor(aMeta.z);
          vCol = mix(pal, vec3(1.0), 0.28 * (1.0 - vLife));
          vec3 bp = vec3(aBurstPos.x * uLaunchSpread, uGroundY + aBurstPos.y, aBurstPos.z * uLaunchSpread);
          vec3 wpCenter = (modelMatrix * vec4(bp, 1.0)).xyz;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float sz = aMeta.y * uBurstSize * mix(0.18, 0.76, 1.0 - pow(1.0 - vLife, 2.4));
          vec3 wp = wpCenter + (camRight * position.x + camUp * position.y) * sz;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vLife;
        varying float vFade;
        varying float vSeed;
        varying vec3 vCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float r = sqrt(r2);
          float n = vnoise2(vUv * 4.5 + vec2(vSeed, vLife * 1.4));
          float ringR = mix(0.24, 0.76, 1.0 - pow(1.0 - vLife, 1.8));
          float invThick = 1.0 / mix(0.18, 0.14, vLife);
          float dr = (r - ringR) * invThick;
          float band = exp(-dr * dr) * sm(0.28, 0.85, n);
          float outerSoft = pow(max(0.0, 1.0 - r), 1.6);
          float a = band * outerSoft * vFade;
          float emitMul = mix(1.0, 0.35, uEmissionPass);
          gl_FragColor = vec4(vCol * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("burst-shock-ring", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				minT: minBurstT,
				maxT: maxShockEnd,
				birthSteps: burstSteps1
			});
			m.renderOrder = 5;
		}
		{
			const rayMat = makeMat({
				shared: true,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aOrigin;
        attribute vec3 aVel;
        attribute vec4 aTiming;
        attribute vec4 aStyle;
        varying vec2 vUv;
        varying float vFade;
        varying float vLife;
        varying float vPhase;
        varying vec3 vVividBody;
        varying vec3 vWarmTail;
        void main() {
          vUv = uv;
          float age = uTime - aTiming.x;
          float dur = aTiming.y;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vLife = age / dur;
          vPhase = aStyle.z;
          float strobe = mix(1.0, 0.56 + 0.44 * sin(uTime * 34.0 + vPhase * 5.0), sm(0.56, 0.95, vLife));
          float baseFade = sm(0.0, 0.03, vLife) * (1.0 - sm(0.60, 1.0, vLife)) * strobe * uMasterFade;
          if (baseFade < 0.004) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          vec3 dirUnit = normalize(aVel + vec3(0.0001));
          float startJitter = (0.26 + 0.42 * fract(sin(aStyle.z * 91.7) * 43758.5)) * uBurstSize;
          vec3 orig = vec3(aOrigin.x * uLaunchSpread, uGroundY + aOrigin.y, aOrigin.z * uLaunchSpread) + dirUnit * startJitter;
          vec3 vel = aVel * uBurstSize;
          float drag = aTiming.z;
          float grav = aStyle.w > 1.5 ? 4.4 : 3.7;

          float trailDt = min(age, aTiming.w * (1.0 - sm(0.76, 1.0, vLife) * 0.42));
          float sampleAge = max(0.0, age - (1.0 - position.x) * trailDt);
          vec3 p, tang;
          evalStarPosAndVel(orig, vel, drag, grav, sampleAge, p, tang);

          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          float gMask = mix(1.0, sm(uGroundY + 0.25, uGroundY + 1.50, wpCenter.y), uUseGround);
          vFade = baseFade * gMask;

          float tLen = length(tang);
          vec3 wTang = tLen > 0.0005 ? normalize(mat3(modelMatrix) * (tang / tLen)) : normalize(mat3(modelMatrix) * vel);
          vec3 viewDir = normalize(cameraPosition - wpCenter);
          vec3 side = cross(wTang, viewDir);
          float sLen = length(side);
          side = sLen > 0.001 ? side / sLen : normalize(cross(wTang, vec3(0.0, 1.0, 0.01)));

          float headBulb = 1.0 + 0.62 * sm(0.84, 1.0, position.x);
          float taper = mix(0.18, 1.0, pow(position.x, 0.80)) * headBulb;
          float lifeThin = 1.0 - sm(0.58, 1.0, vLife) * 0.45;
          float width = aStyle.y * uBurstSize * taper * lifeThin;

          vec3 pal = getPaletteColor(aStyle.x);
          vVividBody = pow(max(pal, vec3(0.0)), vec3(1.14)) * 1.32;
          vWarmTail = vVividBody * vec3(0.92, 0.72, 1.04);

          vec3 wp = wpCenter + side * (position.y * width);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vFade;
        varying float vLife;
        varying float vPhase;
        varying vec3 vVividBody;
        varying vec3 vWarmTail;
        void main() {
          if (vFade <= 0.003) discard;
          float across = abs(vUv.y * 2.0 - 1.0);
          float inv = max(0.0, 1.0 - across * across);
          float inv2 = inv * inv;
          float inv4 = inv2 * inv2;
          // Zero-exp algebraic Gaussian profiles matching exp(-10.5*ac2) and 0.52*exp(-2.4*ac2)
          float needleCore = inv4 * inv4 * inv2;
          float softEdge = inv2 * 0.52;

          float bead = 0.78 + 0.22 * sin(vUv.x * 28.0 + vPhase - uTime * 16.0);
          float headFlash = sm(0.82, 1.0, vUv.x) * (1.0 - vLife * 0.35);
          float alongMask = vUv.x * sm(0.0, 0.16, vUv.x) * (1.0 - sm(0.97, 1.0, vUv.x) * 0.22);

          vec3 bodyCol = mix(vWarmTail, vVividBody, sm(0.05, 0.65, vUv.x));
          vec3 tipCol = mix(bodyCol, vec3(1.0, 0.99, 0.97), clamp(headFlash * 0.50 + needleCore * 0.16 * (1.0 - vLife * 0.42), 0.0, 0.60));

          float intensity = (needleCore + softEdge) * alongMask * bead * vFade;
          float emitMul = mix(1.38, 0.62 + 0.38 * headFlash, uEmissionPass);
          gl_FragColor = vec4(tipCol * intensity * emitMul, clamp(intensity, 0.0, 1.0));
        }
      `
			});
			for (const wr of WAVE_RANGES) {
				const waveShells = SHELL_SCHEDULE.slice(wr.start, wr.end).sort((a, b) => a.launchTime + a.flightDur - (b.launchTime + b.flightDur));
				let totalRays = 0;
				for (const sh of waveShells) totalRays += sh.rays;
				const g = createRibbonStripGeometry(THREE, 4);
				const aOrigin = new Float32Array(totalRays * 3);
				const aShellRank = new Float32Array(totalRays);
				const aVel = new Float32Array(totalRays * 3);
				const aTiming = new Float32Array(totalRays * 4);
				const aStyle = new Float32Array(totalRays * 4);
				const birthSteps = [];
				let minT = Infinity, maxT = 0, k = 0;
				for (const sh of waveShells) {
					const burstTime = sh.launchTime + sh.flightDur;
					const isCobalt = sh.archetype === "cobalt-needle";
					const isWillow = sh.archetype === "willow";
					const isPastel = sh.archetype === "pastel-crown";
					minT = Math.min(minT, burstTime);
					for (let i = 0; i < sh.rays; i++) {
						const dir = fibDirection(i, sh.rays, rand, isCobalt ? .09 : .16);
						const tierRand = rand();
						const speedMult = isCobalt ? .78 + tierRand * .32 : .48 + Math.pow(tierRand, .62) * .64;
						const drag = isCobalt ? 2.4 : isWillow ? 1.82 : 2.1;
						const v0 = sh.radius * drag * speedMult;
						const maxDur = Math.max(.65, 4.98 - burstTime);
						const dur = Math.min(maxDur, sh.burstDur * (.78 + rand() * .3));
						const bTime = burstTime + rand() * .02;
						maxT = Math.max(maxT, bTime + dur);
						aOrigin.set(sh.burstPos, k * 3);
						aVel[k * 3 + 0] = dir[0] * v0;
						aVel[k * 3 + 1] = dir[1] * v0;
						aVel[k * 3 + 2] = dir[2] * v0;
						aTiming[k * 4 + 0] = bTime;
						aTiming[k * 4 + 1] = dur;
						aTiming[k * 4 + 2] = drag * (.94 + rand() * .12);
						aTiming[k * 4 + 3] = isCobalt ? .64 + rand() * .22 : .76 + rand() * .3;
						aStyle[k * 4 + 0] = sh.palette;
						aStyle[k * 4 + 1] = (isCobalt ? .062 : isPastel ? .078 : .088) * (.75 + rand() * .5);
						aStyle[k * 4 + 2] = rand() * 6.283;
						aStyle[k * 4 + 3] = isCobalt ? 1 : isWillow ? 2 : 0;
						aShellRank[k] = SHELL_RANK_BY_ID[sh.id];
						k++;
					}
					birthSteps.push([burstTime, k]);
				}
				g.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 3));
				g.setAttribute("aVel", new THREE.InstancedBufferAttribute(aVel, 3));
				g.setAttribute("aTiming", new THREE.InstancedBufferAttribute(aTiming, 4));
				g.setAttribute("aStyle", new THREE.InstancedBufferAttribute(aStyle, 4));
				g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
				g.instanceCount = totalRays;
				const m = registerManagedMesh("chrysanthemum-rays", new THREE.Mesh(g, rayMat), {
					maxInstances: totalRays,
					scalableByDensity: true,
					ownMaterial: false,
					minT,
					maxT: maxT + .02,
					birthSteps
				});
				m.renderOrder = 10;
			}
		}
		{
			const willowMat = makeMat({
				shared: true,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aOrigin;
        attribute vec3 aVel;
        attribute vec4 aTiming;
        attribute vec3 aStyle;
        varying vec2 vUv;
        varying float vFade;
        varying float vPhase;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aTiming.x;
          float dur = aTiming.y;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          vPhase = aStyle.z;
          float baseFade = sm(0.0, 0.04, life) * (1.0 - sm(0.62, 1.0, life)) * uMasterFade;
          if (baseFade < 0.004) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vec3 orig = vec3(aOrigin.x * uLaunchSpread, uGroundY + aOrigin.y, aOrigin.z * uLaunchSpread);
          vec3 vel = aVel * uBurstSize;
          float trailDt = min(age, aTiming.w * (1.0 - sm(0.72, 1.0, life) * 0.35));
          float sampleAge = max(0.0, age - (1.0 - position.x) * trailDt);
          vec3 p, tang;
          evalStarPosAndVel(orig, vel, aTiming.z, 5.6, sampleAge, p, tang);

          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          float gMask = mix(1.0, sm(uGroundY + 0.55, uGroundY + 2.40, wpCenter.y), uUseGround);
          vFade = baseFade * gMask;
          vPalCol = getPaletteColor(aStyle.x) * 1.15;

          float tLen = length(tang);
          vec3 wTang = tLen > 0.0005 ? normalize(mat3(modelMatrix) * (tang / tLen)) : vec3(0.0, -1.0, 0.0);
          vec3 viewDir = normalize(cameraPosition - wpCenter);
          vec3 side = cross(wTang, viewDir);
          float sLen = length(side);
          side = sLen > 0.001 ? side / sLen : vec3(1.0, 0.0, 0.0);

          float taper = mix(0.20, 1.05, pow(position.x, 0.72));
          float width = aStyle.y * uBurstSize * taper * (1.0 - sm(0.65, 1.0, life) * 0.42);
          vec3 wp = wpCenter + side * (position.y * width);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vFade;
        varying float vPhase;
        varying vec3 vPalCol;
        void main() {
          if (vFade <= 0.003) discard;
          float across = abs(vUv.y * 2.0 - 1.0);
          float inv = max(0.0, 1.0 - across * across);
          float inv2 = inv * inv;
          float inv4 = inv2 * inv2;
          float core = inv4 * inv4 * inv;
          float halo = inv2 * 0.48;
          float glitter = 0.76 + 0.24 * sin(vUv.x * 42.0 - uTime * 24.0 + vPhase * 3.0);
          vec3 emberTail = vec3(1.0, 0.44, 0.0);
          vec3 col = mix(emberTail, mix(vPalCol, vec3(1.0, 0.98, 0.86), sm(0.84, 1.0, vUv.x) * 0.55), sm(0.12, 0.80, vUv.x));
          float a = (core + halo) * vUv.x * glitter * vFade;
          float emitMul = mix(1.42, 0.70, uEmissionPass);
          gl_FragColor = vec4(col * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			for (const wr of WAVE_RANGES) {
				const waveShells = SHELL_SCHEDULE.slice(wr.start, wr.end).filter((s) => s.willow > 0).sort((a, b) => a.launchTime + a.flightDur - (b.launchTime + b.flightDur));
				let totalWillow = 0;
				for (const sh of waveShells) totalWillow += sh.willow;
				if (totalWillow === 0) continue;
				const g = createRibbonStripGeometry(THREE, 5);
				const aOrigin = new Float32Array(totalWillow * 3);
				const aShellRank = new Float32Array(totalWillow);
				const aVel = new Float32Array(totalWillow * 3);
				const aTiming = new Float32Array(totalWillow * 4);
				const aStyle = new Float32Array(totalWillow * 3);
				const birthSteps = [];
				let minT = Infinity, maxT = 0, k = 0;
				for (const sh of waveShells) {
					const burstTime = sh.launchTime + sh.flightDur;
					minT = Math.min(minT, burstTime);
					for (let i = 0; i < sh.willow; i++) {
						const dir = fibDirection(i, sh.willow, rand, .2);
						const drag = 1.44 + rand() * .28;
						const speedMult = .68 + rand() * .44;
						const v0 = sh.radius * drag * speedMult;
						const maxDur = Math.max(.75, 4.98 - burstTime);
						const dur = Math.min(maxDur, (sh.burstDur + .42) * (.82 + rand() * .24));
						const bTime = burstTime + rand() * .025;
						maxT = Math.max(maxT, bTime + dur);
						aOrigin.set(sh.burstPos, k * 3);
						aVel[k * 3 + 0] = dir[0] * v0;
						aVel[k * 3 + 1] = dir[1] * v0;
						aVel[k * 3 + 2] = dir[2] * v0;
						aTiming[k * 4 + 0] = bTime;
						aTiming[k * 4 + 1] = dur;
						aTiming[k * 4 + 2] = drag;
						aTiming[k * 4 + 3] = .86 + rand() * .3;
						aStyle[k * 3 + 0] = sh.archetype === "willow" ? 2 : sh.palette;
						aStyle[k * 3 + 1] = .068 + rand() * .036;
						aStyle[k * 3 + 2] = rand() * 6.283;
						aShellRank[k] = SHELL_RANK_BY_ID[sh.id];
						k++;
					}
					birthSteps.push([burstTime, k]);
				}
				g.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 3));
				g.setAttribute("aVel", new THREE.InstancedBufferAttribute(aVel, 3));
				g.setAttribute("aTiming", new THREE.InstancedBufferAttribute(aTiming, 4));
				g.setAttribute("aStyle", new THREE.InstancedBufferAttribute(aStyle, 3));
				g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
				g.instanceCount = totalWillow;
				const m = registerManagedMesh("willow-droop-filaments", new THREE.Mesh(g, willowMat), {
					maxInstances: totalWillow,
					scalableByDensity: true,
					ownMaterial: false,
					minT,
					maxT: maxT + .02,
					birthSteps
				});
				m.renderOrder = 10;
			}
		}
		{
			const pistilMat = makeMat({
				shared: true,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aOrigin;
        attribute vec3 aVel;
        attribute vec3 aTiming;
        attribute vec3 aStyle;
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aTiming.x;
          float dur = aTiming.y;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          float twinkle = 0.78 + 0.22 * sin(uTime * 28.0 + aStyle.z * 4.0);
          vFade = sm(0.0, 0.03, life) * (1.0 - sm(0.55, 1.0, life)) * twinkle * uMasterFade;
          if (vFade < 0.004) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vPalCol = getPaletteColor(aStyle.x) * 1.15;

          vec3 orig = vec3(aOrigin.x * uLaunchSpread, uGroundY + aOrigin.y, aOrigin.z * uLaunchSpread);
          vec3 vel = aVel * uBurstSize;
          float trailDt = min(age, 0.34);
          float sampleAge = max(0.0, age - (1.0 - position.x) * trailDt);
          vec3 p, tang;
          evalStarPosAndVel(orig, vel, aTiming.z, 2.2, sampleAge, p, tang);

          float tLen = length(tang);
          vec3 wTang = tLen > 0.0005 ? normalize(mat3(modelMatrix) * (tang / tLen)) : normalize(mat3(modelMatrix) * vel);
          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 viewDir = normalize(cameraPosition - wpCenter);
          vec3 side = cross(wTang, viewDir);
          float sLen = length(side);
          side = sLen > 0.001 ? side / sLen : vec3(1.0, 0.0, 0.0);
          float width = aStyle.y * uBurstSize * mix(0.24, 1.18, pow(position.x, 1.1)) * (1.0 - life * 0.42);
          vec3 wp = wpCenter + side * (position.y * width);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vPalCol;
        void main() {
          float across = abs(vUv.y * 2.0 - 1.0);
          float inv = max(0.0, 1.0 - across * across);
          float inv2 = inv * inv;
          float inv4 = inv2 * inv2;
          float core = inv4 * inv4;
          float head = sm(0.72, 1.0, vUv.x);
          float a = core * vUv.x * sqrt(vUv.x) * vFade;
          vec3 col = mix(vPalCol, vec3(1.0, 0.99, 0.96), clamp(head * 0.48 + core * 0.22, 0.0, 0.54));
          float emitMul = mix(1.48, 0.74, uEmissionPass);
          gl_FragColor = vec4(col * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			for (const wr of WAVE_RANGES) {
				const waveShells = SHELL_SCHEDULE.slice(wr.start, wr.end).sort((a, b) => a.launchTime + a.flightDur - (b.launchTime + b.flightDur));
				let totalPistil = 0;
				for (const sh of waveShells) totalPistil += sh.pistil;
				const g = createRibbonStripGeometry(THREE, 2);
				const aOrigin = new Float32Array(totalPistil * 3);
				const aShellRank = new Float32Array(totalPistil);
				const aVel = new Float32Array(totalPistil * 3);
				const aTiming = new Float32Array(totalPistil * 3);
				const aStyle = new Float32Array(totalPistil * 3);
				const birthSteps = [];
				let minT = Infinity, maxT = 0, k = 0;
				for (const sh of waveShells) {
					const burstTime = sh.launchTime + sh.flightDur;
					minT = Math.min(minT, burstTime);
					for (let i = 0; i < sh.pistil; i++) {
						const dir = fibDirection(i, sh.pistil, rand, .18);
						const drag = 2.85;
						const v0 = sh.radius * (.14 + Math.pow(rand(), .78) * .44) * drag;
						const maxDur = Math.max(.55, 4.96 - burstTime);
						const dur = Math.min(maxDur, sh.burstDur * (.78 + rand() * .18));
						maxT = Math.max(maxT, burstTime + .012 + dur);
						aOrigin.set(sh.burstPos, k * 3);
						aVel[k * 3 + 0] = dir[0] * v0;
						aVel[k * 3 + 1] = dir[1] * v0;
						aVel[k * 3 + 2] = dir[2] * v0;
						aTiming[k * 3 + 0] = burstTime + .012;
						aTiming[k * 3 + 1] = dur;
						aTiming[k * 3 + 2] = drag;
						aStyle[k * 3 + 0] = rand() < .55 ? sh.palette : sh.pistilPalette;
						aStyle[k * 3 + 1] = .115 + rand() * .052;
						aStyle[k * 3 + 2] = rand() * 6.283;
						aShellRank[k] = SHELL_RANK_BY_ID[sh.id];
						k++;
					}
					birthSteps.push([burstTime, k]);
				}
				g.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 3));
				g.setAttribute("aVel", new THREE.InstancedBufferAttribute(aVel, 3));
				g.setAttribute("aTiming", new THREE.InstancedBufferAttribute(aTiming, 3));
				g.setAttribute("aStyle", new THREE.InstancedBufferAttribute(aStyle, 3));
				g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
				g.instanceCount = totalPistil;
				const m = registerManagedMesh("pistil-inner-crown", new THREE.Mesh(g, pistilMat), {
					maxInstances: totalPistil,
					scalableByDensity: true,
					ownMaterial: false,
					minT,
					maxT: maxT + .02,
					birthSteps
				});
				m.renderOrder = 11;
			}
		}
		{
			const glitterMat = makeMat({
				shared: true,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aOrigin;
        attribute vec3 aVel;
        attribute vec4 aMeta;
        attribute vec3 aStyle;
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float dur = aMeta.y;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          float rawTw = 0.5 + 0.5 * sin(uTime * aStyle.y + aStyle.z * 6.0);
          float twinkle = 0.30 + 0.70 * rawTw * rawTw;
          float baseFade = sm(0.0, 0.06, life) * (1.0 - sm(0.58, 1.0, life)) * twinkle * uMasterFade;
          if (baseFade < 0.006) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          vec3 orig = vec3(aOrigin.x * uLaunchSpread, uGroundY + aOrigin.y, aOrigin.z * uLaunchSpread);
          vec3 p = evalStarPosOnly(orig, aVel * uBurstSize, aMeta.z, 2.5, age);
          p.x += sin(aStyle.z + age * 4.5) * 0.11 * age;
          p.z += cos(aStyle.z * 1.3 + age * 3.9) * 0.11 * age;

          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          float gMask = mix(1.0, sm(uGroundY + 0.35, uGroundY + 1.65, wpCenter.y), uUseGround);
          vFade = baseFade * gMask;
          vPalCol = getPaletteColor(aStyle.x) * 1.15;

          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float sz = aMeta.w * uBurstSize * (0.65 + 0.55 * twinkle) * (1.0 - sm(0.70, 1.0, life) * 0.48);
          vec3 wp = wpCenter + (camRight * position.x + camUp * position.y) * sz;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vFade;
        varying vec3 vPalCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          // Fast zero-transcendental algebraic crystal pinpoint matching exp(-10.5*r2) + 0.42*exp(-3.2*r2)!
          float inv = 1.0 - r2;
          float inv2 = inv * inv;
          float inv4 = inv2 * inv2;
          float pinpoint = inv4 * inv4 * inv2;
          float softHalo = inv2 * inv * 0.42;
          float speck = pinpoint + softHalo;
          vec3 col = mix(vPalCol, vec3(1.0, 0.99, 0.99), clamp(pinpoint * 0.48, 0.0, 0.52));
          float a = clamp(speck * vFade, 0.0, 1.0);
          float emitMul = mix(1.65, 0.86, uEmissionPass);
          gl_FragColor = vec4(col * a * emitMul, a);
        }
      `
			});
			for (const wr of WAVE_RANGES) {
				const waveShells = SHELL_SCHEDULE.slice(wr.start, wr.end).sort((a, b) => a.launchTime + a.flightDur - (b.launchTime + b.flightDur));
				let totalGlitter = 0;
				for (const sh of waveShells) totalGlitter += sh.glitter;
				const g = createPinpointTriangleGeometry(THREE);
				const aOrigin = new Float32Array(totalGlitter * 3);
				const aShellRank = new Float32Array(totalGlitter);
				const aVel = new Float32Array(totalGlitter * 3);
				const aMeta = new Float32Array(totalGlitter * 4);
				const aStyle = new Float32Array(totalGlitter * 3);
				const birthSteps = [];
				let minT = Infinity, maxT = 0, k = 0;
				for (const sh of waveShells) {
					const burstTime = sh.launchTime + sh.flightDur;
					const isHeroGlitter = sh.id === 16 || sh.id === 17 || sh.id === 24 || sh.id === 28 || sh.id === 34;
					minT = Math.min(minT, burstTime);
					for (let i = 0; i < sh.glitter; i++) {
						const dir = fibDirection(i % sh.rays, sh.rays, rand, isHeroGlitter ? .068 : .11);
						const drag = 2.35 + rand() * .9;
						const radialFraction = .16 + Math.pow(rand(), .62) * .96;
						const v0 = sh.radius * drag * radialFraction;
						const delay = .015 + rand() * .22;
						const maxDur = Math.max(.45, 4.98 - (burstTime + delay));
						const dur = Math.min(maxDur, sh.burstDur * (.68 + rand() * .36));
						maxT = Math.max(maxT, burstTime + delay + dur);
						aOrigin.set(sh.burstPos, k * 3);
						aVel[k * 3 + 0] = dir[0] * v0;
						aVel[k * 3 + 1] = dir[1] * v0;
						aVel[k * 3 + 2] = dir[2] * v0;
						aMeta[k * 4 + 0] = burstTime + delay;
						aMeta[k * 4 + 1] = dur;
						aMeta[k * 4 + 2] = drag;
						aMeta[k * 4 + 3] = isHeroGlitter ? .048 + rand() * .105 : .055 + rand() * .095;
						aStyle[k * 3 + 0] = rand() < .88 ? sh.palette : sh.pistilPalette;
						aStyle[k * 3 + 1] = 18 + rand() * 30;
						aStyle[k * 3 + 2] = rand() * 6.283;
						aShellRank[k] = SHELL_RANK_BY_ID[sh.id];
						k++;
					}
					birthSteps.push([burstTime, k]);
				}
				g.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 3));
				g.setAttribute("aVel", new THREE.InstancedBufferAttribute(aVel, 3));
				g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
				g.setAttribute("aStyle", new THREE.InstancedBufferAttribute(aStyle, 3));
				g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
				g.instanceCount = totalGlitter;
				const m = registerManagedMesh("trail-glitter-stardust", new THREE.Mesh(g, glitterMat), {
					maxInstances: totalGlitter,
					scalableByDensity: true,
					ownMaterial: false,
					minT,
					maxT: maxT + .02,
					birthSteps
				});
				m.renderOrder = 11;
			}
		}
		{
			const crackleMat = makeMat({
				shared: true,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aOrigin;
        attribute vec3 aMainVel;
        attribute vec3 aPopVel;
        attribute vec4 aMeta;
        varying vec2 vUv;
        varying float vFlash;
        varying float vLife;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float popTime = aMeta.x + aMeta.y;
          float age = uTime - popTime;
          float dur = aMeta.z;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vLife = age / dur;
          vFlash = pow(1.0 - vLife, 1.35) * uMasterFade;
          vPalCol = getPaletteColor(aMeta.w);
          vec3 orig = vec3(aOrigin.x * uLaunchSpread, uGroundY + aOrigin.y, aOrigin.z * uLaunchSpread);
          vec3 popOrigin = evalStarPosOnly(orig, aMainVel * uBurstSize, 2.0, 3.6, aMeta.y);
          vec3 pNow, velNow;
          evalStarPosAndVel(popOrigin, aPopVel * uBurstSize, 3.2, 4.5, age, pNow, velNow);
          float dLen = length(velNow) * 0.04;
          vec3 fwd = dLen > 0.0005 ? normalize(mat3(modelMatrix) * velNow) : vec3(0.0, 1.0, 0.0);
          vec3 wpCenter = (modelMatrix * vec4(pNow, 1.0)).xyz;
          vec3 viewDir = normalize(cameraPosition - wpCenter);
          vec3 side = cross(fwd, viewDir);
          float sLen = length(side);
          side = sLen > 0.001 ? side / sLen : vec3(1.0, 0.0, 0.0);

          float w = 0.072 * uBurstSize * (1.0 - vLife * 0.55);
          float l = max(w * 2.2, dLen * 2.2);
          vec3 wp = wpCenter + side * (position.x * w) + fwd * (position.y * l * 0.5);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vFlash;
        varying float vLife;
        varying vec3 vPalCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = p.x * p.x * 1.96 + p.y * p.y;
          if (r2 > 1.0) discard;
          float inv = 1.0 - r2;
          float inv2 = inv * inv;
          float core = inv2 * inv2 * inv;
          vec3 col = mix(vPalCol, vec3(1.0, 0.99, 0.92), clamp(core * 0.62 * (1.0 - vLife * 0.4), 0.0, 0.56));
          float a = core * vFlash;
          float emitMul = mix(1.55, 0.85, uEmissionPass);
          gl_FragColor = vec4(col * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			for (const wr of WAVE_RANGES) {
				const waveShells = SHELL_SCHEDULE.slice(wr.start, wr.end).sort((a, b) => a.launchTime + a.flightDur - (b.launchTime + b.flightDur));
				let totalCrackle = 0;
				for (const sh of waveShells) totalCrackle += sh.crackle;
				const g = createPinpointTriangleGeometry(THREE);
				const aOrigin = new Float32Array(totalCrackle * 3);
				const aShellRank = new Float32Array(totalCrackle);
				const aMainVel = new Float32Array(totalCrackle * 3);
				const aPopVel = new Float32Array(totalCrackle * 3);
				const aMeta = new Float32Array(totalCrackle * 4);
				const birthSteps = [];
				let minT = Infinity, maxT = 0, k = 0;
				for (let s = 0; s < waveShells.length; s++) {
					const sh = waveShells[s];
					const burstTime = sh.launchTime + sh.flightDur;
					const clusterCount = Math.max(4, Math.floor(sh.crackle / 4));
					minT = Math.min(minT, burstTime + .5);
					for (let i = 0; i < sh.crackle; i++) {
						const cIdx = i % clusterCount;
						const mainDir = fibDirection(cIdx * 3 + sh.id, clusterCount * 3 + 12, rand, .14);
						const mainV0 = sh.radius * 2 * (.86 + cIdx % 3 * .08);
						const popDir = fibDirection(i, sh.crackle, rand, .45);
						const popSpeed = 2.8 + rand() * 3.4;
						const popDelay = .52 + cIdx / clusterCount * .4;
						const maxPopDur = Math.max(.22, 4.98 - (burstTime + popDelay));
						const popDur = Math.min(maxPopDur, .34 + rand() * .24);
						maxT = Math.max(maxT, burstTime + popDelay + popDur);
						aOrigin.set(sh.burstPos, k * 3);
						aMainVel[k * 3 + 0] = mainDir[0] * mainV0;
						aMainVel[k * 3 + 1] = mainDir[1] * mainV0;
						aMainVel[k * 3 + 2] = mainDir[2] * mainV0;
						aPopVel[k * 3 + 0] = popDir[0] * popSpeed;
						aPopVel[k * 3 + 1] = popDir[1] * popSpeed;
						aPopVel[k * 3 + 2] = popDir[2] * popSpeed;
						aMeta[k * 4 + 0] = burstTime;
						aMeta[k * 4 + 1] = popDelay;
						aMeta[k * 4 + 2] = popDur;
						aMeta[k * 4 + 3] = rand() < .55 ? 2 : sh.palette;
						aShellRank[k] = SHELL_RANK_BY_ID[sh.id];
						k++;
					}
					birthSteps.push([burstTime + .5, k]);
				}
				g.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 3));
				g.setAttribute("aMainVel", new THREE.InstancedBufferAttribute(aMainVel, 3));
				g.setAttribute("aPopVel", new THREE.InstancedBufferAttribute(aPopVel, 3));
				g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
				g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
				g.instanceCount = totalCrackle;
				const m = registerManagedMesh("crackle-tip-subbursts", new THREE.Mesh(g, crackleMat), {
					maxInstances: totalCrackle,
					scalableByDensity: true,
					ownMaterial: false,
					minT,
					maxT: maxT + .02,
					birthSteps
				});
				m.renderOrder = 12;
			}
		}
		{
			let totalEmbers = 0;
			for (const sh of shellsByBurst) totalEmbers += sh.embers;
			const g = createPinpointTriangleGeometry(THREE);
			const aOrigin = new Float32Array(totalEmbers * 3);
			const aShellRank = new Float32Array(totalEmbers);
			const aVel = new Float32Array(totalEmbers * 3);
			const aMeta = new Float32Array(totalEmbers * 4);
			const aStyle = new Float32Array(totalEmbers * 3);
			const birthSteps = [];
			let k = 0;
			for (const sh of shellsByBurst) {
				const burstTime = sh.launchTime + sh.flightDur;
				for (let i = 0; i < sh.embers; i++) {
					const dir = fibDirection(i, sh.embers, rand, .35);
					const drag = 1.65 + rand() * .45;
					const v0 = sh.radius * drag * (.72 + rand() * .56);
					const delay = .14 + rand() * .22;
					const maxDur = Math.max(.5, 4.98 - (burstTime + delay));
					const isCrescent = rand() < .11;
					aOrigin.set(sh.burstPos, k * 3);
					aVel[k * 3 + 0] = dir[0] * v0;
					aVel[k * 3 + 1] = dir[1] * v0;
					aVel[k * 3 + 2] = dir[2] * v0;
					aMeta[k * 4 + 0] = burstTime + delay;
					aMeta[k * 4 + 1] = Math.min(maxDur, (sh.burstDur + .45) * (.76 + rand() * .28));
					aMeta[k * 4 + 2] = isCrescent ? .095 + rand() * .045 : .11 + rand() * .09;
					aMeta[k * 4 + 3] = isCrescent ? 0 : 1;
					aStyle[k * 3 + 0] = isCrescent ? 2 : rand() < .45 ? 2 : sh.palette;
					aStyle[k * 3 + 1] = (rand() - .5) * 3.4;
					aStyle[k * 3 + 2] = rand() * 6.283;
					aShellRank[k] = SHELL_RANK_BY_ID[sh.id];
					k++;
				}
				birthSteps.push([burstTime + .12, k]);
			}
			g.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 3));
			g.setAttribute("aVel", new THREE.InstancedBufferAttribute(aVel, 3));
			g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
			g.setAttribute("aStyle", new THREE.InstancedBufferAttribute(aStyle, 3));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = totalEmbers;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aOrigin;
        attribute vec3 aVel;
        attribute vec4 aMeta;
        attribute vec3 aStyle;
        varying vec2 vUv;
        varying float vFade;
        varying float vGlyph;
        varying vec3 vTint;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float dur = aMeta.y;
          vGlyph = aMeta.w;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          float twinkle = 0.52 + 0.48 * sin(uTime * 12.0 + aStyle.z * 3.0);
          vFade = sm(0.0, 0.12, life) * (1.0 - sm(0.62, 1.0, life)) * twinkle * uMasterFade;
          vTint = vGlyph < 0.5 ? vec3(1.0, 0.58, 0.18) : getPaletteColor(aStyle.x);

          vec3 orig = vec3(aOrigin.x * uLaunchSpread, uGroundY + aOrigin.y, aOrigin.z * uLaunchSpread);
          vec3 p = evalStarPosOnly(orig, aVel * uBurstSize, 1.9, 2.1, age);
          p.x += sin(aStyle.z + age * 2.4) * 0.32 * age;
          p.z += cos(aStyle.z + age * 2.1) * 0.32 * age;

          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float ang = aStyle.z + aStyle.y * age;
          float c = cos(ang), s = sin(ang);
          vec2 rot = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
          float sz = aMeta.z * uBurstSize * (1.0 - sm(0.70, 1.0, life) * 0.52);
          vec3 wp = wpCenter + (camRight * rot.x + camUp * rot.y) * sz;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vFade;
        varying float vGlyph;
        varying vec3 vTint;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float shape = 0.0;
          if (vGlyph < 0.5) {
            float outerD = sqrt(r2);
            float innerD = length(p - vec2(0.26, 0.10));
            shape = (1.0 - sm(0.32, 0.72, outerD)) * sm(0.24, 0.52, innerD) * 0.95 + exp(-r2 * 4.5) * 0.35;
          } else {
            vec2 ap = abs(p);
            shape = clamp(exp(-ap.x * 14.0 - ap.y * 2.8) + exp(-ap.y * 14.0 - ap.x * 2.8) + exp(-r2 * 18.0), 0.0, 1.2);
          }
          if (shape < 0.02) discard;
          vec3 col = mix(vTint, vec3(1.0, 0.97, 0.88), clamp(shape * 0.55, 0.0, 0.88));
          float a = shape * vFade;
          float emitMul = mix(1.35, 0.70, uEmissionPass);
          gl_FragColor = vec4(col * a * emitMul, clamp(a, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("stylized-crescent-embers", new THREE.Mesh(g, mat), {
				maxInstances: totalEmbers,
				scalableByDensity: true,
				minT: minBurstT + .12,
				maxT: 5,
				birthSteps
			});
			m.renderOrder = 11;
		}
		{
			let totalClouds = 0;
			for (const sh of shellsByBurst) totalClouds += sh.clouds;
			const g = createHexBillboardGeometry(THREE);
			const aOrigin = new Float32Array(totalClouds * 3);
			const aShellRank = new Float32Array(totalClouds);
			const aOffset = new Float32Array(totalClouds * 3);
			const aMeta = new Float32Array(totalClouds * 4);
			const aPal = new Float32Array(totalClouds);
			const birthSteps = [];
			let k = 0;
			for (const sh of shellsByBurst) {
				const burstTime = sh.launchTime + sh.flightDur;
				for (let i = 0; i < sh.clouds; i++) {
					const dir = fibDirection(i, sh.clouds, rand, .45);
					const dist = sh.radius * (.28 + rand() * .65);
					const maxDur = Math.max(.75, 4.98 - burstTime);
					aOrigin.set(sh.burstPos, k * 3);
					aOffset[k * 3 + 0] = dir[0] * dist;
					aOffset[k * 3 + 1] = dir[1] * dist * .68;
					aOffset[k * 3 + 2] = dir[2] * dist - 2.6;
					aMeta[k * 4 + 0] = burstTime + .05;
					aMeta[k * 4 + 1] = Math.min(maxDur, sh.burstDur + .55);
					aMeta[k * 4 + 2] = sh.radius * (.38 + rand() * .32);
					aMeta[k * 4 + 3] = rand() * 6.283;
					aPal[k] = sh.palette;
					aShellRank[k] = SHELL_RANK_BY_ID[sh.id];
					k++;
				}
				birthSteps.push([burstTime + .04, k]);
			}
			g.setAttribute("aOrigin", new THREE.InstancedBufferAttribute(aOrigin, 3));
			g.setAttribute("aOffset", new THREE.InstancedBufferAttribute(aOffset, 3));
			g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
			g.setAttribute("aPal", new THREE.InstancedBufferAttribute(aPal, 1));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = totalClouds;
			const mat = makeMat({
				needsNoise: true,
				blending: THREE.NormalBlending,
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aOrigin;
        attribute vec3 aOffset;
        attribute vec4 aMeta;
        attribute float aPal;
        varying vec2 vUv;
        varying float vLife;
        varying float vEnv;
        varying float vFlashLight;
        varying float vSeed;
        varying vec2 vLitDir;
        varying vec3 vLitCloud;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float dur = aMeta.y;
          vSeed = aMeta.w;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur || uEmissionPass > 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          vLife = age / dur;
          vEnv = sm(0.0, 0.16, vLife) * (1.0 - sm(0.45, 1.0, vLife)) * 0.22 * uMasterFade;
          vFlashLight = pow(1.0 - vLife, 1.25);
          vec3 pal = getPaletteColor(aPal);
          vLitCloud = mix(vec3(0.28, 0.40, 0.60), pal * 0.72 + vec3(0.24), 0.58);

          vec3 orig = vec3(aOrigin.x * uLaunchSpread, uGroundY + aOrigin.y, aOrigin.z * uLaunchSpread);
          float expand = mix(0.42, 1.15, 1.0 - pow(1.0 - vLife, 2.0));
          vec3 p = orig + aOffset * uBurstSize * expand + vec3(0.0, age * 0.42, 0.0);
          vec3 wpCenter = (modelMatrix * vec4(p, 1.0)).xyz;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 toCore = normalize((modelMatrix * vec4(orig, 1.0)).xyz - wpCenter + vec3(0.0001));
          vLitDir = normalize(vec2(dot(toCore, camRight), dot(toCore, camUp)) + vec2(0.001));

          float ang = aMeta.w + age * 0.10;
          float c = cos(ang), s = sin(ang);
          vec2 rot = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
          float sz = aMeta.z * uBurstSize * mix(0.68, 1.32, sm(0.0, 1.0, vLife));
          vec3 wp = wpCenter + (camRight * rot.x + camUp * rot.y) * sz;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vLife;
        varying float vEnv;
        varying float vFlashLight;
        varying float vSeed;
        varying vec2 vLitDir;
        varying vec3 vLitCloud;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          // Single-tap dual-channel cloud noise (cuts 67% of cloud texture bandwidth!)
          vec2 nrg = texture2D(uNoiseTex, (vUv * 2.8 + vec2(vSeed, vLife * 0.22)) * (1.0 / 32.0)).rg;
          float n = nrg.r * 0.64 + nrg.g * 0.36;
          float radial = (1.0 - r2);
          radial *= radial;
          float cloudShape = radial * sm(0.18, 0.82, n * 0.72 + radial * 0.65);
          float litSide = sm(-0.45, 0.75, dot(p * inversesqrt(max(r2, 0.0001)), vLitDir));
          vec3 col = mix(vec3(0.09, 0.14, 0.26), vLitCloud, clamp(litSide * (0.38 + 0.62 * vFlashLight), 0.0, 1.0));
          gl_FragColor = vec4(col, cloudShape * vEnv);
        }
      `
			});
			const m = registerManagedMesh("burst-illuminated-clouds", new THREE.Mesh(g, mat), {
				maxInstances: totalClouds,
				scalableByDensity: true,
				nonEmissive: true,
				minT: minBurstT + .04,
				maxT: 5,
				birthSteps
			});
			m.renderOrder = 2;
		}
		{
			const g = createHexBillboardGeometry(THREE);
			const aBurstPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aMeta = new Float32Array(shellCount * 4);
			for (let i = 0; i < shellCount; i++) {
				const sh = shellsByBurst[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				aBurstPos.set(sh.burstPos, i * 3);
				aMeta[i * 4 + 0] = sh.launchTime + sh.flightDur;
				aMeta[i * 4 + 1] = sh.burstDur;
				aMeta[i * 4 + 2] = sh.radius;
				aMeta[i * 4 + 3] = sh.palette;
			}
			g.setAttribute("aBurstPos", new THREE.InstancedBufferAttribute(aBurstPos, 3));
			g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aBurstPos;
        attribute vec4 aMeta;
        varying vec2 vUv;
        varying float vEnv;
        varying float vIsGold;
        varying vec3 vHazeCol;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float dur = aMeta.y;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur || uEmissionPass > 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          vEnv = sm(0.0, 0.04, life) * pow(1.0 - life, 1.28) * uMasterFade;
          vIsGold = step(1.5, aMeta.w) * step(aMeta.w, 2.5);
          vec3 pal = getPaletteColor(aMeta.w);
          vHazeCol = mix(pal, vec3(1.0, 0.78, 0.36), vIsGold * 0.35);

          vec3 bp = vec3(aBurstPos.x * uLaunchSpread, uGroundY + aBurstPos.y, aBurstPos.z * uLaunchSpread);
          vec3 wpCenter = (modelMatrix * vec4(bp, 1.0)).xyz;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          // Tightened bounding radius trimming invisible outer <1% tail (-48% fillrate, identical visible halo!)
          float sz = aMeta.z * uBurstSize * mix(0.72, 1.24, 1.0 - (1.0 - life) * (1.0 - life));
          vec3 wp = wpCenter + (camRight * position.x + camUp * position.y) * sz;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vEnv;
        varying float vIsGold;
        varying vec3 vHazeCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float inv = 1.0 - r2;
          float inv2 = inv * inv;
          float innerGlow = inv2 * inv2 * (0.44 + 0.14 * vIsGold);
          float outerMist = inv2 * inv * (0.32 + 0.14 * vIsGold);
          float a = (innerGlow + outerMist) * vEnv;
          vec3 col = mix(vHazeCol, vec3(1.0, 0.99, 0.98), clamp(innerGlow * 0.30, 0.0, 0.24));
          gl_FragColor = vec4(col * a, clamp(a, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("sky-ambient-halo", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				nonEmissive: true,
				minT: minBurstT,
				maxT: 5,
				birthSteps: burstSteps1
			});
			m.renderOrder = 3;
		}
		{
			const g = createGroundHexGeometry(THREE);
			const aBurstPos = new Float32Array(shellCount * 3);
			const aShellRank = new Float32Array(shellCount);
			const aMeta = new Float32Array(shellCount * 4);
			for (let i = 0; i < shellCount; i++) {
				const sh = shellsByBurst[i];
				aShellRank[i] = SHELL_RANK_BY_ID[sh.id];
				aBurstPos.set(sh.burstPos, i * 3);
				aMeta[i * 4 + 0] = sh.launchTime + sh.flightDur;
				aMeta[i * 4 + 1] = sh.burstDur;
				aMeta[i * 4 + 2] = sh.radius;
				aMeta[i * 4 + 3] = sh.palette;
			}
			g.setAttribute("aBurstPos", new THREE.InstancedBufferAttribute(aBurstPos, 3));
			g.setAttribute("aMeta", new THREE.InstancedBufferAttribute(aMeta, 4));
			g.setAttribute("aShellRank", new THREE.InstancedBufferAttribute(aShellRank, 1));
			g.instanceCount = shellCount;
			const mat = makeMat({
				vertexShader: `
        attribute float aShellRank;
        attribute vec3 aBurstPos;
        attribute vec4 aMeta;
        varying vec2 vUv;
        varying float vEnv;
        varying vec3 vPalCol;
        void main() {
          vUv = uv;
          float age = uTime - aMeta.x;
          float dur = aMeta.y;
          if (aShellRank >= uFireworkCount || age < 0.0 || age > dur || uEmissionPass > 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }
          float life = age / dur;
          vEnv = sm(0.0, 0.05, life) * pow(1.0 - life, 1.4) * 0.22 * uMasterFade;
          vPalCol = getPaletteColor(aMeta.w);
          // Tightened bounding radius trimming invisible outer edge (-62% floor overdraw, identical glow pool!)
          float rad = aMeta.z * 1.48 * uBurstSize;
          vec3 center = vec3(aBurstPos.x * uLaunchSpread, uGroundY + 0.02, aBurstPos.z * uLaunchSpread);
          vec3 wp = center + position * rad;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wp, 1.0);
        }
      `,
				fragmentShader: `
        varying vec2 vUv;
        varying float vEnv;
        varying vec3 vPalCol;
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float inv = 1.0 - r2;
          float pool = inv * inv * inv;
          float a = pool * vEnv;
          gl_FragColor = vec4(vPalCol * a, clamp(a, 0.0, 1.0));
        }
      `
			});
			const m = registerManagedMesh("ground-sky-bounce", new THREE.Mesh(g, mat), {
				maxInstances: shellCount,
				nonEmissive: true,
				groundOnly: true,
				minT: minBurstT,
				maxT: 5,
				birthSteps: burstSteps1
			});
			m.renderOrder = 1;
		}
		let effectiveDensity = 1;
		function applyOptions() {
			const fwCount = clamp(Math.round(Number(settings.fireworkCount) || 36), 4, shellCount);
			u.uFireworkCount.value = fwCount;
			group.userData.burstShakeTimes = fireworksBloomShakeTimes(fwCount);
			group.scale.setScalar(clamp(Number(settings.scale) || 1, .25, 3));
			u.uBurstSize.value = clamp(Number(settings.burstSize) || 1, .4, 2.4);
			u.uGravityDroop.value = clamp(Number(settings.gravityDroop) || 1, .2, 2.4);
			u.uLaunchSpread.value = clamp(Number(settings.launchSpread) || 1, .35, 2.2);
			const useG = settings.groundY !== false;
			u.uUseGround.value = useG ? 1 : 0;
			u.uGroundY.value = useG && Number.isFinite(Number(settings.groundY)) ? Number(settings.groundY) : 0;
			computePaletteColors(THREE, settings, paletteVecs);
			effectiveDensity = clamp((Number(settings.particleDensity) || 1) * resolveQualityDensity(settings.quality), .2, 1);
		}
		function syncActiveMeshes(t) {
			const useG = u.uUseGround.value > .5;
			for (let i = 0; i < managedMeshes.length; i++) {
				const e = managedMeshes[i];
				if (!layerUserVis.get(e.layerId) || e.groundOnly && !useG || t < e.minT || t > e.maxT) {
					e.mesh.visible = false;
					continue;
				}
				const densityCap = e.scalableByDensity ? Math.max(1, Math.round(e.maxInstances * effectiveDensity)) : e.maxInstances;
				let count = densityCap;
				if (e.birthSteps) {
					let born = 0;
					const steps = e.birthSteps;
					for (let j = 0; j < steps.length; j++) if (t >= steps[j][0]) born = steps[j][1];
					else break;
					count = Math.min(densityCap, born);
				}
				if (count <= 0) e.mesh.visible = false;
				else {
					e.mesh.visible = true;
					e.geometry.instanceCount = count;
				}
			}
		}
		function getPhase(t = elapsed) {
			if (stopAge >= 0 && !finished) return "stopping";
			if (t < FIREWORKS_BLOOM_TIMING.openingEnd) return "opening-launch";
			if (t < FIREWORKS_BLOOM_TIMING.firstWaveEnd) return "first-wave";
			if (t < FIREWORKS_BLOOM_TIMING.climaxEnd) return "hero-climax";
			if (t < FIREWORKS_BLOOM_TIMING.finaleEnd) return "grand-finale";
			if (t < FIREWORKS_BLOOM_TIMING.duration) return "stardust-outro";
			return "finished";
		}
		function applyTime(t) {
			elapsed = clamp(Number(t) || 0, 0, FIREWORKS_BLOOM_TIMING.duration);
			u.uTime.value = elapsed;
			const stopFade = stopAge >= 0 ? clamp(1 - stopAge / .45, 0, 1) : 1;
			u.uMasterFade.value = stopFade;
			const isEnd = elapsed >= FIREWORKS_BLOOM_TIMING.duration - 1e-4 || stopAge >= .45;
			finished = isEnd;
			group.visible = !isEnd;
			if (!isEnd) syncActiveMeshes(elapsed);
			if (isEnd && !completeNotified) {
				completeNotified = true;
				if (typeof settings.onComplete === "function") settings.onComplete();
			}
		}
		const fwbHook = {
			group,
			isVisible: () => !disposed && group.visible,
			getGlowIntensity: () => clamp(Number(settings.glowIntensity) || 0, 0, 2.2),
			setEmissionPass: (v) => {
				u.uEmissionPass.value = v;
			},
			getWorldBoundingSphere
		};
		group.userData.__fwbHook = fwbHook;
		applyOptions();
		applyTime(0);
		function update(dt) {
			if (disposed || finished) return;
			const step = Math.max(0, dt) * clamp(Number(settings.speed) || 1, .05, 4);
			if (stopAge >= 0) stopAge += step;
			applyTime(elapsed + step);
		}
		function setTime(t) {
			if (disposed) return;
			stopAge = -1;
			completeNotified = false;
			applyTime(t);
		}
		function reset() {
			if (disposed) return;
			stopAge = -1;
			completeNotified = false;
			applyTime(0);
		}
		function stop() {
			if (disposed || finished) return;
			if (stopAge < 0) stopAge = 0;
			applyTime(elapsed);
		}
		function setOptions(next = {}) {
			if (disposed) return;
			Object.assign(settings, next);
			applyOptions();
			applyTime(elapsed);
		}
		function setLayerVisibility(layerId, visible) {
			if (!layers.has(layerId)) return;
			layerUserVis.set(layerId, Boolean(visible));
			syncActiveMeshes(elapsed);
		}
		function prewarm(renderer, camera, scene) {
			if (disposed || !renderer || !camera) return false;
			const prevElapsed = elapsed;
			const prevStopAge = stopAge;
			const prevVisible = group.visible;
			const prevComplete = completeNotified;
			const savedVis = managedMeshes.map((e) => e.mesh.visible);
			const savedCounts = managedMeshes.map((e) => e.geometry.instanceCount);
			let tempScene = null;
			let prevParent = null;
			try {
				stopAge = -1;
				group.visible = true;
				u.uTime.value = 2.55;
				u.uMasterFade.value = 1;
				for (let i = 0; i < managedMeshes.length; i++) {
					managedMeshes[i].mesh.visible = true;
					managedMeshes[i].geometry.instanceCount = Math.min(4, managedMeshes[i].maxInstances);
				}
				const targetScene = scene || (() => {
					tempScene = new THREE.Scene();
					prevParent = group.parent;
					tempScene.add(group);
					return tempScene;
				})();
				if (typeof renderer.compile === "function") renderer.compile(targetScene, camera);
				render(renderer, targetScene, camera);
				return true;
			} finally {
				if (tempScene && prevParent) prevParent.add(group);
				else if (tempScene) tempScene.remove(group);
				for (let i = 0; i < managedMeshes.length; i++) {
					managedMeshes[i].mesh.visible = savedVis[i];
					managedMeshes[i].geometry.instanceCount = savedCounts[i];
				}
				stopAge = prevStopAge;
				completeNotified = prevComplete;
				applyTime(prevElapsed);
				group.visible = prevVisible;
			}
		}
		function render(renderer, scene, camera) {
			if (disposed) return null;
			let entry = sharedGlowPipelines.get(renderer);
			if (!entry) {
				entry = {
					composer: createSelectiveLevel2Glow(THREE, renderer),
					owners: /* @__PURE__ */ new Set(),
					renderer
				};
				sharedGlowPipelines.set(renderer, entry);
			}
			entry.owners.add(fwbHook);
			ownedPipelines.add(entry);
			lastGlowEntry = entry;
			return entry.composer.render(renderer, scene, camera, group, clamp(Number(settings.glowIntensity) || 0, 0, 2.2), u.uEmissionPass, group.visible);
		}
		function getStats() {
			let meshes = 0;
			let triangles = 0;
			for (let i = 0; i < managedMeshes.length; i++) {
				const obj = managedMeshes[i].mesh;
				if (obj.visible && group.visible) {
					meshes++;
					const g = obj.geometry;
					const count = g.index ? g.index.count / 3 : g.attributes.position ? g.attributes.position.count / 3 : 0;
					const inst = g.isInstancedBufferGeometry ? g.instanceCount || 0 : 1;
					triangles += Math.round(count * inst);
				}
			}
			const rStats = lastGlowEntry ? lastGlowEntry.composer.getLastStats() : {
				baseCalls: 0,
				baseTriangles: 0,
				totalCalls: 0,
				totalTriangles: 0
			};
			return {
				layerTypes: FIREWORKS_BLOOM_LAYERS.length,
				meshes,
				triangles,
				baseCalls: rStats.baseCalls,
				baseTriangles: rStats.baseTriangles,
				totalCalls: rStats.totalCalls,
				totalTriangles: rStats.totalTriangles,
				elapsed,
				phase: getPhase(),
				finished
			};
		}
		function dispose() {
			if (disposed) return;
			disposed = true;
			finished = true;
			group.visible = false;
			if (group.parent) group.parent.remove(group);
			delete group.userData.__fwbHook;
			for (const entry of ownedPipelines) {
				entry.owners.delete(fwbHook);
				if (entry.owners.size === 0) {
					entry.composer.dispose();
					sharedGlowPipelines.delete(entry.renderer);
				}
			}
			ownedPipelines.clear();
			lastGlowEntry = null;
			for (const d of disposables) d.dispose();
			disposables.length = 0;
			sharedMaterials.length = 0;
			managedMeshes.length = 0;
			layers.clear();
			layerUserVis.clear();
			releaseSharedTextures();
		}
		return {
			group,
			layers,
			layerManifest: FIREWORKS_BLOOM_LAYERS,
			lifecycle: FIREWORKS_BLOOM_TIMING,
			duration: FIREWORKS_BLOOM_TIMING.duration,
			settings,
			get elapsed() {
				return elapsed;
			},
			get finished() {
				return finished;
			},
			get phase() {
				return getPhase();
			},
			update,
			setTime,
			reset,
			stop,
			setOptions,
			setLayerVisibility,
			prewarm,
			render,
			getStats,
			dispose
		};
	}
	const FIREWORKS_BLOOM = Object.freeze({
		duration: FIREWORKS_BLOOM_TIMING.duration,
		start: FIREWORKS_BLOOM_TIMING.openingEnd,
		end: Number((FIREWORKS_BLOOM_TIMING.duration - FIREWORKS_BLOOM_TIMING.finaleEnd).toFixed(2)),
		seed: FIREWORKS_BLOOM_DEFAULTS.seed,
		color: FIREWORKS_BLOOM_DEFAULTS.colorA,
		minFireworkCount: 4,
		maxFireworkCount: SHELL_SCHEDULE.length,
		defaultFireworkCount: SHELL_SCHEDULE.length,
		burstShakeTimes: Object.freeze(fireworksBloomShakeTimes(SHELL_SCHEDULE.length))
	});
	const FIREWORKS_BLOOM_CONTROLS = Object.freeze([
		{
			key: "fireworkCount",
			label: "煙火數量",
			min: 4,
			max: SHELL_SCHEDULE.length,
			step: 1,
			default: SHELL_SCHEDULE.length,
			unit: "count",
			help: "調整 5 秒演出期間從地面發射的煙火總數，會平均分配到各波段。",
			meaning: "Total number of firework shells launched across the 5-second show (4–36)."
		},
		{
			key: "burstSize",
			label: "綻放半徑",
			min: .6,
			max: 1.8,
			step: .05,
			default: 1,
			unit: "×",
			help: "調整每發煙花在空中綻放的範圍大小。",
			meaning: "Firework burst radius multiplier."
		},
		{
			key: "glowIntensity",
			label: "發光光暈",
			min: 0,
			max: 2.2,
			step: .05,
			default: 1,
			unit: "×",
			help: "調整煙花綻放時的外擴柔光強度；0 為關閉光暈。",
			meaning: "Selective outer glow intensity; 0 turns bloom off."
		},
		{
			key: "density",
			label: "星塵粒子密度",
			min: .35,
			max: 1,
			step: .05,
			default: 1,
			unit: "%",
			help: "調整閃爍星塵與煙雲密度，同時保留完整煙花數量與主光束。",
			meaning: "Decorative glitter stardust and cloud density multiplier."
		},
		{
			key: "gravityDroop",
			label: "垂柳下墜度",
			min: .4,
			max: 1.8,
			step: .05,
			default: 1,
			unit: "×",
			help: "調整煙花光束與金絲垂柳受重力下垂的弧度。",
			meaning: "Gravity droop intensity for chrysanthemum trails and weeping willow cascades."
		},
		{
			key: "launchSpread",
			label: "升空散布範圍",
			min: .5,
			max: 1.8,
			step: .05,
			default: 1,
			unit: "×",
			help: "拉開或集中地面發射點與高空綻放的橫向寬度。",
			meaning: "Horizontal spread of mortar launch tubes and aerial burst positions."
		},
		{
			key: "hueShift",
			label: "色相偏移",
			min: -180,
			max: 180,
			step: 5,
			default: 0,
			unit: "°",
			help: "整體旋轉四組煙花配色的色相，快速切換節慶色調。",
			meaning: "Global hue rotation in degrees across all firework palettes."
		}
	]);
	function safeHexColor(value, fallback) {
		return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : fallback;
	}
	function normalizeFireworksBloomOptions(options = {}) {
		const color = safeHexColor(options.color ?? options.colorA, FIREWORKS_BLOOM_DEFAULTS.colorA);
		const colorB = safeHexColor(options.colorB, FIREWORKS_BLOOM_DEFAULTS.colorB);
		const colorC = safeHexColor(options.colorC, FIREWORKS_BLOOM_DEFAULTS.colorC);
		const colorD = safeHexColor(options.colorD, FIREWORKS_BLOOM_DEFAULTS.colorD);
		const fireworkCount = Math.round(finiteRange(options.fireworkCount ?? options.quantity, 4, SHELL_SCHEDULE.length, SHELL_SCHEDULE.length));
		const density = finiteRange(options.density ?? options.particleDensity, .35, 1, 1);
		return {
			color,
			colorB,
			colorC,
			colorD,
			fireworkCount,
			size: finiteRange(options.size ?? options.scale, .25, 2, 1),
			burstSize: finiteRange(options.burstSize, .6, 1.8, 1),
			glowIntensity: finiteRange(options.glowIntensity, 0, 2.2, 1),
			density,
			gravityDroop: finiteRange(options.gravityDroop, .4, 1.8, 1),
			launchSpread: finiteRange(options.launchSpread, .5, 1.8, 1),
			hueShift: finiteRange(options.hueShift, -180, 180, 0),
			speed: finiteRange(options.speed, .25, 2, 1)
		};
	}
	function createFireworksBloomEffect(specOrOptions, maybeOptions) {
		const isSpec = specOrOptions && typeof specOrOptions === "object" && typeof specOrOptions.id === "string";
		const spec = isSpec ? specOrOptions : {
			id: "fireworks-bloom",
			lifecycle: {
				start: FIREWORKS_BLOOM.start,
				end: FIREWORKS_BLOOM.end
			}
		};
		const rawOptions = isSpec ? maybeOptions ?? {} : specOrOptions ?? {};
		const lifecycle = {
			start: FIREWORKS_BLOOM.start,
			end: FIREWORKS_BLOOM.end,
			...spec.lifecycle
		};
		const normalize = (values = {}) => ({
			detail: 1,
			...normalizeFireworksBloomOptions(values)
		});
		let settings = normalize(rawOptions);
		const core = createFireworksBloomCore(three, {
			...rawOptions,
			colorA: settings.color,
			colorB: settings.colorB,
			colorC: settings.colorC,
			colorD: settings.colorD,
			fireworkCount: settings.fireworkCount,
			scale: settings.size,
			burstSize: settings.burstSize,
			glowIntensity: settings.glowIntensity,
			particleDensity: settings.density,
			gravityDroop: settings.gravityDroop,
			launchSpread: settings.launchSpread,
			hueShift: settings.hueShift,
			speed: settings.speed
		});
		const group = core.group;
		group.name = spec.id;
		function seek(seconds) {
			if (!Number.isFinite(seconds)) return;
			core.setTime(three.MathUtils.clamp(seconds, 0, core.duration));
		}
		function mapPhase() {
			if (core.finished) return "finished";
			const raw = core.phase;
			if (raw === "stopping" || raw === "stardust-outro") return "ending";
			if (raw === "opening-launch") return "starting";
			return "active";
		}
		return {
			group,
			layers: core.layers,
			layerManifest: core.layerManifest,
			lifecycle,
			get duration() {
				return core.duration;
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
				return mapPhase();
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
			setLayerVisibility: core.setLayerVisibility,
			prewarm: core.prewarm,
			render: core.render,
			getStats: core.getStats,
			setOptions(partial = {}) {
				settings = normalize({
					...settings,
					...partial
				});
				const forwarded = {
					...partial,
					colorA: settings.color,
					colorB: settings.colorB,
					colorC: settings.colorC,
					colorD: settings.colorD,
					fireworkCount: settings.fireworkCount,
					scale: settings.size,
					burstSize: settings.burstSize,
					glowIntensity: settings.glowIntensity,
					particleDensity: settings.density,
					gravityDroop: settings.gravityDroop,
					launchSpread: settings.launchSpread,
					hueShift: settings.hueShift,
					speed: settings.speed
				};
				delete forwarded.size;
				delete forwarded.color;
				delete forwarded.density;
				delete forwarded.detail;
				delete forwarded.quantity;
				core.setOptions(forwarded);
			},
			dispose() {
				core.dispose();
			}
		};
	}

//#endregion
exports.FIREWORKS_BLOOM = FIREWORKS_BLOOM;
exports.FIREWORKS_BLOOM_CONTROLS = FIREWORKS_BLOOM_CONTROLS;
exports.FIREWORKS_BLOOM_DEFAULTS = FIREWORKS_BLOOM_DEFAULTS;
exports.FIREWORKS_BLOOM_LAYERS = FIREWORKS_BLOOM_LAYERS;
exports.FIREWORKS_BLOOM_TIMING = FIREWORKS_BLOOM_TIMING;
exports.createFireworksBloomEffect = createFireworksBloomEffect;
exports.fireworksBloomShakeTimes = fireworksBloomShakeTimes;
exports.normalizeFireworksBloomOptions = normalizeFireworksBloomOptions;
return exports;
}
