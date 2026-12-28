// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (darkchain-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	const DARKCHAIN = Object.freeze({
		plasmaLife: .14,
		ejectionLife: .5,
		glintLife: .5,
		flareLife: .075,
		pressureLife: 1,
		compressionStart: 3.47,
		compressionScale: .65 / 3,
		coreFlashLife: .06,
		duration: 5.15,
		lowerRadius: 2.3,
		upperRadius: 6.21,
		baseY: .04,
		height: 4.4,
		centerY: 2.24,
		chains: 12,
		maxLinks: 48,
		chainStart: .45,
		chainEnd: .85,
		chainBend: 1.05,
		chainSettle: .4,
		orbStart: 1.15,
		burst: 3.65,
		settle: .036,
		attack: .012,
		overshoot: 1.1,
		restRadius: .2,
		blastRadius: 4.2,
		blastExpand: .08,
		breakTravel: .12,
		orbWarp: .125,
		blastPieces: 252,
		blastLife: 1.3,
		warpLife: 1.5,
		warpCycles: 10,
		warpPower: .495,
		warpRadius: 4.2,
		waveRadius: 10.6,
		waveWidth: 4.3,
		waveExpand: .8,
		waveLife: .8,
		waveHeight: .18,
		arcGroups: 6,
		arcLife: .16,
		fragmentScale: .5,
		fragmentImpulse: 6.4,
		fragmentSpread: .6,
		auraTrail: .56,
		inkTrail: .84,
		auraCount: 16,
		inkCount: 12,
		inkMinRadius: 7.8,
		inkRadius: 10.1,
		inkCoreRadius: .72,
		inkTurnsMin: 1,
		inkTurnsMax: 2,
		inkLead: .18,
		inkPullLead: .28,
		fieldArcs: 36,
		fieldLife: 1.3
	});
	const dcMacroBeats = [
		[1.35, .38],
		[1.85, .58],
		[2.3, .8],
		[2.7, 1.02],
		[3.05, 1.24],
		[3.35, 1.45]
	];
	const DARKCHAIN_BEATS = Object.freeze(dcMacroBeats.flatMap(([time, radius], i) => Array.from({ length: 5 }, (_, j) => Object.freeze([time + ((dcMacroBeats[i + 1]?.[0] ?? 3.65) - time) * j / 5, (dcMacroBeats[i - 1]?.[1] ?? .2) + (radius - (dcMacroBeats[i - 1]?.[1] ?? .2)) * (j + 1) / 5]))));
	const dcClamp = (x) => Math.max(0, Math.min(1, x));
	const dcSmooth = (a, b, x) => {
		const q = dcClamp((x - a) / (b - a));
		return q * q * (3 - 2 * q);
	};
	function darkchainFieldArcState(time, slot, out = {}) {
		if (time >= DARKCHAIN.burst) {
			const us = Math.round((time - DARKCHAIN.burst) * 1e6), period = 11e4 + slot % 5 * 11e3, phase = us + slot * 19e3;
			out.event = 1e3 + Math.floor(phase / period);
			out.age = phase % period / 1e6;
			out.duration = .045 + slot % 3 * .01;
			out.alpha = (us < 25e3 || out.age < out.duration ? 1 : 0) * (1 - dcSmooth(.9, DARKCHAIN.fieldLife, us / 1e6));
			return out;
		}
		const period = 143e3 + slot % 7 * 9e3, offset = 65e4 + slot * 17e3;
		const stamp = Math.round(Math.min(time, DARKCHAIN.burst) * 1e6), event = Math.floor((stamp - offset) / period);
		out.event = Math.max(0, event);
		out.age = (stamp - offset - event * period) / 1e6;
		out.duration = .07 + (slot + Math.max(0, event) * 3) % 5 * .01;
		out.alpha = event >= 0 && out.age < out.duration ? 1 : 0;
		return out;
	}
	function darkchainState(time, out = {}) {
		const t = Number.isFinite(time) ? Math.max(0, time) : 0;
		let radius = DARKCHAIN.restRadius, beat = 0;
		const pulseTime = Math.min(t, DARKCHAIN.compressionStart);
		for (const [start, target] of DARKCHAIN_BEATS) {
			if (pulseTime < start) break;
			const age = pulseTime - start, peak = target * DARKCHAIN.overshoot;
			if (age < DARKCHAIN.attack) {
				const q = dcClamp(age / DARKCHAIN.attack);
				radius += (peak - radius) * (1 - Math.pow(1 - q, 3));
				beat = Math.sin(q * Math.PI * .5);
				break;
			}
			if (age < DARKCHAIN.attack + DARKCHAIN.settle) {
				const q = dcClamp((age - DARKCHAIN.attack) / DARKCHAIN.settle);
				radius = peak + (target - peak) * (1 - Math.pow(1 - q, 2));
				beat = 1 - dcSmooth(0, 1, q);
				break;
			}
			radius = target;
		}
		if (t >= DARKCHAIN.compressionStart) {
			beat = 0;
			for (const [start] of DARKCHAIN_BEATS) {
				if (t < start) break;
				const age = t - start;
				if (age < DARKCHAIN.attack) {
					beat = Math.sin(dcClamp(age / DARKCHAIN.attack) * Math.PI * .5);
					break;
				}
				if (age < DARKCHAIN.attack + DARKCHAIN.settle) {
					beat = 1 - dcSmooth(0, 1, dcClamp((age - DARKCHAIN.attack) / DARKCHAIN.settle));
					break;
				}
			}
			const anchor = radius;
			const q = dcClamp((t - DARKCHAIN.compressionStart) / (DARKCHAIN.burst - DARKCHAIN.compressionStart));
			radius = anchor * (1 - (1 - DARKCHAIN.compressionScale) * q * (.35 + .65 * q));
		}
		out.radius = radius * dcSmooth(DARKCHAIN.orbStart, DARKCHAIN.orbStart + .12, t);
		out.beat = beat;
		out.flow = Math.max(0, t - DARKCHAIN.orbStart) * .36;
		for (const [start] of DARKCHAIN_BEATS) out.flow += .03 * dcSmooth(start - .044, start + .012, t);
		out.orbAlive = dcSmooth(DARKCHAIN.orbStart, DARKCHAIN.orbStart + .1, t) * (t < DARKCHAIN.burst ? 1 : 0);
		out.blastRadius = DARKCHAIN_BEATS.at(-1)[1] + (DARKCHAIN.blastRadius - DARKCHAIN_BEATS.at(-1)[1]) * (1 - Math.pow(1 - dcClamp((t - DARKCHAIN.burst) / DARKCHAIN.blastExpand), 3));
		const jetQ = dcClamp((t - DARKCHAIN.burst - DARKCHAIN.blastExpand) / (DARKCHAIN.blastLife - DARKCHAIN.blastExpand));
		out.jetTravel = 1.25 * (1 - Math.pow(1 - jetQ, 3));
		out.jetFade = Math.pow(1 - dcClamp((t - DARKCHAIN.burst - .25) / (DARKCHAIN.blastLife - .25)), 2);
		const warpAge = t - DARKCHAIN.burst, warpQ = dcClamp(warpAge / DARKCHAIN.warpLife);
		out.warpFade = warpAge >= 0 ? Math.pow(1 - warpQ, 1.25) : 0;
		out.warpKick = warpAge >= 0 && warpAge < DARKCHAIN.warpLife ? Math.sin(warpQ * Math.PI * 2 * DARKCHAIN.warpCycles) * Math.exp(-warpQ * 3) : 0;
		out.waveRadius = DARKCHAIN_BEATS.at(-1)[1] + (DARKCHAIN.waveRadius - DARKCHAIN_BEATS.at(-1)[1]) * (1 - Math.pow(1 - dcClamp((t - DARKCHAIN.burst) / DARKCHAIN.waveExpand), 5));
		return out;
	}
	function darkchainArcState(time, slot, out = {}) {
		time = Math.round(time * 1e6) / 1e6;
		const period = 19e4 + slot * 13e3, offset = Math.round(DARKCHAIN.orbStart * 1e6) + slot * 27e3;
		const stamp = Math.round(Math.min(time, DARKCHAIN.burst) * 1e6), event = Math.floor((stamp - offset) / period);
		const age = (stamp - offset - event * period) / 1e6, duration = (50 + ((event * 7 + slot * 3) % 5 + 5) % 5 * 10) / 1e3;
		out.event = Math.max(0, event);
		out.age = age;
		out.duration = duration;
		out.alpha = time >= DARKCHAIN.burst ? 1 - dcSmooth(.04, DARKCHAIN.arcLife, time - DARKCHAIN.burst) : event >= 0 && age < duration ? 1 : 0;
		out.flash = time >= DARKCHAIN.burst ? 1 - dcSmooth(.012, .04, time - DARKCHAIN.burst) : 0;
		return out;
	}
	function darkchainTension(time) {
		const q = dcClamp((time - DARKCHAIN.chainEnd) / DARKCHAIN.chainSettle);
		return Math.exp(-1.6 * q) * Math.cos(q * Math.PI * 2) * (1 - dcSmooth(.75, 1, q));
	}
	function sampleDarkchainChain(chain, u, time, out = [
		0,
		0,
		0
	]) {
		for (let k = 0; k < 3; k++) out[k] = chain.start[k] + (chain.end[k] - chain.start[k]) * u;
		const bend = darkchainTension(time), radial = Math.sin(u * Math.PI) * DARKCHAIN.chainBend * bend, side = Math.sin(u * Math.PI * 2) * .16 * bend;
		out[0] += Math.cos(chain.angle) * radial - Math.sin(chain.angle) * side;
		out[2] += Math.sin(chain.angle) * radial + Math.cos(chain.angle) * side;
		return out;
	}
	function darkchainBreakTime(chain, u) {
		return chain.impactTime + Math.abs(u - chain.impactU) / Math.max(chain.impactU, 1 - chain.impactU) * DARKCHAIN.breakTravel;
	}
	function darkchainLayout(seed) {
		let state = seed >>> 0;
		const random = () => {
			state = state * 1664525 + 1013904223 >>> 0;
			return state / 4294967296;
		};
		const chains = [], tau = Math.PI * 2;
		for (let i = 0; i < DARKCHAIN.chains; i++) {
			const angle = (i + .5) * tau / DARKCHAIN.chains + (random() - .5) * .08, tier = i % 2;
			const sourceRadius = tier ? DARKCHAIN.upperRadius : DARKCHAIN.lowerRadius, targetRadius = tier ? DARKCHAIN.lowerRadius : DARKCHAIN.upperRadius;
			const rootRadius = Math.sqrt(.04 + random() * (.82 * .82 - .04)) * sourceRadius, endAngle = angle + (random() - .5) * .1, endRadius = Math.sqrt(.04 + random() * (.82 * .82 - .04)) * targetRadius;
			const chain = {
				tier,
				angle,
				phase: random() * tau,
				start: [
					0,
					DARKCHAIN.baseY + tier * DARKCHAIN.height,
					0
				],
				end: [
					0,
					DARKCHAIN.baseY + (1 - tier) * DARKCHAIN.height,
					0
				],
				parameters: [],
				fragments: [],
				length: 0,
				count: 0,
				pitch: 0
			};
			for (let attempt = 0; attempt <= 20; attempt++) {
				const blend = attempt / 20, r0 = rootRadius + (.82 * sourceRadius - rootRadius) * blend, r1 = endRadius + (.82 * targetRadius - endRadius) * blend;
				chain.start[0] = Math.cos(angle) * r0;
				chain.start[2] = Math.sin(angle) * r0;
				chain.end[0] = Math.cos(endAngle) * r1;
				chain.end[2] = Math.sin(endAngle) * r1;
				const dx = chain.end[0] - chain.start[0], dy = chain.end[1] - chain.start[1], dz = chain.end[2] - chain.start[2];
				const u = dcClamp(-(chain.start[0] * dx + (chain.start[1] - DARKCHAIN.centerY) * dy + chain.start[2] * dz) / (dx * dx + dy * dy + dz * dz));
				if (Math.hypot(chain.start[0] + dx * u, chain.start[1] + dy * u - DARKCHAIN.centerY, chain.start[2] + dz * u) >= 1.98) break;
			}
			chain.length = Math.hypot(...chain.end.map((v, k) => v - chain.start[k]));
			chain.count = Math.min(DARKCHAIN.maxLinks, Math.max(16, Math.ceil(chain.length / .18) + 1));
			chain.pitch = chain.length / (chain.count - 1);
			for (let j = 0; j < chain.count; j++) chain.parameters.push(j / (chain.count - 1));
			const delta = chain.end.map((v, k) => v - chain.start[k]);
			chain.impactU = dcClamp(-(chain.start[0] * delta[0] + (chain.start[1] - DARKCHAIN.centerY) * delta[1] + chain.start[2] * delta[2]) / (chain.length * chain.length));
			const closest = sampleDarkchainChain(chain, chain.impactU, DARKCHAIN.burst), distance = Math.hypot(closest[0], closest[1] - DARKCHAIN.centerY, closest[2]);
			const fraction = dcClamp((distance - DARKCHAIN_BEATS.at(-1)[1]) / (DARKCHAIN.blastRadius - DARKCHAIN_BEATS.at(-1)[1]));
			chain.impactTime = DARKCHAIN.burst + DARKCHAIN.blastExpand * (1 - Math.cbrt(1 - fraction));
			chains.push(chain);
		}
		for (const chain of chains) for (let first = 0; first < chain.count;) {
			const count = Math.min(chain.count - first, [
				1,
				2,
				3,
				5
			][Math.floor(random() * 4)]), scale = [
				.55,
				.75,
				1,
				1.25,
				1.5
			][Math.floor(random() * 5)];
			chain.fragments.push({
				first,
				count,
				center: (first + (count - 1) * .5) / (chain.count - 1),
				scale
			});
			first += count;
		}
		return chains;
	}
	const DARKCHAIN_GLYPHS = Object.freeze([
		[
			[
				-.5,
				-.8,
				-.5,
				.8
			],
			[
				-.5,
				.8,
				.5,
				.8
			],
			[
				-.5,
				.15,
				.35,
				.15
			],
			[
				.35,
				.15,
				.35,
				-.3
			]
		],
		[
			[
				-.5,
				.8,
				.5,
				.8
			],
			[
				.5,
				.8,
				-.4,
				0
			],
			[
				-.4,
				0,
				.45,
				-.15
			],
			[
				.45,
				-.15,
				-.4,
				-.8
			]
		],
		[
			[
				0,
				-.8,
				0,
				.75
			],
			[
				-.55,
				.45,
				0,
				.1
			],
			[
				.55,
				.65,
				0,
				.1
			],
			[
				-.55,
				.45,
				-.55,
				.8
			]
		],
		[
			[
				-.55,
				-.35,
				0,
				.8
			],
			[
				0,
				.8,
				.55,
				-.35
			],
			[
				.55,
				-.35,
				-.55,
				-.35
			],
			[
				0,
				-.35,
				0,
				-.8
			]
		],
		[
			[
				-.5,
				-.7,
				-.5,
				.1
			],
			[
				-.5,
				.1,
				.05,
				.7
			],
			[
				0,
				-.7,
				0,
				0
			],
			[
				0,
				0,
				.55,
				.6
			]
		],
		[
			[
				-.45,
				.8,
				.35,
				.35
			],
			[
				.35,
				.35,
				-.35,
				-.1
			],
			[
				-.35,
				-.1,
				.45,
				-.8
			]
		],
		[
			[
				-.55,
				-.8,
				.55,
				-.8
			],
			[
				.55,
				-.8,
				.55,
				.75
			],
			[
				.55,
				.75,
				-.5,
				.75
			],
			[
				-.5,
				.75,
				-.5,
				-.3
			],
			[
				-.5,
				-.3,
				.15,
				-.3
			],
			[
				.15,
				-.3,
				.15,
				.25
			]
		],
		[
			[
				0,
				.8,
				.5,
				.2
			],
			[
				.5,
				.2,
				0,
				-.4
			],
			[
				0,
				-.4,
				-.5,
				.2
			],
			[
				-.5,
				.2,
				0,
				.8
			],
			[
				0,
				-.4,
				.3,
				-.8
			]
		],
		[
			[
				-.5,
				.6,
				.05,
				0
			],
			[
				.05,
				0,
				-.5,
				-.6
			],
			[
				-.5,
				-.6,
				-.5,
				.6
			],
			[
				.05,
				0,
				.55,
				.6
			],
			[
				.55,
				.6,
				.55,
				-.6
			],
			[
				.55,
				-.6,
				.05,
				0
			]
		],
		[
			[
				-.45,
				-.8,
				-.45,
				.8
			],
			[
				.45,
				-.8,
				.45,
				.8
			],
			[
				-.45,
				.5,
				.45,
				.5
			],
			[
				-.45,
				0,
				.45,
				0
			],
			[
				-.45,
				-.5,
				.45,
				-.5
			]
		],
		[
			[
				-.55,
				-.6,
				-.35,
				.8
			],
			[
				-.2,
				-.7,
				0,
				.7
			],
			[
				.15,
				-.8,
				.35,
				.6
			],
			[
				.5,
				-.8,
				.6,
				.5
			]
		],
		[
			[
				-.55,
				.7,
				.55,
				.7
			],
			[
				.55,
				.7,
				0,
				.1
			],
			[
				0,
				.1,
				-.55,
				.7
			],
			[
				0,
				.1,
				0,
				-.8
			],
			[
				-.4,
				-.35,
				0,
				-.6
			]
		],
		[
			[
				-.5,
				.8,
				-.5,
				-.65
			],
			[
				-.5,
				-.65,
				.35,
				-.65
			],
			[
				.35,
				-.65,
				.35,
				.1
			],
			[
				.35,
				.1,
				-.05,
				.1
			],
			[
				-.05,
				.1,
				-.05,
				.55
			]
		],
		[
			[
				-.5,
				-.8,
				-.5,
				.8
			],
			[
				-.5,
				.8,
				.4,
				.5
			],
			[
				.4,
				.5,
				-.5,
				.1
			],
			[
				-.5,
				.1,
				.55,
				-.8
			]
		],
		[
			[
				-.55,
				.8,
				-.1,
				.45
			],
			[
				-.1,
				.45,
				-.5,
				.05
			],
			[
				-.5,
				.05,
				-.1,
				-.45
			],
			[
				.05,
				.45,
				.5,
				.05
			],
			[
				.5,
				.05,
				.1,
				-.45
			],
			[
				.1,
				-.45,
				.55,
				-.8
			]
		],
		[
			[
				0,
				.8,
				-.5,
				.35
			],
			[
				-.5,
				.35,
				0,
				-.1
			],
			[
				0,
				-.1,
				.5,
				.35
			],
			[
				.5,
				.35,
				0,
				.8
			],
			[
				0,
				-.1,
				0,
				-.8
			],
			[
				-.4,
				-.5,
				.4,
				-.5
			]
		],
		[
			[
				-.5,
				-.8,
				.5,
				.8
			],
			[
				-.5,
				.8,
				.5,
				-.8
			],
			[
				-.5,
				.8,
				-.5,
				.35
			],
			[
				.5,
				-.8,
				.5,
				-.35
			]
		],
		[
			[
				-.5,
				.65,
				.5,
				.65
			],
			[
				.5,
				.65,
				.1,
				.1
			],
			[
				.1,
				.1,
				.5,
				-.65
			],
			[
				.5,
				-.65,
				-.5,
				-.65
			],
			[
				-.5,
				-.65,
				-.1,
				-.1
			],
			[
				-.1,
				-.1,
				-.5,
				.65
			]
		],
		[
			[
				0,
				.8,
				0,
				-.8
			],
			[
				-.55,
				.45,
				0,
				.1
			],
			[
				.55,
				.45,
				0,
				.1
			],
			[
				-.55,
				-.2,
				0,
				-.55
			],
			[
				.55,
				-.2,
				0,
				-.55
			]
		],
		[
			[
				-.5,
				.8,
				.1,
				.8
			],
			[
				.1,
				.8,
				.5,
				.35
			],
			[
				.5,
				.35,
				-.4,
				.35
			],
			[
				-.4,
				.35,
				-.4,
				-.35
			],
			[
				-.4,
				-.35,
				.4,
				-.35
			],
			[
				.4,
				-.35,
				.4,
				-.8
			]
		],
		[
			[
				-.5,
				.75,
				-.1,
				.75
			],
			[
				-.1,
				.75,
				.4,
				.15
			],
			[
				.4,
				.15,
				0,
				-.65
			],
			[
				0,
				-.65,
				-.5,
				-.65
			],
			[
				-.5,
				-.65,
				-.5,
				.1
			],
			[
				-.5,
				.1,
				.4,
				.15
			]
		],
		[
			[
				-.5,
				.8,
				.45,
				.35
			],
			[
				.45,
				.35,
				-.5,
				-.1
			],
			[
				-.5,
				-.1,
				.45,
				-.55
			],
			[
				-.5,
				-.55,
				.1,
				-.8
			]
		],
		[
			[
				-.5,
				-.8,
				-.5,
				.4
			],
			[
				-.5,
				.4,
				0,
				.8
			],
			[
				0,
				.8,
				.5,
				.4
			],
			[
				.5,
				.4,
				.5,
				-.8
			],
			[
				0,
				-.5,
				0,
				.35
			],
			[
				-.5,
				-.1,
				.5,
				-.1
			]
		],
		[
			[
				-.55,
				.7,
				.55,
				.7
			],
			[
				-.55,
				.2,
				.55,
				.2
			],
			[
				-.55,
				-.3,
				.55,
				-.3
			],
			[
				-.55,
				-.8,
				.55,
				-.8
			],
			[
				.35,
				-.8,
				-.1,
				-.3
			]
		]
	].map((glyph) => Object.freeze(glyph.map((stroke) => Object.freeze(stroke)))));
	function buildDarkchainEffect({ THREE, spec, cap, uniforms, materials, animated, mesh, instanced, shader, output }) {
		if (spec.id !== "darkchain-detonation") return false;
		const layout = darkchainLayout(spec.seed), motion = {}, stages = [];
		const shared = {
			uJetTravel: { value: 0 },
			uJetFade: { value: 1 },
			uWarpKick: { value: 0 },
			uWarpFade: { value: 0 },
			uChainTension: { value: 1 },
			uFlow: { value: 0 },
			uOrbRadius: { value: 0 },
			uBeat: { value: 0 },
			uOrbAlive: { value: 0 },
			uBlastRadius: { value: DARKCHAIN_BEATS.at(-1)[1] },
			uWaveRadius: { value: DARKCHAIN_BEATS.at(-1)[1] }
		};
		const constants = Object.entries(DARKCHAIN).map(([key, value]) => `const float DC_${key}=${Number(value).toFixed(6)};`).join("\n");
		const releaseRadius = DARKCHAIN_BEATS.at(-1)[1];
		const common = `const float DC_coreReleaseRadius=${darkchainState(DARKCHAIN.burst).radius.toFixed(6)};const float DC_releaseRadius=${releaseRadius.toFixed(6)};uniform float uJetTravel,uJetFade,uWarpKick,uWarpFade,uTime,uChainTension,uFlow,uOrbRadius,uBeat,uOrbAlive,uBlastRadius,uWaveRadius;const float TAU=6.28318530718;${constants}
    float hash21(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float noise21(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+1.0),f.x),f.y);}
    float mist(vec2 p){return noise21(p)*.57+noise21(p*2.07+3.1)*.29+noise21(p*4.13-1.7)*.14;}
    float charge(){return smoothstep(DC_orbStart,DC_burst,uTime);}
    float hash31(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
    float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(mix(hash31(i),hash31(i+vec3(1,0,0)),f.x),mix(hash31(i+vec3(0,1,0)),hash31(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash31(i+vec3(0,0,1)),hash31(i+vec3(1,0,1)),f.x),mix(hash31(i+vec3(0,1,1)),hash31(i+vec3(1,1,1)),f.x),f.y),f.z);}
  `;
		const material = (fragment, vertex, additive = true, extra = {}) => {
			const m = shader(common + "uniform vec3 uColor;\n" + fragment, common + vertex, {
				...shared,
				...extra
			}, additive);
			m.userData.ownLifecycle = true;
			m.forceSinglePass = true;
			return m;
		};
		const add = (geometry, m, name, order, start, end) => {
			const object = mesh(geometry, m, order);
			object.name = name;
			stages.push({
				object,
				start,
				end
			});
			return object;
		};
		function instances(base, attributes, count) {
			const g = new THREE.InstancedBufferGeometry();
			g.setIndex(base.index.clone());
			for (const [key, a] of Object.entries(base.attributes)) g.setAttribute(key, a.clone());
			base.dispose();
			for (const [key, [values, n]] of Object.entries(attributes)) g.setAttribute(key, new THREE.InstancedBufferAttribute(values, n));
			g.instanceCount = count;
			return g;
		}
		const sigilVertex = `varying vec2 vDisk;uniform float uTier;
    void main(){vDisk=position.xy;float t=clamp(uTime/DC_chainStart,0.0,1.0),pop=1.0-pow(1.0-t,3.0)+sin(t*3.14159265)*.18;vec3 p=vec3(position.x*mix(DC_lowerRadius,DC_upperRadius,uTier)*pop,DC_baseY+uTier*DC_height,position.y*mix(DC_lowerRadius,DC_upperRadius,uTier)*pop);gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize,1.0);}`;
		const glyphStrokes = /* @__PURE__ */ new Float32Array(768);
		for (let g = 0; g < 24; g++) for (let i = 0; i < 8; i++) glyphStrokes.set(DARKCHAIN_GLYPHS[g][i] ?? [
			4,
			4,
			4,
			4
		], (g * 8 + i) * 4);
		const sigilFragment = `varying vec2 vDisk;uniform float uTier;uniform vec4 uGlyphs[192];
    vec2 line(float d,float w){float aa=max(fwidth(d),.001),distance=abs(d);return vec2(1.0-smoothstep(w,w+aa,distance),exp(-pow(distance/(w*3.4+aa*1.5),1.5)));}
    vec2 segment(vec2 p,vec2 a,vec2 b,float width){vec2 v=b-a;return line(length(p-a-v*clamp(dot(p-a,v)/max(dot(v,v),.000001),0.0,1.0)),width);}
    vec2 magicLetter(vec2 p,float glyph){vec2 ink=vec2(0);for(int i=0;i<8;i++){vec4 stroke=uGlyphs[int(glyph)*8+i];ink=max(ink,segment(p,stroke.xy,stroke.zw,.065));}return ink;}
    void main(){float r=length(vDisk),a=atan(vDisk.y,vDisk.x),turn=uTime*.44*(uTier*2.0-1.0);
      vec2 edge=line(r-.965,.0035)+line(r-.935,.0025)*.8;
      vec2 frame=line(r-.84,.0025),hub=line(r-.23,.0025)+line(r-.205,.0018)*.7,glyphs=vec2(0),ornament=line(r-.30,.0015)+line(r-.545,.0015)+line(r-.615,.0015);
      for(int i=0;i<3;i++){
        float angle=1.57079633+float(i)*TAU/3.0,next=angle+TAU/3.0;
        vec2 axis=vec2(cos(angle),sin(angle)),other=vec2(cos(next),sin(next)),vertex=axis*.84,node=axis*.42;
        frame=max(frame,segment(vDisk,vertex,other*.84,.0025));
        frame=max(frame,segment(vDisk,axis*.23,vertex,.002));
        float corner=length(vDisk-vertex);frame=max(frame,(line(corner-.34,.002)+line(corner-.395,.002))*(1.0-smoothstep(.838,.845,r)));
        float small=length(vDisk-node);hub=max(hub,line(small-.115,.003));ornament=max(ornament,line(small-.095,.0015));
        float ticksAround=atan(vDisk.y-vertex.y,vDisk.x-vertex.x);ornament=max(ornament,line(sin(ticksAround*24.0),.07)*smoothstep(.348,.353,corner)*(1.0-smoothstep(.381,.387,corner))*(1.0-smoothstep(.838,.845,r)));
        vec2 q=vDisk-node;float rotation=angle+turn;q=mat2(cos(rotation),-sin(rotation),sin(rotation),cos(rotation))*q;
        vec2 symbol=line(length(q-vec2(.012,0))-.035,.004)*(1.0-smoothstep(.05,.055,q.x));
        symbol=max(symbol,segment(q,vec2(-.018,-.025),vec2(-.05,-.065),.004));symbol=max(symbol,segment(q,vec2(-.01,.03),vec2(-.045,.065),.004));symbol=max(symbol,segment(q,vec2(.04,0),vec2(.073,0),.004));glyphs=max(glyphs,symbol);
        hub=max(hub,segment(vDisk,-axis*.195,axis*.195,.0018));
      }
      // Match the inner inscription ring speed, with the opposite direction.
      // Wrap before glyph lookup so rotation cannot produce negative glyph indices.
      float letterPosition=fract((a+turn*.35)/TAU+.5)*60.0,letterIndex=floor(letterPosition);
      float glyph=mod(letterIndex*7.0+floor(letterIndex/24.0)*5.0+uTier*11.0,24.0);
      vec2 runes=vec2(0);if(abs(r-.885)<.045)runes=magicLetter(vec2((fract(letterPosition)-.5)*2.0,(r-.885)/.035),glyph);
      vec2 ticks=line(sin(a*48.0),.08)*smoothstep(.242,.245,r)*(1.0-smoothstep(.258,.261,r));
      for(int i=0;i<6;i++){
        float angle=(float(i)+.5)*TAU/6.0;vec2 axis=vec2(cos(angle),sin(angle)),side=vec2(-axis.y,axis.x),local=vec2(dot(vDisk,axis)-.63,dot(vDisk,side));
        ornament=max(ornament,line(abs(local.x)+abs(local.y)-.032,.0018));
        ornament=max(ornament,segment(vDisk,axis*.667,axis*.79,.0014));
        ornament=max(ornament,line(length(vDisk-axis*.79)-.012,.0017));
      }
      float innerPosition=((a-turn*.35)/TAU+.5)*48.0,innerIndex=floor(innerPosition);vec2 script=vec2(0);
      if(abs(r-.579)<.027)script=magicLetter(vec2((fract(innerPosition)-.5)*2.0,(r-.579)/.019),mod(innerIndex*11.0+floor(innerIndex/24.0)*7.0+uTier*5.0+240.0,24.0));
      ornament=max(ornament,script*.8);
      vec2 ink=edge*.8+frame*.60+hub*.65+glyphs*.80+runes*.42+(ticks*.35+ornament*.45)*min(uDetail,1.25);
      float life=smoothstep(0.0,.18,uTime)*(1.0-smoothstep(DC_burst+.08,DC_burst+.60,uTime))*smoothstep(-.04,.12,uTime/.35-fract(a/TAU+.5)*.35);
      float dim=1.0-smoothstep(DC_orbStart,DC_orbStart+.35,uTime)*.35;
      float core=smoothstep(.08,.30,ink.x),halo=clamp(ink.y*.8-ink.x*.45,0.0,1.0)*dim;
      float alpha=max(core,halo*.85)*life;if(r>1.0||alpha<.002)discard;
      float hue=smoothstep(-.75,.75,dot(vDisk,vec2(.8,.6)));
      vec3 black=vec3(.00012,.00008,.0002),corona=mix(vec3(1.0,.002,.035),uColor,hue)*(.90+uBeat*.14);
      gl_FragColor=vec4(mix(corona,black,core),alpha);${output}}`;
		for (let tier = 0; tier < 2; tier++) add(new THREE.PlaneGeometry(2, 2), material(sigilFragment, sigilVertex, false, {
			uTier: { value: tier },
			uGlyphs: { value: glyphStrokes }
		}), "darkchain-sigil-" + tier, 1, 0, DARKCHAIN.burst + .6);
		const capacity = DARKCHAIN.chains * DARKCHAIN.maxLinks, attrs = {
			aLink: [new Float32Array(capacity * 4), 4],
			aBreak: [new Float32Array(capacity * 4), 4],
			aStart: [new Float32Array(capacity * 4), 4],
			aEnd: [new Float32Array(capacity * 3), 3],
			aShock: [new Float32Array(capacity * 3), 3]
		};
		let count = 0;
		for (const chain of layout) for (let piece = 0; piece < chain.fragments.length; piece++) {
			const fragment = chain.fragments[piece];
			for (let j = fragment.first; j < fragment.first + fragment.count; j++, count++) {
				attrs.aLink[0].set([
					chain.parameters[j],
					j,
					chain.pitch / .18,
					chain.angle
				], count * 4);
				attrs.aBreak[0].set([
					fragment.center,
					piece,
					chain.phase,
					fragment.scale
				], count * 4);
				attrs.aStart[0].set([...chain.start, chain.phase], count * 4);
				attrs.aEnd[0].set(chain.end, count * 3);
				attrs.aShock[0].set([
					chain.impactU,
					chain.impactTime,
					Math.max(chain.impactU, 1 - chain.impactU)
				], count * 3);
			}
		}
		const links = instances(new THREE.PlaneGeometry(1, 1), attrs, count);
		links.userData.darkchainLayout = layout;
		const linkVertex = `attribute vec4 aLink,aStart,aBreak;attribute vec3 aEnd,aShock;uniform float uHalo;varying float vAlive,vAlong,vFlight;varying vec2 vLink;
    vec3 path(float u){float tension=uChainTension;if(abs(tension)<.00001)return mix(aStart.xyz,aEnd,u);vec3 radial=vec3(cos(aLink.w),0,sin(aLink.w)),side=vec3(-sin(aLink.w),0,cos(aLink.w));return mix(aStart.xyz,aEnd,u)+(radial*sin(u*3.14159265)*DC_chainBend+side*sin(u*TAU)*.16)*tension;}
    vec3 spinFragment(vec3 v,vec3 axis,float angle){return v*cos(angle)+cross(axis,v)*sin(angle)+axis*dot(axis,v)*(1.0-cos(angle));}
    void main(){float u=aLink.x;vAlong=u;vLink=position.xy*vec2(.29,.41);
      float reach=mix(-.025,1.025,smoothstep(DC_chainStart,DC_chainEnd,uTime)),grow=smoothstep(u-.02,u+.02,reach)*step(DC_chainStart,uTime);
      vec3 center=path(u),delta=path(min(1.0,u+.002))-path(max(0.0,u-.002)),up=normalize(delta);
      float stretch=length(delta)/((min(1.0,u+.002)-max(0.0,u-.002))*length(aEnd-aStart.xyz));
      vec3 chunk=path(aBreak.x),radial=chunk-vec3(0,DC_centerY,0);float hitTime=aShock.y+abs(aBreak.x-aShock.x)/aShock.z*DC_breakTravel;vFlight=uTime-hitTime;
      float flight=max(0.0,vFlight),seed=fract(sin(aBreak.y*17.1+aBreak.z*31.7)*437.31),spin=flight*(4.0+seed*5.0),fragmentScale=mix(1.0,aBreak.w*DC_fragmentScale,smoothstep(0.0,.08,flight));
      vec3 axis=normalize(vec3(cos(seed*TAU),.35,sin(seed*TAU)));
      vec3 p=chunk+spinFragment((center-chunk)*fragmentScale,axis,spin)+normalize(radial)*((DC_fragmentImpulse+seed*DC_fragmentSpread)/sqrt(aBreak.w))*(1.0-exp(-flight*2.2))/2.2+vec3(0,-1.4*flight*flight,0);
      vec4 mv=modelViewMatrix*vec4(p*uSize,1.0);vec3 direction=(modelViewMatrix*vec4(spinFragment(up,axis,spin),0)).xyz;
      float perspective=1.0-step(.5,projectionMatrix[3][3]);vec2 projected=direction.xy-mv.xy*(direction.z/mv.z)*perspective;
      vec2 heading=normalize(projected+vec2(.000001,0)),across=vec2(heading.y,-heading.x);
      float foreshorten=clamp(length(projected)/max(length(direction),.000001),.22,1.0),narrow=mix(1.0,.58,mod(aLink.y,2.0));
      float scale=uSize*length(modelViewMatrix[0].xyz)*aLink.z*fragmentScale*grow;
      mv.xy+=(across*vLink.x*narrow+heading*vLink.y*stretch*foreshorten)*scale;
      vAlive=grow*(1.0-smoothstep(4.35,4.98,uTime));gl_Position=projectionMatrix*mv;
    }`;
		const linkFragment = `uniform float uHalo;varying float vAlive,vAlong,vFlight;varying vec2 vLink;
    void main(){if(vAlive<.005)discard;vec2 radii=vec2(.078,.1209),q=vLink/radii;float r=length(q);
      float d=(r-1.0)*r/max(length(vLink/(radii*radii)),.00001),aa=max(fwidth(d),.0005);
      float body=1.0-smoothstep(.017,.019+aa,abs(d));
      float running=1.0-step(DC_burst,uTime),head=fract(uFlow*.8),band=exp(-pow((vAlong-head)*22.0,2.0));
      float hit=step(0.0,vFlight)*(1.0-smoothstep(.008,.046,vFlight)),hot=band*(.02+uBeat*.02)*running+hit*.12;
      if(uHalo<.5){if(r<.001||hash21(gl_FragCoord.xy)>body*vAlive)discard;
        float light=.2+.8*max(0.0,dot(normalize(q),normalize(vec2(-.3,.8))));
        // Keep the solid link neutral black; all purple energy belongs to the halo.
        vec3 color=vec3(.00035)+vec3(.0008)*light+vec3(.0015)*hit;
        gl_FragColor=vec4(color,1.0);
      }else{float cardFade=(1.0-smoothstep(.125,.145,abs(vLink.x)))*(1.0-smoothstep(.180,.205,abs(vLink.y)));
        float halo=exp(-pow(abs(d)/.040,2.0))*(1.0-body)*cardFade,alpha=halo*(.72+hot*.35)*vAlive*(.75+.25*min(uDetail,1.5));
        if(r<.001||alpha<.003)discard;gl_FragColor=vec4(uColor,alpha);
      }
      ${output}
    }`;
		for (let halo = 0; halo < 2; halo++) {
			const m = material(linkFragment, linkVertex, halo === 1, { uHalo: { value: halo } });
			m.side = THREE.FrontSide;
			if (!halo) {
				m.transparent = false;
				m.depthWrite = true;
			}
			add(links, m, halo ? "darkchain-chain-glow" : "darkchain-chain-body", halo ? 3 : 0, DARKCHAIN.chainStart, 5);
		}
		const anchors = new Float32Array(layout.length * 2 * 4), releases = new Float32Array(layout.length * 2);
		layout.forEach((c, i) => {
			anchors.set([...c.start, 0], i * 8);
			anchors.set([...c.end, 1], i * 8 + 4);
			releases[i * 2] = darkchainBreakTime(c, c.fragments[0].center);
			releases[i * 2 + 1] = darkchainBreakTime(c, c.fragments.at(-1).center);
		});
		add(instances(new THREE.PlaneGeometry(1, 1), {
			aAnchor: [anchors, 4],
			aRelease: [releases, 1]
		}, layout.length * 2), material(`varying vec2 vUv;varying float vArrival,vRelease;void main(){vec2 p=(vUv-.5)*2.0;float r=length(p),a=atan(p.y,p.x),ring=exp(-pow((r-.62)*18.0,2.0)),rays=pow(.5+.5*cos(a*6.0),12.0)*exp(-pow((r-.76)*10.0,2.0));float alpha=(ring*.7+rays*.4+exp(-r*r*9.0)*.25)*smoothstep(vArrival,vArrival+.12,uTime)*(1.0-smoothstep(vRelease,vRelease+.08,uTime))*(.55+step(vRelease,uTime)*.45);if(alpha<.003)discard;gl_FragColor=vec4(mix(uColor,vec3(.8,.62,1),ring*.25),alpha);${output}}`, `attribute vec4 aAnchor;attribute float aRelease;varying vec2 vUv;varying float vArrival,vRelease;void main(){vUv=uv;vRelease=aRelease;vArrival=mix(DC_chainStart,DC_chainEnd-.02,aAnchor.w);vec3 p=aAnchor.xyz+vec3(position.x*.4,.007,position.y*.4);gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize,1.0);}`), "darkchain-root-seals", 3, DARKCHAIN.chainStart, DARKCHAIN.burst + DARKCHAIN.blastExpand + DARKCHAIN.breakTravel + .08);
		const orbGeometry = new THREE.SphereGeometry(1, 96, 40);
		const coreMaterial = material(`varying vec3 vLocal,vNormal,vView;
    void main(){if(uOrbAlive<.003)discard;vec3 p=normalize(vLocal);float energyTime=max(0.0,uTime-DC_orbStart),turn=-energyTime*.90;
      p.xz=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*p.xz;
      float tilt=sin(energyTime*1.4)*.28;p.yz=mat2(cos(tilt),-sin(tilt),sin(tilt),cos(tilt))*p.yz;
      vec3 churn=vec3(sin(p.y*3.1+energyTime*2.1),sin(p.z*2.7-energyTime*1.7),cos(p.x*3.4+energyTime*1.9))*.24;
      float field=noise3(p*2.35+churn+vec3(.4+energyTime*.16,energyTime*.32,1.7-energyTime*.21)),fine=noise3(p*4.3-churn*.7+vec3(6.2,1.3+energyTime*.23,-energyTime*.28));
      field+=(fine-.5)*.07;float aa=max(fwidth(field),.0015),boundary=abs(field-.515);
      float membrane=smoothstep(.36,.405,field)*(1.0-smoothstep(.505,.52,field));
      float edge=1.0-smoothstep(.003,.009+aa,boundary);
      float diffusion=exp(-boundary*38.0),pulse=.72+uBeat*.38;
      float hue=smoothstep(-.7,.7,p.x*.7+p.y*.4+sin(uFlow*.3)*.25);
      vec3 violet=uColor,crimson=vec3(1.0,.002,.035),energy=mix(crimson,violet,hue);
      // Broad translucent-looking masses are shaded on the existing opaque core;
      // dark cavities preserve depth and readability without scene refraction.
      vec3 color=vec3(.0008,.0003,.002)+uColor*.006;
      color+=energy*(membrane*.19+diffusion*.34)*pulse;
      color+=energy*1.35*edge*(1.05+uBeat*.55);
      float folded=dot(p,vec3(.7,.45,.4))+.21*abs(p.y*3.0-.4)-.19*abs(p.z*4.0+.7)-.12;
      float fissure=(1.0-smoothstep(.002,.006+fwidth(folded),abs(folded)))*smoothstep(.56,.68,fine);
      color+=mix(energy,vec3(1,.30,.38),.15)*fissure*(.10+uBeat*.4)*min(uDetail,1.25);
      // Broad traveling energy outline stays on the opaque core: no extra shell or draw.
      vec3 surface=normalize(vLocal);float facing=abs(dot(normalize(vNormal),normalize(vView)));
      float outlineWave=sin(dot(surface,vec3(5.0,7.0,-4.0))-energyTime*6.0)+.35*sin(dot(surface,vec3(-8.0,3.0,6.0))+energyTime*9.0);
      float width=clamp(.52+outlineWave*.475,.20,.78),band=1.0-smoothstep(width-.09,width+.035,facing);
      color=mix(color,vec3(.00010,.00006,.00016),band);
      if(hash21(gl_FragCoord.xy)>uOrbAlive)discard;gl_FragColor=vec4(color,1);${output}}`, `varying vec3 vLocal,vNormal,vView;void main(){vLocal=position;float warp=1.0+DC_orbWarp*sin(position.y*7.0+uFlow*2.0)*sin(position.x*5.0-position.z*4.0);vec3 p=position*uOrbRadius*warp+vec3(0,DC_centerY,0);vec4 mv=modelViewMatrix*vec4(p*uSize,1);vNormal=normalize(normalMatrix*normal);vView=-mv.xyz;gl_Position=projectionMatrix*mv;}`, false);
		coreMaterial.side = THREE.FrontSide;
		coreMaterial.transparent = false;
		coreMaterial.depthWrite = true;
		add(orbGeometry, coreMaterial, "darkchain-orb-body", 0, DARKCHAIN.orbStart, DARKCHAIN.burst);
		const coreHaloMaterial = material(`varying vec2 vHalo;void main(){float r=length(vHalo)*1.45;
      if(uTime>=DC_burst){float age=uTime-DC_burst,fade=1.0-smoothstep(.008,DC_coreFlashLife,age),light=exp(-r*r*5.5)*(1.0-smoothstep(.65,1.2,r));if(light*fade<.003)discard;vec3 corona=mix(vec3(.8,.001,.06),uColor,smoothstep(.12,.85,r));vec3 hot=mix(corona,vec3(1.0,.42,.68),1.0-smoothstep(.08,.36,r));gl_FragColor=vec4(hot*8.0,light*fade*.95);${output} return;}if(uOrbAlive<.003||r>1.45)discard;float glow=exp(-pow((r-.98)/.20,2.0))*(1.0-smoothstep(1.18,1.45,r));float alpha=glow*(.52+uBeat*.18)*uOrbAlive*(.8+.2*min(uDetail,1.5));if(alpha<.003)discard;gl_FragColor=vec4(uColor,alpha);${output}}`, `varying vec2 vHalo;void main(){vHalo=uv*2.0-1.0;vec4 center=modelViewMatrix*vec4(vec3(0,DC_centerY,0)*uSize,1);center.xy+=position.xy*(uTime>=DC_burst?DC_releaseRadius:uOrbRadius)*2.9*uSize*length(modelViewMatrix[0].xyz);gl_Position=projectionMatrix*center;}`, true);
		coreHaloMaterial.side = THREE.FrontSide;
		add(new THREE.PlaneGeometry(1, 1), coreHaloMaterial, "darkchain-orb-halo", 2, DARKCHAIN.orbStart, DARKCHAIN.burst + DARKCHAIN.coreFlashLife);
		const arcSlots = /* @__PURE__ */ new Float32Array(24), arcValues = /* @__PURE__ */ new Float32Array(24), arcState = {};
		for (let i = 0; i < 6; i++) for (let branch = 0; branch < 2; branch++) arcSlots.set([i, branch], (i * 2 + branch) * 2);
		add(instances(new THREE.PlaneGeometry(1, 1, 12, 1), { aArc: [arcSlots, 2] }, 12), material(`varying vec2 vUv;varying float vAlpha,vFlash,vFork;
    void main(){float q=abs(vUv.y*2.0-1.0),tip=smoothstep(0.0,.06,vUv.x)*(1.0-smoothstep(.83,1.0,vUv.x));
      float alpha=(1.0-smoothstep(.42,1.0,q))*tip*vAlpha*mix(1.0,.7,vFork);if(alpha<.003)discard;
      vec3 color=mix(uColor,vec3(.94,.83,1),(.46+vFlash*.4)*(1.0-smoothstep(.12,.65,q)));
      gl_FragColor=vec4(color*(1.0+vFlash*.35),alpha);${output}}`, `attribute vec2 aArc;uniform vec4 uArcs[6];uniform float uArcSeed;varying vec2 vUv;varying float vAlpha,vFlash,vFork;
    vec3 arcPoint(float u,float event,float fork){
      float seed=uArcSeed+aArc.x*19.0+event*13.0,longitude=aArc.x*TAU/6.0+hash21(vec2(seed,1))*.75,latitude=(hash21(vec2(seed,2))-.5)*1.65;
      vec3 axis=vec3(cos(longitude)*cos(latitude),sin(latitude),sin(longitude)*cos(latitude)),side=normalize(cross(axis,vec3(0,1,0))),up=cross(side,axis);
      float tilt=hash21(vec2(seed,3))*TAU;vec3 along=side*cos(tilt)+up*sin(tilt),across=cross(along,axis);
      float v=mix(u,.5+u*.36,fork),k=v*12.0,index=floor(k),jitter=mix(hash21(vec2(seed,index)),hash21(vec2(seed,index+1.0)),fract(k))-.5;
      return normalize(axis+along*((v-.5)*1.40)+across*(jitter*.32*sin(v*3.14159265)+fork*u*.46));
    }
    void main(){vUv=uv;vec4 state=uArcs[int(aArc.x)];vAlpha=state.x;vFlash=state.z;vFork=aArc.y;
      if(vAlpha<.001){gl_Position=vec4(0,0,2,1);return;}
      float b=max(0.0,uTime-DC_burst),radius=uOrbRadius*(1.035+smoothstep(0.0,.16,b)*.58);
      vec3 center=vec3(0,DC_centerY,0);
      vec4 mv=modelViewMatrix*vec4((arcPoint(uv.x,state.y,aArc.y)*radius+center)*uSize,1),a=modelViewMatrix*vec4((arcPoint(min(1.0,uv.x+.005),state.y,aArc.y)*radius+center)*uSize,1),z=modelViewMatrix*vec4((arcPoint(max(0.0,uv.x-.005),state.y,aArc.y)*radius+center)*uSize,1);
      vec2 tangent=normalize(a.xy-z.xy+vec2(.00001,0));float width=mix(.052,.024,aArc.y)*(.8+state.z*.7);
      mv.xy+=vec2(-tangent.y,tangent.x)*position.y*width*uSize*length(modelViewMatrix[0].xyz);gl_Position=projectionMatrix*mv;
    }`, true, {
			uArcs: { value: arcValues },
			uArcSeed: { value: (spec.seed >>> 0) % 4093 }
		}), "darkchain-orb-arcs", 4, DARKCHAIN.orbStart, DARKCHAIN.burst + DARKCHAIN.arcLife);
		const fieldSlots = new Float32Array(DARKCHAIN.fieldArcs * 4), fieldValues = new Float32Array(DARKCHAIN.fieldArcs * 4), fieldState = {};
		for (let i = 0; i < DARKCHAIN.fieldArcs; i++) for (let fork = 0; fork < 2; fork++) fieldSlots.set([i, fork], (i * 2 + fork) * 2);
		add(instances(new THREE.PlaneGeometry(1, 1, 20, 1), { aField: [fieldSlots, 2] }, DARKCHAIN.fieldArcs * 2), material(`varying vec2 vUv;varying float vAlpha,vFieldRed;
    void main(){float q=abs(vUv.y*2.0-1.0),tip=mix(.7,1.0,smoothstep(0.0,.08,vUv.x)*(1.0-smoothstep(.92,1.0,vUv.x)));
      float core=1.0-smoothstep(.28,.36,q),edge=exp(-pow((q-.43)*15.0,2.0)),corona=exp(-q*q*3.5);
      float alpha=max(core,max(edge,corona*.55))*vAlpha*tip;if(alpha<.005)discard;
      vec3 coronaColor=mix(mix(uColor,vec3(.67,.12,1),.25),vec3(.35,.0007,.01225),vFieldRed);
      vec3 color=mix(coronaColor*(.45+edge*.95),vec3(.0002,.0001,.0004),core);
      gl_FragColor=vec4(color,alpha);${output}}`, `attribute vec2 aField;uniform vec4 uField[36];uniform float uFieldSeed;varying vec2 vUv;varying float vAlpha,vFieldRed;
    vec3 fieldPoint(float u,float event,float fork){
      vec3 point=vec3(0.0);
      float seed=uFieldSeed+aField.x*31.7+event*17.3,angle=(aField.x+.5)*TAU/DC_fieldArcs+(hash21(vec2(seed,1))-.5)*.36;
      if(uTime>=DC_burst){
        float latitude=1.0-2.0*(aField.x+.5)/DC_fieldArcs,longitude=aField.x*2.39996323;
        vec3 direction=vec3(cos(longitude)*sqrt(1.0-latitude*latitude),latitude,sin(longitude)*sqrt(1.0-latitude*latitude));
        vec3 side=normalize(cross(direction,vec3(0,1,0))),up=cross(side,direction);
        float v=mix(u,.38+u*.52,fork),k=v*6.0,j=floor(k),age=max(0.0,uTime-DC_burst);
        float jitter=mix(hash21(vec2(seed,j)),hash21(vec2(seed,j+1.0)),fract(k))-.5;
        float distance=3.1+hash21(vec2(aField.x,uFieldSeed)) *2.05,reach=mix(1.6,distance,1.0-pow(1.0-clamp(age/.10,0.0,1.0),3.0));
        float tilt=hash21(vec2(seed,8))*TAU;vec3 along=normalize(side*cos(tilt)+up*sin(tilt)+direction*.25),across=cross(direction,along);
        float span=.48+hash21(vec2(seed,9))*.62;
        point=vec3(0,DC_centerY,0)+direction*reach+along*((v-.5)*span)+across*(jitter*.24+fork*u*.22);
      }else{
      float v=mix(u,.35+u*.38,fork),k=v*20.0,j=floor(k);
      float jag=mix(hash21(vec2(seed,j)),hash21(vec2(seed,j+1.0)),fract(k))-.5;
      float bend=sin(v*3.14159265),r=DC_lowerRadius*mix(sqrt(.015+hash21(vec2(seed,2))*.88),sqrt(.015+hash21(vec2(seed,3))*.88),v);
      angle+=v*(hash21(vec2(seed,4))-.5)*1.1+jag*.38*bend+fork*u*.38;
      point=vec3(cos(angle)*r,DC_baseY+v*DC_height,sin(angle)*r);
      }return point;
    }
    void main(){vUv=uv;vec4 state=uField[int(aField.x)];vAlpha=state.x;vFieldRed=step(DC_burst,uTime)*step(.5,hash21(vec2(aField.x,uFieldSeed+47.0)));
      if(vAlpha<.001){gl_Position=vec4(0,0,2,1);return;}
      vec4 mv=modelViewMatrix*vec4(fieldPoint(uv.x,state.y,aField.y)*uSize,1);
      vec4 ahead=modelViewMatrix*vec4(fieldPoint(min(1.0,uv.x+.002),state.y,aField.y)*uSize,1),behind=modelViewMatrix*vec4(fieldPoint(max(0.0,uv.x-.002),state.y,aField.y)*uSize,1);
      vec3 velocity=ahead.xyz-behind.xyz;float perspective=1.0-step(.5,projectionMatrix[3][3]);vec2 tangent=normalize(velocity.xy-mv.xy*(velocity.z/mv.z)*perspective+vec2(.00001,0));
      float width=mix(.11,.055,aField.y)*(.85+hash21(vec2(aField.x,state.y))*.35)*(1.0+step(DC_burst,uTime)*.25);
      mv.xy+=vec2(-tangent.y,tangent.x)*position.y*width*uSize*length(modelViewMatrix[0].xyz);gl_Position=projectionMatrix*mv;
    }`, false, {
			uField: { value: fieldValues },
			uFieldSeed: { value: (spec.seed >>> 0) % 4093 }
		}), "darkchain-field-lightning", 4, .65, DARKCHAIN.burst + DARKCHAIN.fieldLife);
		const brushMask = `vec3 inkBrush(vec2 uv,float seed,float travel){
    float u=uv.x,q=uv.y*2.0-1.0;
    float grain=noise21(vec2(u*17.0-travel,seed*27.0));
    float profile=pow(max(0.0,sin(u*3.14159265)),.82)*(.84-u*.18);
    float edge=profile*(.91+grain*.07),aa=max(fwidth(q)*1.2,.012);
    float body=1.0-smoothstep(edge-aa,edge+aa,abs(q));
    float hairs=noise21(vec2(u*2.0-travel*.15,q*31.0+seed*39.0));
    float dry=smoothstep(.42,.72,hairs)*smoothstep(.04,.28,u)*smoothstep(.02,.20,abs(q));
    body*=1.0-dry*.08*min(uDetail,1.0);
    float rim=(1.0-smoothstep(.012,.065,abs(q-edge*.88)))*smoothstep(.36,.68,grain);
    return vec3(body,dry,rim);
  }`;
		const inkMotion = `
    float inkProgress(float time,float start){float q=(min(time,DC_burst)-start)/(DC_burst-start);return DC_inkPullLead*q+(1.0-DC_inkPullLead)*pow(max(0.0,q),2.0);}
    float inkTime(float progress,float start){float a=1.0-DC_inkPullLead,q=progress<0.0?progress/DC_inkPullLead:(-DC_inkPullLead+sqrt(DC_inkPullLead*DC_inkPullLead+4.0*a*progress))/(2.0*a);return start+q*(DC_burst-start);}
    vec3 inkPoint(float sampleTime,vec4 seed,float start){
      float q=clamp((sampleTime-start)/(DC_burst-start),0.0,1.0),pull=clamp(inkProgress(sampleTime,start),0.0,1.0);
      float budget=mix(DC_inkTurnsMin,DC_inkTurnsMax,seed.z),turns=DC_inkLead*q+(budget-DC_inkLead)*q*q,angle=seed.x*TAU+TAU*turns;
      float r=mix(mix(DC_inkMinRadius,DC_inkRadius,seed.w),DC_inkCoreRadius,pull);
      float baseLatitude=(seed.y*2.0-1.0)*.96,tilt=.2+seed.w*.25;
      float latitude=baseLatitude*cos(tilt)+sqrt(1.0-baseLatitude*baseLatitude)*sin(tilt)*sin(angle+seed.z*TAU);
      float side=sqrt(max(0.0,1.0-latitude*latitude));
      vec3 direction=vec3(cos(angle)*side,latitude,sin(angle)*side);
      vec3 center=vec3(0,DC_centerY,0),p=center+direction*r;
      return p+normalize(p-center)*(1.0-exp(-max(0.0,sampleTime-DC_burst)*18.0))*.85;
    }
    vec4 inkTrail(vec4 seed,float start,float span,float width,out float valid,out vec2 coreOffset){
      // Tail is an earlier inward position. Intake stays visible while heads enter the core.
      float turnBudget=mix(DC_inkTurnsMin,DC_inkTurnsMax,seed.z);
      // Keep the visible tail below 0.30 turn: one clean arc, never an S-shaped coil.
      float headQ=clamp((uTime-start)/(DC_burst-start),0.0,1.0),headTurn=DC_inkLead*headQ+(turnBudget-DC_inkLead)*headQ*headQ;
      float tailTurn=max(0.0,headTurn-.30),a=turnBudget-DC_inkLead;
      float tailQ=(-DC_inkLead+sqrt(DC_inkLead*DC_inkLead+4.0*a*tailTurn))/(2.0*a);
      float headProgress=inkProgress(uTime,start),minimumProgress=DC_inkPullLead*tailQ+(1.0-DC_inkPullLead)*tailQ*tailQ;
      float tailProgress=max(minimumProgress,headProgress-span*.75*min(1.0,.85/turnBudget));
      float progress=mix(tailProgress,headProgress,uv.x);
      float sampleTime=inkTime(progress,start)+max(0.0,uTime-DC_burst);valid=1.0;
      vec4 mv=modelViewMatrix*vec4(inkPoint(sampleTime,seed,start)*uSize,1);
      vec4 next=modelViewMatrix*vec4(inkPoint(sampleTime+.002,seed,start)*uSize,1);
      vec4 prior=modelViewMatrix*vec4(inkPoint(sampleTime-.002,seed,start)*uSize,1);
      float perspective=1.0-step(.5,projectionMatrix[3][3]);
      // Perspective derivative keeps the narrow stroke perpendicular to visible motion.
      vec3 velocity=next.xyz-prior.xyz;vec2 tangent=normalize(velocity.xy-mv.xy*(velocity.z/mv.z)*perspective+vec2(.00001,0));
      mv.xy+=vec2(-tangent.y,tangent.x)*position.y*width*uSize*length(modelViewMatrix[0].xyz);
      vec4 core=modelViewMatrix*vec4(0,DC_centerY*uSize,0,1);
      coreOffset=(mv.xy-core.xy*(mv.z/core.z))/(mix(.3,1.45,charge())*uSize*length(modelViewMatrix[0].xyz));
      return mv;
    }
  `;
		function inkAttributes(count, name) {
			const seeds = new Float32Array(count * 4);
			let state = (spec.seed >>> 0 ^ (name === "aAura" ? 3742535 : 8004561)) >>> 0;
			const random = () => {
				state = Math.imul(state, 1664525) + 1013904223 >>> 0;
				return state / 4294967296;
			};
			for (let i = 0; i < count; i++) seeds.set([
				(i + random() * .65) / count,
				random(),
				random(),
				random()
			], i * 4);
			return { [name]: [seeds, 4] };
		}
		add(instances(new THREE.PlaneGeometry(1, 1, 24, 1), inkAttributes(DARKCHAIN.auraCount, "aAura"), DARKCHAIN.auraCount), material(brushMask + `varying vec2 vUv,vCoreOffset;varying float vSeed,vValid;
    void main(){vec3 brush=inkBrush(vUv,vSeed,uTime*.6);float b=max(0.0,uTime-DC_burst);
      float life=smoothstep(.32,.65,uTime)*(1.0-smoothstep(.04,.24,b))*(.60+.40*charge());
      float gap=smoothstep(.85,1.10,length(vCoreOffset)),alpha=brush.x*life*gap*vValid*.98;if(alpha<.003)discard;
      float flash=step(DC_burst,uTime)*(1.0-smoothstep(.008,.065,b));
      vec3 tint=mix(vec3(1.0,.003,.012),uColor,smoothstep(.25,.75,fract(vSeed*3.17)));
      float pigment=smoothstep(.16,.48,vSeed)*smoothstep(.06,.78,vUv.x);
      vec3 ink=mix(vec3(.00015,.0001,.0003),tint*.045,pigment);
      vec3 edge=tint*brush.z*(.035+flash*.10)*min(uDetail,1.5);
      gl_FragColor=vec4(ink+edge,alpha);${output}}`, inkMotion + `attribute vec4 aAura;varying vec2 vUv,vCoreOffset;varying float vSeed,vValid;
    void main(){vUv=uv;vSeed=aAura.z;vec4 mv=inkTrail(aAura,.32,DC_auraTrail,.065+aAura.w*.025,vValid,vCoreOffset);gl_Position=projectionMatrix*mv;}`, false), "darkchain-black-aura", 2, .32, DARKCHAIN.burst + .24);
		add(instances(new THREE.PlaneGeometry(1, 1, 32, 1), inkAttributes(DARKCHAIN.inkCount, "aStream"), DARKCHAIN.inkCount), material(brushMask + `varying vec2 vUv,vCoreOffset;varying float vSeed,vValid;
    void main(){vec3 brush=inkBrush(vUv,vSeed,uTime*.9);float b=max(0.0,uTime-DC_burst);
      float life=smoothstep(.65,1.15,uTime)*(1.0-smoothstep(.025,.16,b))*(.60+.40*charge());
      float alpha=brush.x*.98*life*vValid*smoothstep(.82,1.02,length(vCoreOffset));if(alpha<.003)discard;
      float flash=step(DC_burst,uTime)*(1.0-smoothstep(.01,.07,b));
      vec3 tint=mix(vec3(1.0,.003,.012),uColor,smoothstep(.25,.75,fract(vSeed*3.17)));
      float pigment=smoothstep(.16,.48,vSeed)*smoothstep(.06,.78,vUv.x);
      vec3 ink=mix(vec3(.00015,.0001,.0003),tint*.045,pigment);
      vec3 edge=tint*brush.z*(.04+pow(vUv.x,3.0)*.06+flash*.12)*min(uDetail,1.5);
      gl_FragColor=vec4(ink+edge,alpha);${output}}`, inkMotion + `attribute vec4 aStream;varying vec2 vUv,vCoreOffset;varying float vSeed,vValid;
    void main(){vUv=uv;vSeed=aStream.z;vec4 mv=inkTrail(aStream,.65,DC_inkTrail,.08+aStream.w*.03,vValid,vCoreOffset);gl_Position=projectionMatrix*mv;}`, false), "darkchain-inward-ribbons", 2, .65, DARKCHAIN.burst + .16);
		const shardFragment = `varying vec2 vUv;varying float vAlpha,vSeed,vHot;
    void main(){vec2 p=(vUv*2.0-1.0)*2.2;float shape=abs(p.x)+abs(p.y);
      float core=1.0-smoothstep(.82,1.0,shape);
      float halo=exp(-shape*shape*.52)*(1.0-smoothstep(1.65,2.15,shape));
      float alpha=max(core,halo*.98)*vAlpha;if(alpha<.003)discard;
      vec3 corona=mix(uColor,vec3(1.0,.002,.035),step(.65,vSeed));
      vec3 color=mix(corona*(1.65+vHot*.45),vec3(.00010,.00006,.00016),core);gl_FragColor=vec4(color,alpha);${output}}`;
		const incoming = instanced(new THREE.PlaneGeometry(1, 1), Math.round(cap * 2 / 3), 2 / 3, material(shardFragment, `attribute vec4 seed;varying vec2 vUv;varying float vAlpha,vSeed,vHot;
    void main(){vUv=uv;vSeed=seed.z;float q=fract(max(0.0,uTime-DC_orbStart)*.55+charge()*charge()*.35+seed.x),a=seed.y*TAU+(1.0-q)*2.4,r=mix(3.5,.08,pow(q,.8));vec3 p=vec3(cos(a)*r,DC_centerY+(seed.w-.5)*3.7*(1.0-q),sin(a)*r);vHot=(.2+charge()*.5)*pow(q,3.0);vAlpha=smoothstep(DC_orbStart,1.4,uTime)*smoothstep(0.0,.12,q)*(1.0-smoothstep(.88,1.0,q))*.8;vec4 mv=modelViewMatrix*vec4(p*uSize,1);float size=(.035+seed.z*.065)*2.2;float dr=-3.42*.8*pow(max(q,.001),-.2);vec3 velocity=vec3(cos(a)*dr+sin(a)*r*2.4,-(seed.w-.5)*3.7,sin(a)*dr-cos(a)*r*2.4);vec3 viewVelocity=(modelViewMatrix*vec4(velocity*uSize,0)).xyz;float perspective=1.0-step(.5,projectionMatrix[3][3]);vec2 heading=normalize(viewVelocity.xy-mv.xy*(viewVelocity.z/mv.z)*perspective+vec2(.00001,0)),side=vec2(-heading.y,heading.x);mv.xy+=(side*position.x*.6+heading*position.y*1.6)*size*uSize*length(modelViewMatrix[0].xyz);gl_Position=projectionMatrix*mv;}`, false), 5);
		incoming.name = "darkchain-inward-particles";
		stages.push({
			object: incoming,
			start: DARKCHAIN.orbStart,
			end: DARKCHAIN.burst
		});
		const debrisFragment = `varying vec2 vUv;varying float vAlpha,vSeed,vHot;
    void main(){vec2 p=vUv*2.0-1.0;float shape=abs(p.x)+abs(p.y),core=1.0-smoothstep(.68,.76,shape);
      float halo=exp(-shape*shape*2.1)*(1.0-smoothstep(1.55,1.9,shape)),alpha=max(core,halo*.90)*vAlpha;if(alpha<.003)discard;
      vec3 corona=mix(uColor,vec3(1.0,.002,.035),step(.5,vSeed));
      vec3 color=mix(corona*(1.35+vHot*.30),vec3(.00010,.00006,.00016),core);
      gl_FragColor=vec4(color,alpha);${output}}`;
		const debris = instanced(new THREE.PlaneGeometry(1, 1), Math.round(cap / 3), 1 / 3, material(debrisFragment, `attribute vec4 seed;varying vec2 vUv;varying float vAlpha,vSeed,vHot;
    void main(){vUv=uv;vSeed=seed.z;float b=max(0.0,uTime-DC_burst),radius=DC_releaseRadius+(2.6+seed.x*.4)*(1.0-exp(-b*3.2));vec3 direction=normalize(vec3(cos(seed.y*TAU),seed.w*1.7-.85,sin(seed.y*TAU)));vec3 p=vec3(0,DC_centerY,0)+direction*radius;p.y-=b*b*.45;vAlpha=smoothstep(0.0,.035,b)*(1.0-smoothstep(.35,1.15,b));vHot=(1.0-smoothstep(.05,.65,b))*.85;vec4 mv=modelViewMatrix*vec4(p*uSize,1);vec3 velocity=direction*(2.6+seed.x*.4)*3.2*exp(-b*3.2)+vec3(0,-b*.9,0);vec3 viewVelocity=(modelViewMatrix*vec4(velocity*uSize,0)).xyz;float perspective=1.0-step(.5,projectionMatrix[3][3]);vec2 heading=normalize(viewVelocity.xy-mv.xy*(viewVelocity.z/mv.z)*perspective+vec2(.00001,0)),side=vec2(-heading.y,heading.x);mv.xy+=(side*position.x*.7+heading*position.y*1.8*(.9+.3*seed.x))*(.06+seed.z*.15)*uSize*length(modelViewMatrix[0].xyz);gl_Position=projectionMatrix*mv;}`, false), 5);
		debris.name = "darkchain-debris";
		stages.push({
			object: debris,
			start: DARKCHAIN.burst,
			end: 5
		});
		const jetBase = new THREE.PlaneGeometry(1, 1, 1, 32);
		const burstDirections = new Float32Array(DARKCHAIN.blastPieces * 4), burstShapes = new Float32Array(DARKCHAIN.blastPieces * 4), burstStrengths = new Float32Array(DARKCHAIN.blastPieces);
		for (let i = 0; i < DARKCHAIN.blastPieces; i++) {
			const seed = i * 17 % 29 / 29, y = 1 - 2 * (i + .5) / DARKCHAIN.blastPieces, angle = i * 2.399963229728653 + spec.seed * .001, r = Math.sqrt(1 - y * y);
			burstDirections.set([
				Math.cos(angle) * r,
				y,
				Math.sin(angle) * r,
				seed
			], i * 4);
			const primary = i % 28 % 5 === 0;
			burstStrengths[i] = primary ? 1 : .35 + seed * .15;
			burstShapes.set([
				(primary ? 3.4 + seed * .3 : 2 + seed * .7) * .2,
				(primary ? .38 + seed * .06 : .12 + seed * .06) * .25,
				i * 1.73,
				(i % 2 ? 1 : -1) * (.8 + seed)
			], i * 4);
		}
		const burstGeometry = instances(jetBase, {
			aBurst: [burstDirections, 4],
			aShape: [burstShapes, 4],
			aStrength: [burstStrengths, 1]
		}, DARKCHAIN.blastPieces);
		const blastVertex = `attribute vec4 aBurst,aShape;attribute float aStrength;varying vec2 vUv;varying float vSeed,vStrength;
    void main(){float t=max(0.0,uTime-DC_burst),u=uv.y;vUv=uv;vSeed=aBurst.w;vStrength=aStrength;
      float shrink=.45+.55*uJetFade,stretch=1.0+.16*smoothstep(0.0,.035,t);
      float head=uBlastRadius*mix(.84,1.0,aBurst.w)+uJetTravel;
      float jetLength=min(aShape.x*stretch,head-.12)*shrink;
      vec3 axis=aBurst.xyz,side=normalize(cross(axis,abs(axis.y)>.9?vec3(1,0,0):vec3(0,1,0))),up=cross(side,axis);
      float bend=sin(u*3.14159265),wave=u*8.0-t*38.0+aShape.z;
      vec3 p=axis*(head-(1.0-u)*jetLength)+side*sin(wave)*bend*(.045+aBurst.w*.045)*shrink+up*sin(wave*.67+aShape.w)*bend*.035*shrink+vec3(0,DC_centerY,0);
      vec4 mv=modelViewMatrix*vec4(p*uSize,1.0);vec2 direction=(modelViewMatrix*vec4(axis,0)).xy,screenSide=normalize(vec2(-direction.y,direction.x)+vec2(.00001,0));
      float profile=pow(max(0.0,sin(u*3.14159265)),.65)*(1.0-u*.72);
      mv.xy+=screenSide*position.x*aShape.y*profile*shrink*uSize*length(modelViewMatrix[0].xyz);gl_Position=projectionMatrix*mv;}
  `;
		const blastFragment = `uniform float uBlastLayer;varying vec2 vUv;varying float vSeed,vStrength;
    void main(){float t=uTime-DC_burst,u=vUv.y,q=(vUv.x-.5)*2.0,flash=1.0-smoothstep(.006,.035,t),life=uJetFade;
      float flow=mist(vec2(u*13.0-t*30.0,vSeed*19.0)),edgeLimit=.78+flow*.20;
      float coverage=1.0-smoothstep(edgeLimit-.15,edgeLimit,abs(q));
      float slit=(1.0-smoothstep(.025,.10,abs(q+.24)))*smoothstep(.48,.76,flow)*smoothstep(.025,.08,t);
      float alpha=coverage*(1.0-slit*.82)*life*smoothstep(0.0,.055,u)*vStrength;if(alpha<.003)discard;
      float fray=exp(-pow((q-edgeLimit+.075)*25.0,2.0))*smoothstep(.38,.67,flow);
      float thread=(1.0-smoothstep(.025,.09,abs(q+sin(u*7.0-t*40.0+vSeed*6.0)*.34)))*flow;
      vec3 ink=vec3(.0003,.0001,.0007)+uColor*(.001+flow*.002);
      vec3 edgeColor=mix(uColor,vec3(.75,.001,.045),step(.78,vSeed)*.8);
      vec3 glow=mix(edgeColor,vec3(.94,.80,1),flash*.75);
      if(uBlastLayer>.5)alpha*=fray*.30+thread*.07*min(uDetail,1.5)+flash*.72*smoothstep(.25,.80,u);
      if(alpha<.003)discard;gl_FragColor=vec4(uBlastLayer<.5?ink:glow,alpha);${output}}
  `;
		for (let layer = 0; layer < 2; layer++) {
			const m = material(blastFragment, blastVertex, layer === 1, { uBlastLayer: { value: layer } });
			m.side = THREE.DoubleSide;
			add(burstGeometry, m, layer ? "darkchain-blast" : "darkchain-blast-ink", layer ? 6 : 4, DARKCHAIN.burst, DARKCHAIN.burst + DARKCHAIN.blastLife);
		}
		const pressureShape = /* @__PURE__ */ new Float32Array(16), pressureRotation = /* @__PURE__ */ new Float32Array(16);
		const pressureAngles = [
			[
				.42,
				.15,
				-.55
			],
			[
				-.72,
				1.82,
				.32
			],
			[
				1.14,
				3.75,
				-.28
			],
			[
				-.24,
				5.16,
				1.03
			]
		];
		for (let i = 0; i < 4; i++) {
			pressureShape.set([
				i % 2 ? .12 : -.15,
				THREE.MathUtils.degToRad([
					128,
					106,
					140,
					116
				][i]),
				THREE.MathUtils.degToRad([
					30,
					23,
					35,
					26
				][i]),
				i * .006
			], i * 4);
			const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...pressureAngles[i]));
			pressureRotation.set([
				q.x,
				q.y,
				q.z,
				q.w
			], i * 4);
		}
		const pressureGeometry = instances(new THREE.PlaneGeometry(1, 1, 32, 8), {
			aPressureShape: [pressureShape, 4],
			aPressureRotation: [pressureRotation, 4]
		}, 4);
		const pressureVertex = "attribute vec4 aPressureShape,aPressureRotation;uniform float uPressureGlow;\n    varying vec2 vPressureUV;varying vec3 vPressureLocal;varying float vPressureAge;\n    \n    float pressureRadius(float t){\n      if(t<.08){float q=clamp(t/.08,0.0,1.0);return mix(DC_coreReleaseRadius,4.2,1.0-pow(1.0-q,3.0));}\n      float q=clamp((t-.08)/(DC_pressureLife-.08),0.0,1.0);return 4.2+.4*(1.0-(1.0-q)*(1.0-q));\n    }\n    vec3 pressureRotate(vec3 p,vec4 q){return p+2.0*cross(q.xyz,cross(q.xyz,p)+q.w*p);}\n  \n    void main(){float globalAge=uTime-DC_burst,age=max(0.0,globalAge-aPressureShape.w);\n      float radius=pressureRadius(age),catchup=smoothstep(.045,DC_pressureLife*.92,age);\n      float inner=mix(DC_coreReleaseRadius*.28,radius-.10,catchup),u=uv.x,v=uv.y;\n      float angle=(u-.5)*aPressureShape.y+aPressureShape.x;\n      float latitude=(v-.5)*aPressureShape.z;\n      float r=mix(inner,radius,v);\n      vec3 direction=vec3(cos(angle)*cos(latitude),sin(latitude),sin(angle)*cos(latitude));\n      vec3 local=pressureRotate(direction*r,aPressureRotation);\n      vPressureUV=uv;vPressureLocal=local;vPressureAge=globalAge-aPressureShape.w;\n      // Broad, open energy surfaces. The inner boundary catches the outward front.\n      if(uPressureGlow>.5)local=pressureRotate(direction*(r+(v-.5)*.08),aPressureRotation);\n      gl_Position=projectionMatrix*modelViewMatrix*vec4((local*1.12+vec3(0,DC_centerY,0))*uSize,1.0);}\n  ";
		const pressureFragment = `uniform float uPressureGlow;
    varying vec2 vPressureUV;varying vec3 vPressureLocal;varying float vPressureAge;
    void main(){float globalAge=uTime-DC_burst,t=vPressureAge;if(t<0.0||globalAge>=DC_pressureLife)discard;
      float u=vPressureUV.x,v=vPressureUV.y;
      // Coherent local-space texture travels radially; no camera-dependent pattern.
      vec3 flow=vPressureLocal*exp(-t*1.3);
      float coarse=noise3(flow*1.05),grain=noise3(flow*3.1);
      float erosion=smoothstep(.30,DC_pressureLife,globalAge);
      float holes=smoothstep(.31+erosion*.48,.53+erosion*.43,coarse*.8+grain*.2);
      float sideGrain=noise3(vec3(u*7.0,v*.8-t*3.0,2.7));
      float sideCut=.08+(1.0-v)*.10+(grain-.5)*.12;
      float ends=smoothstep(sideCut,sideCut+.13,u)*(1.0-smoothstep(1.0-sideCut-.16,1.0-sideCut,u));
      ends*=smoothstep(.24,.55,sideGrain)*(1.0-smoothstep(.90+(grain-.5)*.10,1.0,v));
      float rim=.88+(grain-.5)*.10;
      float crest=exp(-pow((v-rim)/.065,2.0));
      float surface=smoothstep(0.0,.16,v)*(1.0-smoothstep(.84,1.0,v));
      float fade=pow(1.0-smoothstep(.18,DC_pressureLife,globalAge),1.15);
      float alpha=surface*.88*ends*holes*fade;
      vec3 energy=mix(uColor,vec3(.95,.002,.055),smoothstep(.25,.75,coarse));
      energy=pow(energy/max(max(energy.r,energy.g),max(energy.b,.001)),vec3(1.3));
      // Keep pigment black. Only the separate rim pass emits red/violet light.
      vec3 color=vec3(.00018,.00008,.00024);
      if(uPressureGlow>.5){alpha=crest*.35*ends*holes*fade*smoothstep(.65,.78,v)*(1.0-smoothstep(.92,1.0,v));color=energy*2.25;}
      if(alpha<.003)discard;gl_FragColor=vec4(color,alpha);${output}}
  `;
		add(pressureGeometry, material(pressureFragment, pressureVertex, false, { uPressureGlow: { value: 0 } }), "darkchain-energy-surface", 5, DARKCHAIN.burst, DARKCHAIN.burst + DARKCHAIN.pressureLife);
		add(pressureGeometry, material(pressureFragment, pressureVertex, true, { uPressureGlow: { value: 1 } }), "darkchain-energy-surface-glow", 6, DARKCHAIN.burst, DARKCHAIN.burst + DARKCHAIN.pressureLife);
		const ejectionDirections = /* @__PURE__ */ new Float32Array(128), ejectionSeeds = /* @__PURE__ */ new Float32Array(128);
		for (let i = 0; i < 32; i++) {
			const seed = (spec.seed + i * 43) % 127 / 127, y = 1 - 2 * (i + .5) / 32, a = i * 2.39996323 + seed * .24, r = Math.sqrt(1 - y * y);
			ejectionDirections.set([
				Math.cos(a) * r,
				y,
				Math.sin(a) * r,
				2.7 + seed * 2
			], i * 4);
			ejectionSeeds.set([
				seed,
				i % 5 === 0 ? .46 : .1 + seed * .09,
				i % 3 * .004,
				i % 5 === 0 ? 1 : .65
			], i * 4);
		}
		add(instances(new THREE.PlaneGeometry(1, 1, 12, 1), {
			aEjectDirection: [ejectionDirections, 4],
			aEjectSeed: [ejectionSeeds, 4]
		}, 32), material(`varying vec2 vEject;varying vec4 vEjectSeed;varying float vEjectAge;
    void main(){float age=(uTime-DC_burst)/DC_ejectionLife,t=vEjectAge;if(t<0.0||age>=1.0)discard;
      float u=vEject.x,v=(vEject.y-.5)*2.0;
      float grain=noise3(vec3(u*6.0-t*18.0,v*2.0,vEjectSeed.x*17.0));
      float width=.14+.12*grain;
      float filament=1.0-smoothstep(width*.3,width,abs(v));
      float glow=exp(-v*v*9.0)*.35+exp(-v*v*4.0)*.35*(1.0-smoothstep(.15,.65,u));
      float ends=smoothstep(0.0,.05,u)*(1.0-smoothstep(.80,1.0,u));
      float breaks=smoothstep(.13+smoothstep(.45,1.0,age)*.65,.36+smoothstep(.45,1.0,age)*.65,grain);
      float fade=pow(1.0-clamp(age,0.0,1.0),2.0),heat=1.0-smoothstep(.025,.095,age);
      vec3 energy=mix(uColor,vec3(1.0,.001,.055),vEjectSeed.x);
      vec3 color=mix(energy*2.4,vec3(1.0,.55,.76)*3.0,filament*heat*(1.0-u)*(1.0-u));
      // Only the trailing third sheds sparks; the head and leading shaft remain continuous.
      float separate=smoothstep(.18,.45,age),sparks=0.0;
      for(int j=0;j<4;j++){
        float seed=hash21(vec2(vEjectSeed.x*53.0,float(j)+11.0));
        float scatter=hash21(vec2(vEjectSeed.x*71.0,float(j)+29.0));
        float sizeSeed=hash21(vec2(vEjectSeed.x*97.0,float(j)+47.0));
        float released=max(0.0,age-(.18+sizeSeed*.09));
        float drift=1.0-exp(-released*(3.0+scatter*3.0));
        // Fixed seeds: uneven release positions and lateral drift, never frame-to-frame jitter.
        float center=.045+seed*.19+drift*(scatter-.4)*.09;
        float lateral=(scatter*2.0-1.0)*.66*drift;
        float halfLength=mix(.038,.008+.017*sizeSeed,separate),halfWidth=.075+sizeSeed*.13;
        vec2 spark=vec2((u-center)/halfLength,(v-lateral)/halfWidth);
        float solid=1.0-smoothstep(.15,1.0,length(spark));
        float halo=exp(-dot(spark,spark)*.85)*.55;
        sparks+=(solid+halo)*(.65+sizeSeed*.55)*smoothstep(0.0,.055,released);
      }
      float line=(filament+glow)*breaks;
      float tailOnly=1.0-smoothstep(.27,.42,u);
      float alpha=mix(line,sparks,separate*tailOnly)*ends*fade*vEjectSeed.w;
      if(alpha<.003)discard;gl_FragColor=vec4(color,alpha);${output}}
  `, `attribute vec4 aEjectDirection,aEjectSeed;
    varying vec2 vEject;varying vec4 vEjectSeed;varying float vEjectAge;
    void main(){float age=(uTime-DC_burst)/DC_ejectionLife-aEjectSeed.z,t=max(age,0.0),u=uv.x;
      float tip=1.0+aEjectDirection.w*(1.0-exp(-t*34.0));
      float root=tip*smoothstep(.15,1.0,t),r=mix(root,tip,u);
      vec3 local=aEjectDirection.xyz*r;
      vec4 mv=modelViewMatrix*vec4((local+vec3(0,DC_centerY,0))*uSize,1.0);
      vec3 velocity=mat3(modelViewMatrix)*aEjectDirection.xyz;
      float projectedLength=length(velocity.xy);
      vec2 across=projectedLength>.001?vec2(-velocity.y,velocity.x)/projectedLength:vec2(1,0);
      float envelope=.28+.72*pow(max(0.0,sin(u*3.14159265)),.65);
      float width=aEjectSeed.y*envelope*(1.0-.55*smoothstep(.04,1.0,t));
      mv.xy+=across*(uv.y-.5)*width*4.0*uSize*length(modelViewMatrix[0].xyz);
      vEject=uv;vEjectSeed=aEjectSeed;vEjectAge=age;gl_Position=projectionMatrix*mv;}
  `, true), "darkchain-core-ejection", 6, DARKCHAIN.burst, DARKCHAIN.burst + DARKCHAIN.ejectionLife);
		const plasmaMaterial = material(`varying vec3 vPlasmaLocal,vPlasmaNormal,vPlasmaView;
    void main(){float t=uTime-DC_burst;if(t<0.0||t>=DC_plasmaLife)discard;
      vec3 flow=vPlasmaLocal*(1.7-t*5.0);
      float coarse=noise3(flow),grain=noise3(flow*2.1+vec3(t*12.0,0,0));
      float tear=smoothstep(.035,DC_plasmaLife,t),field=coarse*.75+grain*.25;
      float coverage=1.0-smoothstep(field-.06,field+.06,tear);
      float fade=1.0-smoothstep(.075,DC_plasmaLife,t);
      float facing=abs(dot(normalize(vPlasmaNormal),normalize(vPlasmaView)));
      float fissure=1.0-smoothstep(.025,.11,abs(field-.52));
      float heat=1.0-smoothstep(.015,.055,t);
      // Color travels across the curved volume independently of its erosion/alpha.
      float rim=pow(1.0-facing,.65);
      vec3 red=vec3(.95,.002,.045),violet=uColor*1.35;
      vec3 energy=mix(vec3(.035,.0005,.085),red,smoothstep(.04,.46,rim));
      energy=mix(energy,violet,smoothstep(.28,.60,rim));
      vec3 color=energy*(.65+.55*smoothstep(.25,.75,field));
      color=mix(color,vec3(2.8,1.1,1.6),heat*pow(facing,10.0)*.85);
      color+=energy*fissure*(1.0-heat)*.45;
      // A broad clear center grades into the colored outer volume, independent of erosion.
      float projectedRadius=sqrt(max(0.0,1.0-facing*facing))*1.14;
      float radialOpacity=smoothstep(.55,.82,projectedRadius)*(1.0-smoothstep(.80,1.08,projectedRadius));
      float corona=exp(-pow((projectedRadius-.88)/.16,2.0))*smoothstep(.56,.74,projectedRadius)*(1.0-smoothstep(.92,1.12,projectedRadius));
      float alpha=coverage*fade*(radialOpacity*.52+corona*.22);
      color+=mix(red,violet,smoothstep(.68,.90,projectedRadius))*corona*.65;
      if(alpha<.003)discard;
      gl_FragColor=vec4(color,alpha);${output}}
  `, `varying vec3 vPlasmaLocal,vPlasmaNormal,vPlasmaView;
    void main(){float t=max(0.0,uTime-DC_burst),q=clamp(t/.055,0.0,1.0);
      float radius=mix(DC_coreReleaseRadius*.92,2.15,1.0-pow(1.0-q,3.0));
      vec3 n=normalize(position);float grain=noise3(n*3.3+vec3(t*9.0,0,-t*7.0));
      float lobes=sin(n.x*8.0+n.y*3.0)*sin(n.z*7.0-n.y*5.0);
      vec3 local=n*radius*(.88+grain*.23+lobes*.08);
      vec4 mv=modelViewMatrix*vec4((local*1.14+vec3(0,DC_centerY,0))*uSize,1.0);
      vPlasmaLocal=local;vPlasmaNormal=normalize(normalMatrix*normal);vPlasmaView=-mv.xyz;
      gl_Position=projectionMatrix*mv;}
  `, false);
		plasmaMaterial.side = THREE.FrontSide;
		add(new THREE.SphereGeometry(1, 24, 16), plasmaMaterial, "darkchain-release-plasma", 3, DARKCHAIN.burst, DARKCHAIN.burst + DARKCHAIN.plasmaLife);
		const glintSeeds = /* @__PURE__ */ new Float32Array(80);
		for (let j = 0; j < 20; j++) glintSeeds.set([
			j,
			(spec.seed + j * 31) % 113 / 113,
			(spec.seed + j * 67) % 127 / 127,
			(spec.seed + j * 17) % 97 / 97
		], j * 4);
		add(instances(new THREE.PlaneGeometry(1, 1), { aGlint: [glintSeeds, 4] }, 20), material(`varying vec2 vGlintUV;varying vec4 vGlintSeed;varying float vGlintAlpha;
    void main(){vec2 p=abs(vGlintUV*2.0-1.0);float shape;
      if(vGlintSeed.x<2.0){float along=vGlintSeed.x<.5?p.x:p.y,across=vGlintSeed.x<.5?p.y:p.x;float taper=.012+.48*pow(1.0-along,2.8);shape=exp(-pow(across/taper,2.0)*3.0)*pow(1.0-along,1.4);}
      else shape=exp(-p.x*28.0-p.y*3.0)+exp(-p.y*28.0-p.x*3.0)+exp(-dot(p,p)*18.0)*.35;
      float alpha=shape*vGlintAlpha;if(alpha<.003)discard;
      vec3 color=mix(uColor,vec3(1.0,.005,.06),vGlintSeed.y)*2.2;
      color=mix(color,vec3(2.5,1.2,1.8),exp(-dot(p,p)*16.0)*.85);
      if(vGlintSeed.x<2.0)color*=5.4;gl_FragColor=vec4(color,alpha);${output}}
  `, `attribute vec4 aGlint;varying vec2 vGlintUV;varying vec4 vGlintSeed;varying float vGlintAlpha;
    void main(){float t=uTime-DC_burst;vGlintUV=uv;vGlintSeed=aGlint;vec3 local=vec3(0);float span,width;
      if(aGlint.x<2.0){float life=1.0-smoothstep(.015,DC_flareLife,t);vGlintAlpha=life;span=mix(4.0,12.5,1.0-exp(-max(t,0.0)*70.0));width=1.2;}
      else{float delay=.045+aGlint.y*.07,age=max(0.0,t-delay),y=1.0-2.0*(aGlint.x-1.5)/18.0,angle=aGlint.x*2.39996323+aGlint.y;
        vec3 dir=vec3(cos(angle)*sqrt(max(0.0,1.0-y*y)),y,sin(angle)*sqrt(max(0.0,1.0-y*y)));
        float travel=1.0-exp(-age*10.0);local=dir*mix(1.8,3.6+aGlint.z*2.6,travel);
        float flicker=pow(max(0.0,sin(age*(28.0+aGlint.w*30.0)+1.0)),4.0);
        vGlintAlpha=step(delay,t)*(1.0-smoothstep(.23,DC_glintLife,t))*(.18+.82*flicker);
        span=(.13+aGlint.z*.21)*(1.0-age*.6);width=span;}
      vec4 mv=modelViewMatrix*vec4((local+vec3(0,DC_centerY,0))*uSize,1.0);
      vec2 p=position.xy;if(aGlint.x<2.0){if(aGlint.x<.5)p*=vec2(span,width);else p*=vec2(width,span*.76);}else p*=span;
      mv.xy+=p*uSize*length(modelViewMatrix[0].xyz);gl_Position=projectionMatrix*mv;}
  `, true), "darkchain-impact-glints", 7, DARKCHAIN.burst, DARKCHAIN.burst + Math.max(DARKCHAIN.glintLife, DARKCHAIN.flareLife));
		add(instances(new THREE.PlaneGeometry(1, 1), inkAttributes(24, "aSmoke"), 24), material(`varying vec2 vSmokeUV,vSmokeOffset;varying float vSmokeSeed,vSmokeAge;
    void main(){float age=vSmokeAge;if(age<.06||uTime>=DC_duration)discard;
      vec2 p=vSmokeUV*2.0-1.0;float radial=length(p);
      float cloud=mist(p*2.4+vec2(vSmokeSeed*31.0-age*.38,age*.28));
      float billow=1.0-smoothstep(.28+cloud*.24,.86+cloud*.10,radial);
      float texture=.35+.65*smoothstep(.20,.75,cloud);
      float life=smoothstep(.06,.32,age)*pow(1.0-smoothstep(.62,DC_duration-DC_burst,age),.65);
      float centerGap=.10+.90*smoothstep(.8,2.3,length(vSmokeOffset));
      float alpha=billow*texture*life*centerGap*.34;if(alpha<.003)discard;
      vec3 black=vec3(.00025,.00012,.00035),red=vec3(.075,.0007,.004),purple=vec3(.027,.0007,.065);
      vec3 pigment=vSmokeSeed<.34?black:(vSmokeSeed<.67?red:purple);
      vec3 color=mix(black,pigment,smoothstep(.18,.72,cloud));
      gl_FragColor=vec4(color,alpha);${output}}
  `, `attribute vec4 aSmoke;varying vec2 vSmokeUV,vSmokeOffset;varying float vSmokeSeed,vSmokeAge;
    void main(){float age=uTime-DC_burst;vSmokeAge=age;vSmokeSeed=aSmoke.z;vSmokeUV=uv;
      float q=clamp(age/(DC_duration-DC_burst),0.0,1.0),travel=1.0-pow(1.0-q,3.0);
      float angle=aSmoke.x*TAU,latitude=(aSmoke.y*2.0-1.0)*.85,side=sqrt(1.0-latitude*latitude);
      vec3 direction=vec3(cos(angle)*side,latitude,sin(angle)*side);
      vec3 p=vec3(0,DC_centerY,0)+direction*mix(1.9,4.1,travel);p.y+=q*(.25+aSmoke.w*.5);
      vec4 mv=modelViewMatrix*vec4(p*uSize,1.0),center=modelViewMatrix*vec4(0,DC_centerY*uSize,0,1);
      float span=mix(1.6,2.8,travel)*(.75+aSmoke.w*.45),scale=uSize*length(modelViewMatrix[0].xyz);
      vec2 card=position.xy;float turn=aSmoke.z*TAU+age*(aSmoke.w-.5)*.45;
      card=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*card;
      mv.xy+=card*span*scale;
      vSmokeOffset=(mv.xy-center.xy*(mv.z/center.z))/max(scale,.0001);
      gl_Position=projectionMatrix*mv;}
  `, false), "darkchain-after-smoke", 3, DARKCHAIN.burst + .06, DARKCHAIN.duration);
		const lens = new THREE.MeshPhysicalMaterial({
			transmission: 1,
			roughness: 0,
			metalness: 0,
			transparent: true,
			depthWrite: false,
			depthTest: true,
			side: THREE.FrontSide
		});
		lens.uniforms = {
			...uniforms,
			...shared
		};
		lens.userData.ownLifecycle = true;
		lens.forceSinglePass = true;
		lens.vertexShader = common + `uniform float uSize;varying vec2 vLens;varying vec4 vScreen,vCenter;
    void main(){vLens=position.xy*2.0;vec4 center=modelViewMatrix*vec4(0,DC_centerY*uSize,0,1);vCenter=projectionMatrix*center;
      float scale=uSize*length(modelViewMatrix[0].xyz);center.xy+=position.xy*(DC_warpRadius*2.0)*scale;vScreen=projectionMatrix*center;gl_Position=vScreen;}`;
		lens.fragmentShader = common + `varying vec2 vLens;varying vec4 vScreen,vCenter;uniform sampler2D transmissionSamplerMap;uniform vec2 transmissionSamplerSize;
    void main(){float r=length(vLens);if(r>=1.0)discard;
      vec2 uv=vScreen.xy/vScreen.w*.5+.5,center=vCenter.xy/vCenter.w*.5+.5;
      // Broad C1-continuous radial falloff, with zero slope at the outer boundary.
      // Fade through each pulse zero instead of switching an entire refracted patch.
      float feather=1.0-smoothstep(.08,1.0,r);vec2 delta=(uv-center)*uWarpKick*DC_warpPower*feather;
      vec2 inset=.5/max(transmissionSamplerSize,vec2(1));vec3 sceneColor=texture2D(transmissionSamplerMap,clamp(uv+delta,inset,1.0-inset)).rgb;
      float coverage=feather*feather*uWarpFade*smoothstep(0.0,.12,abs(uWarpKick));
      gl_FragColor=vec4(sceneColor,coverage);` + output + ` }`;
		lens.onBeforeCompile = (program) => {
			Object.assign(program.uniforms, lens.uniforms);
			program.vertexShader = lens.vertexShader;
			program.fragmentShader = lens.fragmentShader;
			lens.userData.transmissionUniforms = program.uniforms;
		};
		lens.customProgramCacheKey = () => lens.vertexShader + "\n" + lens.fragmentShader;
		materials.add(lens);
		add(new THREE.PlaneGeometry(1, 1), lens, "darkchain-impact-refraction", 0, DARKCHAIN.burst, DARKCHAIN.burst + DARKCHAIN.warpLife);
		const wavePositions = [], waveUvs = [], waveIndices = [], section = [
			[0, -.5],
			[0, .5],
			[.24, .5],
			[1, 0],
			[.24, -.5],
			[0, -.5]
		], segments = 160;
		for (let i = 0; i <= segments; i++) {
			const angle = i / segments * Math.PI * 2;
			for (const [q, h] of section) {
				const r = DARKCHAIN.waveRadius - DARKCHAIN.waveWidth * (1 - q);
				wavePositions.push(Math.cos(angle) * r, DARKCHAIN.centerY + h * DARKCHAIN.waveHeight, Math.sin(angle) * r);
				waveUvs.push(q, h);
			}
		}
		for (let i = 0; i < segments; i++) for (let j = 0; j < section.length - 1; j++) {
			const a = i * section.length + j, b = a + section.length;
			waveIndices.push(a, b, a + 1, b, b + 1, a + 1);
		}
		const waveGeometry = new THREE.BufferGeometry();
		waveGeometry.setAttribute("position", new THREE.Float32BufferAttribute(wavePositions, 3));
		waveGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(waveUvs, 2));
		waveGeometry.setIndex(waveIndices);
		const pressureWave = add(waveGeometry, material(`varying float vAcross,vHeight;varying vec2 vRing;
    void main(){float t=max(0.0,uTime-DC_burst),life=1.0-smoothstep(.08,DC_waveLife,t);
      float across=clamp(vAcross,0.0,1.0);vec2 direction=normalize(vRing);
      float grain=noise3(vec3(direction*18.0,across*4.0-t*.5)),bristles=noise3(vec3(direction*110.0,across*.85));
      float brush=.68+.32*smoothstep(.20,.72,grain),dry=smoothstep(.42,.70,bristles);
      float tears=noise3(vec3(direction*6.0,1.7)),edge=.57+.27*noise3(vec3(direction*16.0,2.3))+.16*bristles;
      float broken=smoothstep(.31,.49,tears)*(1.0-smoothstep(edge-.025,edge,across));
      float pressure=pow(smoothstep(0.0,.82,across),.75),trailingFade=smoothstep(0.0,.24,across),rimFade=broken;
      // Pure black pigment, retaining the previous brush opacity and broken edge.
      float inkOpacity=(.65+pressure*.33)*brush*(1.0-dry*.32)*trailingFade*rimFade;
      vec3 color=vec3(.0002,.0001,.0004);
      if(life*inkOpacity<.003)discard;gl_FragColor=vec4(color,life*inkOpacity);${output}}`, `varying float vAcross,vHeight;varying vec2 vRing;
    void main(){float t=max(0.0,uTime-DC_burst),shrink=1.0-smoothstep(.32,DC_waveLife,t);vAcross=uv.x;vHeight=uv.y;
      float width=min(uWaveRadius*.8,DC_waveWidth)*shrink,r=uWaveRadius-width*(1.0-uv.x);vec2 direction=normalize(position.xz);vRing=direction;
      vec3 p=vec3(direction.x*r,DC_centerY+uv.y*DC_waveHeight*shrink,direction.y*r);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize,1.0);}`, false), "darkchain-shock-ring", 7, DARKCHAIN.burst, DARKCHAIN.burst + DARKCHAIN.waveLife);
		pressureWave.material.side = THREE.FrontSide;
		const groundData = {
			aGround0: [[], 3],
			aGround1: [[], 3],
			aGround2: [[], 3],
			aGroundTiming: [[], 4]
		};
		let groundSeed = (spec.seed >>> 0 ^ 6527681) >>> 0;
		const groundRandom = () => {
			groundSeed = Math.imul(groundSeed, 1664525) + 1013904223 >>> 0;
			return groundSeed / 4294967296;
		};
		const groundPaths = Array.from({ length: 6 }, (_, i) => {
			const angle = i * Math.PI / 3, radius = 8;
			const bend = .75 + groundRandom() * .35;
			const startY = .15;
			return {
				start: [
					Math.cos(angle) * radius,
					startY,
					Math.sin(angle) * radius
				],
				low: [
					Math.cos(angle + bend) * radius * .86,
					startY,
					Math.sin(angle + bend) * radius * .86
				],
				high: [
					Math.cos(angle + bend * 1.35) * 1.2,
					startY,
					Math.sin(angle + bend * 1.35) * 1.2
				],
				duration: 1.15 + groundRandom() * .3
			};
		});
		for (const route of groundPaths) {
			groundData.aGround0[0].push(...route.start);
			groundData.aGround1[0].push(...route.low);
			groundData.aGround2[0].push(...route.high);
			groundData.aGroundTiming[0].push(0, route.duration, route.duration, .65 + groundRandom() * .35);
		}
		for (const value of Object.values(groundData)) value[0] = new Float32Array(value[0]);
		const groundGeometry = instances(new THREE.PlaneGeometry(1, 1), groundData, 6);
		groundGeometry.userData.groundPaths = groundPaths;
		const smokeEnd = Math.max(...groundPaths.map((route) => route.duration)) / .325;
		const smokePath = `vec3 smokePoint(float age){float t=clamp(age,0.0,1.0),ground=clamp(t/.60,0.0,1.0);
    float p=ground*ground*(3.0-2.0*ground),q=1.0-p;
    vec3 point=q*q*q*aGround0+3.0*q*q*p*aGround1+3.0*q*p*p*aGround2+p*p*p*vec3(0,DC_centerY,0);
    point.y=mix(aGround0.y,DC_centerY,smoothstep(.60,1.0,t));return point;}`;
		const groundVertex = `attribute vec3 aGround0,aGround1,aGround2;attribute vec4 aGroundTiming;
    varying vec2 vGroundUv,vGroundOffset;varying float vGroundFade,vGroundSeed;
    ${smokePath}
    void main(){float clock=uTime*.325,elapsed=clock-aGroundTiming.x;
      float progress=clamp(elapsed/aGroundTiming.z,0.0,1.0);
      vec3 center=smokePoint(progress);
      float absorb=1.0-smoothstep(.86,1.0,progress);
      float width=(2.145+aGroundTiming.w*.91)*(.65+.35*sin(progress*3.14159))*mix(.2,1.0,absorb);
      vGroundFade=step(0.0,elapsed)*smoothstep(0.0,.13,progress)*absorb*(1.0-smoothstep(DC_burst,DC_burst+.6,uTime));
      vec4 viewCenter=modelViewMatrix*vec4(center*uSize,1.0);
      vec4 viewCore=modelViewMatrix*vec4(0,DC_centerY*uSize,0,1);
      float scale=uSize*length(modelViewMatrix[0].xyz);
      float angle=aGroundTiming.w*6.28318+clock*.32;
      vec2 card=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*position.xy*width;
      vGroundOffset=(viewCenter.xy-viewCore.xy)/max(scale,.001)+card;
      viewCenter.xy+=card*scale;gl_Position=projectionMatrix*viewCenter;
      vGroundUv=uv;vGroundSeed=aGroundTiming.w;}`;
		const groundFragment = `varying vec2 vGroundUv,vGroundOffset;varying float vGroundFade,vGroundSeed;
    void main(){vec2 q=vGroundUv*2.0-1.0;
      float noise=mist(q*2.2+vec2(vGroundSeed*17.0,-uTime*.48));
      float soft=1.0-smoothstep(.30,1.0,length(q)+.14*(noise-.5));
      soft*=1.0-smoothstep(.88,1.0,max(abs(q.x),abs(q.y)));
      float cloud=mix(.68,1.0,smoothstep(.18,.72,noise)*clamp(uDetail,0.0,1.0));
      float clearCore=.24+.76*smoothstep(.35,1.25,length(vGroundOffset));
      float alpha=soft*cloud*vGroundFade*clearCore*.40;if(alpha<.002)discard;
      float edge=smoothstep(.10,.78,1.0-soft);
      float redBlend=smoothstep(.28,.72,.5+.4*sin(q.x*1.7+q.y*.7+vGroundSeed*6.28318)+.1*(noise-.5));
      vec3 edgePigment=mix(vec3(.018,.0005,.030),vec3(.030,.0004,.003),redBlend);
      vec3 pigment=edgePigment*edge;
      gl_FragColor=vec4(pigment,alpha);${output}}`;
		add(groundGeometry, material(groundFragment, groundVertex, false), "darkchain-ground-smoke", 2, 0, smokeEnd);
		const tailPositions = [], tailUvs = [], tailSamples = [], tailIndices = [];
		for (let i = 0; i < 8; i++) {
			const base = i * 4;
			for (const [x, y, u, v] of [
				[
					-.5,
					-.5,
					0,
					0
				],
				[
					.5,
					-.5,
					1,
					0
				],
				[
					.5,
					.5,
					1,
					1
				],
				[
					-.5,
					.5,
					0,
					1
				]
			]) {
				tailPositions.push(x, y, 0);
				tailUvs.push(u, v);
				tailSamples.push(i / 7);
			}
			tailIndices.push(base, base + 1, base + 2, base, base + 2, base + 3);
		}
		const tailCards = new THREE.BufferGeometry();
		tailCards.setIndex(tailIndices);
		tailCards.setAttribute("position", new THREE.Float32BufferAttribute(tailPositions, 3));
		tailCards.setAttribute("uv", new THREE.Float32BufferAttribute(tailUvs, 2));
		tailCards.setAttribute("aTrailSample", new THREE.Float32BufferAttribute(tailSamples, 1));
		const tailGeometry = instances(tailCards, groundData, 6);
		const tailVertex = `attribute vec3 aGround0,aGround1,aGround2;attribute vec4 aGroundTiming;attribute float aTrailSample;
    varying vec2 vGroundUv,vGroundOffset;varying float vGroundFade,vGroundSeed;
    ${smokePath}
    void main(){float clock=uTime*.325,head=(clock-aGroundTiming.x)/aGroundTiming.z;
      float lag=(1.0-aTrailSample)*.23,age=head-lag;
      vec4 center=modelViewMatrix*vec4(smokePoint(age)*uSize,1);
      float absorb=1.0-smoothstep(.86,1.0,age),headAge=clamp(head,0.0,1.0);
      float width=(2.145+aGroundTiming.w*.91)*.8*(.65+.35*sin(headAge*3.14159))*mix(.2,1.0,1.0-smoothstep(.86,1.0,headAge));
      float scale=uSize*length(modelViewMatrix[0].xyz);
      float angle=aGroundTiming.w*6.28318+aTrailSample*1.7+clock*.32;
      vec2 offset=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*position.xy*width;
      vec4 core=modelViewMatrix*vec4(0,DC_centerY*uSize,0,1);
      vGroundOffset=(center.xy-core.xy)/max(scale,.001)+offset;
      center.xy+=offset*scale;gl_Position=projectionMatrix*center;
      vGroundUv=uv;vGroundSeed=aGroundTiming.w;
      float tailFade=smoothstep(0.0,.30,aTrailSample)*(1.0-smoothstep(.85,1.0,aTrailSample));
      vGroundFade=smoothstep(0.0,.13,age)*absorb*smoothstep(0.0,.10,head)*tailFade*(1.0-smoothstep(DC_duration-.4,DC_duration,uTime));
    }`;
		add(tailGeometry, material(groundFragment.replace("vGroundFade*clearCore*.40", "vGroundFade*clearCore*.26"), tailVertex, false), "darkchain-smoke-tails", 1, 0, Math.min(DARKCHAIN.duration, smokeEnd + 1.04));
		animated.push(() => {
			const time = Math.round(uniforms.uTime.value * 1e6) / 1e6;
			darkchainState(time, motion);
			shared.uJetTravel.value = motion.jetTravel;
			shared.uJetFade.value = motion.jetFade;
			shared.uWarpKick.value = motion.warpKick;
			shared.uWarpFade.value = motion.warpFade;
			shared.uChainTension.value = darkchainTension(time);
			shared.uFlow.value = motion.flow;
			shared.uOrbRadius.value = motion.radius;
			shared.uBeat.value = motion.beat;
			shared.uOrbAlive.value = motion.orbAlive;
			shared.uBlastRadius.value = motion.blastRadius;
			shared.uWaveRadius.value = motion.waveRadius;
			for (let i = 0; i < DARKCHAIN.arcGroups; i++) {
				darkchainArcState(time, i, arcState);
				arcValues[i * 4] = arcState.alpha;
				arcValues[i * 4 + 1] = arcState.event;
				arcValues[i * 4 + 2] = arcState.flash;
				arcValues[i * 4 + 3] = arcState.age;
			}
			for (let i = 0; i < DARKCHAIN.fieldArcs; i++) {
				darkchainFieldArcState(time, i, fieldState);
				fieldValues[i * 4] = fieldState.alpha;
				fieldValues[i * 4 + 1] = fieldState.event;
				fieldValues[i * 4 + 2] = fieldState.age;
				fieldValues[i * 4 + 3] = fieldState.duration;
			}
			for (const part of stages) part.object.visible = time >= part.start && time < part.end;
		});
		return true;
	}

return buildDarkchainEffect;
}
