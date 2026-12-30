// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/fiveThunderLances.js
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
//#region src/effects/five-thunder-lances-runtime.js
	const LANCE_TIMING = Object.freeze({
		launch: 1.5,
		impacts: Object.freeze([
			1.84,
			2.04,
			2.24,
			2.44,
			2.75
		]),
		eruption: 4.8,
		sustainEnd: 7.25,
		duration: 8.8
	});
	const palette = Object.freeze({
		coreColor: "#fff8e2",
		midColor: "#ffb829",
		outerColor: "#c44205"
	});
	function hash11(p) {
		const x = Math.sin(p * 127.1 + 311.7) * 43758.5453123;
		return x - Math.floor(x);
	}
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
	function easeInQuad(x) {
		const t = clamp(x, 0, 1);
		return t * t;
	}
	function easeInCubic(x) {
		const t = clamp(x, 0, 1);
		return t * t * t;
	}
	function easeOutExpo(x) {
		const t = clamp(x, 0, 1);
		return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
	}
	const SPEAR_INST_VERT = `
    attribute vec4 aInstParams;
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vParams;
    uniform float uTime;
    uniform float uJitter;
    void main() {
      vUv = uv;
      vParams = aInstParams.xyz;
      vec3 pos = position;
      float edgeMask = sin(uv.y * 3.14159);
      float pulse = sin(uv.y * 32.0 - uTime * 36.0) * 0.014 * uJitter * (0.45 + aInstParams.z * 0.9);
      pos.xz += normal.xz * pulse * edgeMask;
      vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
      vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
      vViewDir = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
	const SPEAR_FRAG = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vParams;
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      float uOpacity = vParams.x;
      if (uOpacity < 0.01) discard;
      float uDissolve = vParams.y;
      float uCharge = vParams.z;
      float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
      float fresnel = pow(1.0 - ndv, 2.0);
      float n1 = fbm2(vec2(vUv.x * 5.0, vUv.y * 10.0 - uTime * 8.0));
      float n2 = fbm2(vec2(vUv.x * 11.0 + 3.1, vUv.y * 18.0 - uTime * 14.5));
      float streak = smoothstep(0.30, 0.80, n1 * 0.62 + n2 * 0.52);

      float erode = smoothstep(uDissolve - 0.16, uDissolve + 0.08, n1 * 0.52 + vUv.y * 0.55);
      if (erode < 0.02) discard;

      float coreFactor = pow(ndv, 2.1) * (0.72 + 0.42 * streak) + smoothstep(0.80, 1.0, vUv.y) * 0.28;
      coreFactor += uCharge * 0.25 * (0.5 + 0.5 * sin(uTime * 28.0 + vUv.y * 14.0));

      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.08, 0.58, ndv + streak * 0.30));
      col = mix(col, uCoreColor, smoothstep(0.62, 1.15, coreFactor));
      col += uOuterColor * fresnel * (0.75 + streak * 0.45);

      float tipFade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.96, vUv.y);
      float alpha = clamp((0.68 + 0.32 * coreFactor) * tipFade * erode * uOpacity, 0.0, 1.0);
      gl_FragColor = vec4(col * (0.98 + uCharge * 0.28), alpha);
    }
  `;
	const CORE_INST_VERT = `
    attribute float aInstOpacity;
    varying float vOpacity;
    void main() {
      vOpacity = aInstOpacity;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    }
  `;
	const CORE_INST_FRAG = `
    varying float vOpacity;
    uniform vec3 uCoreColor;
    void main() {
      if (vOpacity < 0.01) discard;
      gl_FragColor = vec4(uCoreColor, vOpacity * 0.90);
    }
  `;
	const FLARE_INST_VERT = `
    attribute float aInstOpacity;
    varying vec2 vUv;
    varying float vOpacity;
    void main() {
      vUv = uv;
      vOpacity = aInstOpacity;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    }
  `;
	const FLARE_FRAG = `
    varying vec2 vUv;
    varying float vOpacity;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    void main() {
      if (vOpacity < 0.01) discard;
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      if (r > 1.0) discard;
      float star = exp(-abs(p.x) * 18.0) * exp(-abs(p.y) * 2.8)
                 + exp(-abs(p.y) * 18.0) * exp(-abs(p.x) * 2.8)
                 + exp(-abs(p.x + p.y) * 14.0) * exp(-abs(p.x - p.y) * 4.5) * 0.45
                 + exp(-abs(p.x - p.y) * 14.0) * exp(-abs(p.x + p.y) * 4.5) * 0.45;
      float glow = exp(-r * r * 9.0);
      float v = (glow * 0.78 + star * 0.65) * smoothstep(1.0, 0.25, r);
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.08, 0.45, v));
      col = mix(col, uCoreColor, smoothstep(0.55, 1.05, v));
      gl_FragColor = vec4(col * 1.05, clamp(v * vOpacity, 0.0, 0.92));
    }
  `;
	const HALO_VERT = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
	const SPEAR_HALO_INST_VERT = `
    attribute vec2 aInstParams;
    varying vec2 vUv;
    varying vec2 vParams;
    void main() {
      vUv = uv;
      vParams = aInstParams;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    }
  `;
	const HALO_FRAG = `
    varying vec2 vUv;
    varying vec2 vParams;
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      float uOpacity = vParams.x;
      if (uOpacity < 0.01) discard;
      float uSpin = vParams.y;
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      if (r > 0.96 || r < 0.32) discard;
      float ang = atan(p.y, p.x);

      float w1 = sin(ang * 2.0 - uTime * uSpin) * 0.018;
      float w2 = cos(ang * 3.0 + uTime * (uSpin * 0.7)) * 0.015;
      float ring1 = exp(-pow((r - (0.64 + w1)) * 34.0, 2.0));
      float ring2 = exp(-pow((r - (0.50 + w2)) * 38.0, 2.0)) * 0.78;
      float ring3 = exp(-pow((r - (0.78 - w1)) * 28.0, 2.0)) * 0.52;

      float spiral1 = sin(ang * 3.0 - uTime * uSpin + r * 18.0) * 0.5 + 0.5;
      float spiral2 = fbm2(vec2(ang * 2.6 + uTime * (uSpin * 0.5), r * 9.5));
      float fineArc = smoothstep(0.58, 0.88, spiral2) * exp(-pow((r - 0.63) * 8.5, 2.0)) * 0.42;

      float energy = ring1 * (0.55 + 0.60 * spiral1)
                   + ring2 * (0.48 + 0.55 * spiral2)
                   + ring3 * (0.40 + 0.50 * (1.0 - spiral1))
                   + fineArc;

      float radialCut = smoothstep(0.96, 0.78, r) * smoothstep(0.32, 0.44, r);
      float intensity = energy * radialCut;
      if (intensity < 0.02) discard;

      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.08, 0.45, intensity));
      col = mix(col, uCoreColor, smoothstep(0.62, 1.08, intensity));
      gl_FragColor = vec4(col * 0.92, clamp(intensity * 1.15 * uOpacity, 0.0, 0.92));
    }
  `;
	const TRAIL_INST_VERT = `
    attribute float aInstOpacity;
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying float vOpacity;
    uniform float uTime;
    void main() {
      vUv = uv;
      vOpacity = aInstOpacity;
      vec3 pos = position;
      float pulse = sin(uv.y * 32.0 - uTime * 36.0) * 0.007 * sin(uv.y * 3.14159);
      pos.xz += normal.xz * pulse;
      vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
      vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
      vViewDir = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
	const TRAIL_FRAG = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying float vOpacity;
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      if (vOpacity < 0.01) discard;
      float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
      float flow = fbm2(vec2(vUv.x * 6.0, vUv.y * 5.0 - uTime * 16.0));
      float streaks = smoothstep(0.28, 0.78, flow);
      float tailGrad = pow(vUv.y, 1.8) * smoothstep(1.0, 0.88, vUv.y);
      float val = streaks * tailGrad * (0.45 + 0.55 * ndv);
      if (val < 0.015) discard;
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.1, 0.55, val));
      col = mix(col, uCoreColor, smoothstep(0.65, 1.0, val));
      gl_FragColor = vec4(col * 0.95, clamp(val * vOpacity * 0.85, 0.0, 0.85));
    }
  `;
	const BOLT_VERT = `
    attribute float aAlpha;
    varying vec2 vUv;
    varying float vAlpha;
    void main() {
      vUv = uv;
      vAlpha = aAlpha;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
	const BOLT_FRAG = `
    varying vec2 vUv;
    varying float vAlpha;
    uniform float uOpacity;
    uniform float uBoost;
    uniform float uCoreBias;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    void main() {
      if (vAlpha < 0.01) discard;
      float d = abs(vUv.x - 0.5) * 2.0;
      float core = exp(-d * d * 15.0);
      float aura = exp(-d * d * 3.0);
      float endFade = smoothstep(0.0, 0.05, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.08, 0.58, aura));
      col = mix(col, uCoreColor, smoothstep(0.40, 0.88, core * uCoreBias));
      float alpha = clamp((aura * 0.72 + core * 0.78) * endFade * uOpacity * vAlpha, 0.0, 0.98);
      if (alpha < 0.01) discard;
      gl_FragColor = vec4(col * uBoost, alpha);
    }
  `;
	const WISP_INST_VERT = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    }
  `;
	const SLAB_VERT = `
    varying vec3 vNormalW;
    varying vec3 vWorldPos;
    varying vec3 vViewDir;
    void main() {
      vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
      vViewDir = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
	const SLAB_FRAG = `
    varying vec3 vNormalW;
    varying vec3 vWorldPos;
    varying vec3 vViewDir;
    uniform float uGlow;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    void main() {
      vec3 N = normalize(vNormalW);
      vec3 V = normalize(vViewDir);
      vec3 toCore = normalize(vec3(0.0, 2.2, 1.6) - vWorldPos);
      float coreDiff = max(dot(N, toCore), 0.0);
      float rim = pow(1.0 - abs(dot(N, V)), 2.6);
      vec3 basalt = vec3(0.032, 0.028, 0.036) + vec3(0.025, 0.022, 0.028) * max(N.y, 0.0);
      vec3 moltenEdge = uOuterColor * (coreDiff * 0.72 + rim * 0.55) + uMidColor * pow(coreDiff, 3.0) * 0.55;
      gl_FragColor = vec4(basalt + moltenEdge * uGlow, 1.0);
    }
  `;
	const GROUND_FRAG = `
    varying vec2 vUv;
    uniform float uTime;
    uniform float uCrackIntensity;
    uniform float uChargeRing;
    uniform float uScorch;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  

    float sdSeg(vec2 p, vec2 a, vec2 b) {
      vec2 pa = p - a, ba = b - a;
      float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
      return length(pa - ba * h);
    }
    float crispStroke(float d, float w) {
      return 1.0 - smoothstep(w * 0.38, w, d);
    }
    mat2 rot2(float a) {
      float c = cos(a), s = sin(a);
      return mat2(c, -s, s, c);
    }

    void main() {
      // PlaneGeometry rotated by -PI/2 around X maps vUv.y=1 to -Z and vUv.y=0 to +Z; flip Y so p=(dx/14, +dz/14) aligns strictly with spearConfigs targetPos.
      vec2 p = vec2(vUv.x * 2.0 - 1.0, 1.0 - vUv.y * 2.0);
      float r = length(p);
      if (r > 1.0) discard;
      float ang = atan(p.y, p.x);

      float warp = fbm2(p * 7.0 + vec2(1.3, 2.7)) * 0.36;
      float spokes = abs(sin((ang + warp) * 9.0));
      float spokes2 = abs(sin((ang - warp * 1.4) * 19.0 + 1.1));
      float crackA = smoothstep(0.018, 0.004, spokes) * smoothstep(0.96, 0.10, r);
      float crackB = smoothstep(0.012, 0.0025, spokes2) * smoothstep(0.78, 0.08, r);
      float ringCrack = crispStroke(abs(r - (0.72 + warp * 0.08)), 0.0065) * 0.72;
      float pulse = 0.88 + 0.12 * sin(uTime * 14.0 - r * 14.0);
      float cracks = (crackA * 0.85 + crackB * 0.62 + ringCrack * uScorch) * uCrackIntensity * pulse;

      float circleVis = max(uChargeRing, uScorch);
      float sigil = 0.0;
      if (circleVis > 0.01) {
        // Align seal frame strictly to the 4 flanking satellite pillar axes (angle = 0.08815 rad)
        vec2 pa = rot2(0.08815) * p;
        vec2 aa = abs(pa);
        vec2 q4 = vec2(max(aa.x, aa.y), min(aa.x, aa.y)); // 8-fold octant symmetry (x >= y >= 0)
        vec2 pd = rot2(0.78539816) * pa;
        vec2 ad = abs(pd);

        // 1. Sovereign Outer Astrolabe Rings (crisp architectural double-bevel + outer hairline)
        float rOut0 = crispStroke(abs(r - 0.775), 0.0028) * 0.65;
        float rOutA = crispStroke(abs(r - 0.742), 0.0062) * 1.15;
        float rOutB = crispStroke(abs(r - 0.708), 0.0036) * 0.88;
        float rMidA = crispStroke(abs(r - 0.648), 0.0046) * 0.98;
        float rMidB = crispStroke(abs(r - 0.527), 0.0034) * 0.72; // Passes directly through 4 pillar sockets

        // 2. Counter-Rotating Celestial Graduation Band & Segmented Rune Arcs (r = 0.652..0.705)
        float bandMask = step(0.654, r) * step(r, 0.704);
        float aAst = ang + uTime * 0.22;
        float majorTicks = smoothstep(0.962, 0.988, cos(aAst * 16.0)) * bandMask * 0.95;
        float minorTicks = smoothstep(0.968, 0.992, cos(aAst * 64.0)) * step(0.676, r) * step(r, 0.702) * 0.62;
        float outerBrackets = crispStroke(abs(r - 0.678), 0.0038) * smoothstep(0.32, 0.40, cos((ang - uTime * 0.34) * 8.0)) * 0.78;

        // 3. Inscribed Sacred Rhombus + Nested Double Frame (binds all 4 flanking pillars, ZERO stars)
        float manh = aa.x + aa.y;
        float rhomOuter = crispStroke(abs(manh - 0.527), 0.0056) * 1.12;
        float rhomInner = crispStroke(abs(manh - 0.486), 0.0032) * 0.82;
        // 45-deg counter-rotated square brace forming a regal octagonal sanctuary lattice
        float sqBrace = crispStroke(abs(max(ad.x, ad.y) - 0.456), 0.0042) * 0.86;
        // Precision diamond nodes at the 4 diagonal vertices (45/135/225/315 deg)
        vec2 qd = vec2(max(ad.x, ad.y), min(ad.x, ad.y));
        vec2 diagNodeP = abs(qd - vec2(0.456, 0.0));
        float diagNodeDist = diagNodeP.x + diagNodeP.y;
        float diagNodes = (crispStroke(abs(diagNodeDist - 0.036), 0.0040) * 0.95 + (1.0 - smoothstep(0.010, 0.016, diagNodeDist)) * 1.05);

        // 4. Four Cardinal Twin-Rail Thunder Conduits (central sanctuary -> 4 flanking pillar sockets)
        float cSpine = crispStroke(sdSeg(q4, vec2(0.225, 0.0), vec2(0.392, 0.0)), 0.0048) * 1.05;
        float cRails = crispStroke(sdSeg(q4, vec2(0.242, 0.020), vec2(0.382, 0.020)), 0.0030) * 0.85;
        // Outward energy chevrons along the conduits
        float chev1 = crispStroke(sdSeg(q4, vec2(0.280, 0.036), vec2(0.315, 0.0)), 0.0036) * 0.92;
        float chev2 = crispStroke(sdSeg(q4, vec2(0.330, 0.036), vec2(0.365, 0.0)), 0.0036) * 0.92;
        // Outer cardinal spear-tail finials extending beyond the astrolabe rim
        float finialStem = crispStroke(sdSeg(q4, vec2(0.742, 0.0), vec2(0.875, 0.0)), 0.0052) * 1.08;
        float finialBarb = crispStroke(sdSeg(q4, vec2(0.742, 0.044), vec2(0.815, 0.0)), 0.0036) * 0.88;
        float diagNeedle = crispStroke(sdSeg(vec2(max(ad.x, ad.y), min(ad.x, ad.y)), vec2(0.742, 0.0), vec2(0.825, 0.0)), 0.0038) * 0.78;

        // 5. Central Sanctuary Core Seal (frames the Central Great Pillar)
        float rInA = crispStroke(abs(r - 0.232), 0.0054) * 1.10;
        float rInB = crispStroke(abs(r - 0.204), 0.0032) * 0.84;
        float rCore = crispStroke(abs(r - 0.122), 0.0042) * 0.95;
        float innerRuneArc = crispStroke(abs(r - 0.164), 0.0048) * smoothstep(0.25, 0.34, cos((ang - uTime * 0.75) * 12.0)) * 0.88;
        float coreCross = crispStroke(sdSeg(q4, vec2(0.055, 0.0), vec2(0.198, 0.0)), 0.0042) * 0.95;
        float coreDia = crispStroke(abs(manh - 0.145), 0.0034) * 0.85;

        // 6. Four Flanking Pillar Socket Sub-Seals (exact pillar anchor coordinates)
        float subSeals = 0.0;
        vec2 sPos0 = vec2(-0.0464,  0.5250);
        vec2 sPos1 = vec2( 0.0464, -0.5250);
        vec2 sPos2 = vec2(-0.5250, -0.0464);
        vec2 sPos3 = vec2( 0.5250,  0.0464);
        for (int s = 0; s < 4; s++) {
          vec2 sc = (s == 0) ? sPos0 : ((s == 1) ? sPos1 : ((s == 2) ? sPos2 : sPos3));
          vec2 dp = p - sc;
          float sr = length(dp);
          if (sr < 0.155) {
            vec2 dpa = abs(rot2(0.08815) * dp);
            float sang = atan(dp.y, dp.x);
            float sRingA = crispStroke(abs(sr - 0.138), 0.0054) * 1.15;
            float sRingB = crispStroke(abs(sr - 0.112), 0.0032) * 0.88;
            float sArc = crispStroke(abs(sr - 0.084), 0.0036) * smoothstep(0.20, 0.30, cos((sang + uTime * 0.9) * 8.0)) * 0.85;
            float sDiaLine = crispStroke(abs(dpa.x + dpa.y - 0.105), 0.0036) * 0.92;
            float sReticle = crispStroke(sdSeg(vec2(max(dpa.x, dpa.y), min(dpa.x, dpa.y)), vec2(0.045, 0.0), vec2(0.135, 0.0)), 0.0034) * 0.88;
            float sCore = (1.0 - smoothstep(0.014, 0.024, sr)) * 1.15;
            subSeals += sRingA + sRingB + sArc + sDiaLine + sReticle + sCore;
          }
        }
        sigil = (rOut0 + rOutA + rOutB + rMidA + rMidB + majorTicks + minorTicks + outerBrackets +
                 rhomOuter + rhomInner + sqBrace + diagNodes +
                 cSpine + cRails + chev1 + chev2 + finialStem + finialBarb + diagNeedle +
                 rInA + rInB + rCore + innerRuneArc + coreCross + coreDia + subSeals) * circleVis;
      }

      float total = cracks + sigil;
      if (total < 0.02) discard;

      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.15, 0.55, total));
      col = mix(col, uCoreColor, smoothstep(0.68, 1.12, total));
      float edgeFade = smoothstep(1.0, 0.84, r);
      gl_FragColor = vec4(col * 1.12, clamp(total * edgeFade * 0.96, 0.0, 0.98));
    }
  `;
	const DOME_VERT = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vLocalPos;
    void main() {
      vUv = uv;
      vLocalPos = position;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vNormalW = normalize(mat3(modelMatrix) * normal);
      vViewDir = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
	const DOME_FRAG = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vLocalPos;
    uniform float uTime;
    uniform float uOpacity;
    uniform float uErode;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      if (vLocalPos.y < -0.02) discard;
      float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
      float fresnel = pow(1.0 - ndv, 3.6);
      float n = fbm2(vec2(vUv.x * 13.0 + uTime * 1.1, vUv.y * 8.0 - uTime * 2.8));
      float hexRip = smoothstep(0.58, 0.88, n) * (0.12 + 0.88 * fresnel);
      float dissolve = smoothstep(uErode - 0.14, uErode + 0.16, n + fresnel * 0.45);
      float groundRim = exp(-pow(vLocalPos.y * 6.4, 2.0)) * 0.45;
      float intensity = (fresnel * 0.95 + hexRip * 0.42 + groundRim) * dissolve;
      if (intensity < 0.02) discard;
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.16, 0.65, intensity));
      col = mix(col, uCoreColor, smoothstep(0.84, 1.40, intensity));
      gl_FragColor = vec4(col * 0.82, clamp(intensity * uOpacity * 0.26, 0.0, 0.38));
    }
  `;
	const CLOUD_VERT = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;
    uniform float uTime;
    void main() {
      vUv = uv;
      float d1 = sin(position.x * 3.7 + uTime * 1.7) * cos(position.y * 4.1 - uTime * 1.3);
      float d2 = sin(position.z * 5.2 + position.x * 2.9 - uTime * 2.2);
      vec3 displaced = position + normal * (d1 * 0.20 + d2 * 0.11);
      vec4 wp = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
      vWorldPos = wp.xyz;
      vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
      vViewDir = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
	const CLOUD_FRAG = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vWorldPos;
    uniform float uTime;
    uniform float uOpacity;
    uniform float uDissolve;
    uniform float uInnerFlash;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      vec3 N = normalize(vNormalW);
      vec3 V = normalize(vViewDir);
      float ndv = abs(dot(N, V));
      float n1 = fbm2(vec2(vUv.x * 5.0 + uTime * 0.45, vUv.y * 4.5 - uTime * 0.85));
      float erode = smoothstep(uDissolve - 0.12, uDissolve + 0.18, n1 * 0.72 + ndv * 0.35);
      if (erode < 0.04) discard;
      float n2 = fbm2(vec2(vUv.x * 11.0 - uTime * 0.9, vUv.y * 9.0 - uTime * 1.4));

      vec3 axisPt = vec3(0.0, clamp(vWorldPos.y, 1.2, 22.0), 1.6);
      float axisFacing = max(dot(N, normalize(axisPt - vWorldPos)), 0.0);
      float canopyMask = smoothstep(13.0, 18.5, vWorldPos.y);
      float baseUnderLit = smoothstep(7.2, 0.8, vWorldPos.y) * (0.28 + 0.72 * axisFacing);
      float canopyUnderLit = canopyMask * (max(-N.y, 0.0) * 0.65 + axisFacing * 0.55);
      float litFactor = clamp(baseUnderLit + canopyUnderLit, 0.0, 1.1);
      float crevice = smoothstep(0.60, 0.86, n1 * 0.55 + n2 * 0.55) * (0.25 + 0.75 * litFactor) * uInnerFlash;

      vec3 col = mix(vec3(0.020, 0.015, 0.024), vec3(0.062, 0.044, 0.046), smoothstep(0.26, 0.76, n1));
      col += uOuterColor * (litFactor * 0.40 + crevice * 0.78);
      col += uMidColor * (crevice * 0.72 + canopyUnderLit * 0.22 * uInnerFlash);
      col += uCoreColor * smoothstep(0.70, 0.96, crevice) * 0.58;

      float alpha = clamp(smoothstep(0.08, 0.54, ndv) * erode * uOpacity * 0.86, 0.0, 0.88);
      gl_FragColor = vec4(col, alpha);
    }
  `;
	const BLAST_HALO_INST_VERT = `
    attribute vec2 aInstParams;
    varying vec2 vUv;
    varying vec2 vParams;
    void main() {
      vUv = uv;
      vParams = aInstParams;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    }
  `;
	const BLAST_RING_FRAG = `
    varying vec2 vUv;
    varying vec2 vParams;
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    float crispBand(float d, float w) {
      return 1.0 - smoothstep(w * 0.35, w, d);
    }
    void main() {
      float uOpacity = vParams.x;
      if (uOpacity < 0.01) discard;
      float uPulse = vParams.y;
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      if (r > 1.0 || r < 0.32) discard;
      float ang = atan(p.y, p.x);
      float swirl = fbm2(vec2(ang * 4.0 - uTime * 3.2, r * 10.0));

      float arcA = 0.55 + 0.45 * smoothstep(-0.15, 0.08, sin(ang * 2.0 - uTime * 3.0));
      float arcB = 0.50 + 0.50 * smoothstep(-0.12, 0.10, sin(ang * 3.0 + uTime * 3.8));
      float ringOuterA = crispBand(abs(r - 0.90), 0.011) * arcA;
      float ringOuterB = crispBand(abs(r - 0.855), 0.006) * 0.85;
      float ringMid    = crispBand(abs(r - 0.73), 0.010) * arcB * 0.95;
      float ringInner  = crispBand(abs(r - 0.57), 0.008) * (0.65 + 0.35 * swirl) * 0.80;

      float tickBand = step(0.75, r) * step(r, 0.84);
      float ticks = smoothstep(0.92, 0.97, cos(ang * 30.0 - uTime * 2.2)) * tickBand * 0.85;
      float notches = smoothstep(0.96, 0.99, cos(ang * 5.0 + uTime * 1.5)) * step(0.68, r) * step(r, 0.78) * 0.95;
      float tightGlow = exp(-pow((r - 0.89) * 34.0, 2.0)) * 0.22 + exp(-pow((r - 0.73) * 36.0, 2.0)) * 0.16;

      float val = (ringOuterA + ringOuterB + ringMid + ringInner + ticks + notches + tightGlow) * (1.0 + uPulse * 0.70);
      if (val < 0.025) discard;
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.14, 0.52, val));
      col = mix(col, uCoreColor, smoothstep(0.64, 1.02, val));
      gl_FragColor = vec4(col * (1.02 + uPulse * 0.35), clamp(val * uOpacity * 0.82, 0.0, 0.88));
    }
  `;
	const PLUME_FRAG = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    uniform float uTime;
    uniform float uOpacity;
    uniform float uDissolve;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
      float flow = fbm2(vec2(vUv.x * 8.0 + sin(vUv.y * 5.0) * 0.6 - uTime * 2.6, vUv.y * 6.0 - uTime * 7.5));
      float fine = fbm2(vec2(vUv.x * 16.0 + uTime * 3.4, vUv.y * 12.0 - uTime * 11.0));
      float wisps = smoothstep(0.40 + uDissolve * 0.45, 0.82, flow * 0.62 + fine * 0.48);
      float vertFade = smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.65, vUv.y);
      float rimFocus = smoothstep(0.95, 0.20, ndv) * smoothstep(0.02, 0.26, ndv);
      float val = wisps * vertFade * (0.28 + 0.72 * rimFocus);
      if (val < 0.02) discard;
      vec3 col = mix(uOuterColor * 0.95, uMidColor, smoothstep(0.18, 0.68, val));
      col = mix(col, uCoreColor, smoothstep(0.80, 1.15, val));
      gl_FragColor = vec4(col * 0.82, clamp(val * 0.32 * uOpacity, 0.0, 0.36));
    }
  `;
	const PILLAR_INST_VERT = `
    attribute vec4 aInstParams;
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vParams;
    uniform float uTime;
    uniform float uJitter;
    void main() {
      vUv = uv;
      vParams = aInstParams.xyz;
      float seed = aInstParams.w;
      float qt = floor(uTime * 18.0 + seed * 3.7);
      float kinkX = sin(uv.y * 19.0 + qt * 3.7 + seed) * 0.23 + cos(uv.y * 41.0 - qt * 7.1) * 0.11;
      float kinkZ = cos(uv.y * 23.0 - qt * 5.3 - seed) * 0.23 + sin(uv.y * 47.0 + qt * 4.9) * 0.11;
      float wave1 = sin(uv.y * 34.0 - uTime * 42.0 + uv.x * 12.566 + seed) * 0.13;
      float baseFlare = exp(-uv.y * 5.8) * 0.52;
      float cY = aInstParams.z;
      float bulge = exp(-pow((uv.y - cY) * 9.5, 2.0)) * step(0.001, cY) * step(cY, 1.15) * 0.42;
      vec3 displaced = position + normal * (wave1 * uJitter + baseFlare * 0.20 + bulge);
      displaced.x += kinkX * uJitter * smoothstep(0.02, 0.18, uv.y);
      displaced.z += kinkZ * uJitter * smoothstep(0.02, 0.18, uv.y);
      vec4 wp = modelMatrix * instanceMatrix * vec4(displaced, 1.0);
      vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
      vViewDir = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
	const PILLAR_CORE_FRAG = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vParams;
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      float uOpacity = vParams.x;
      if (uOpacity < 0.01) discard;
      float uDissolve = vParams.y;
      float uCascadeY = vParams.z;
      float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
      float q1 = floor(uTime * 20.0);
      float q2 = floor(uTime * 13.0 + 3.7);
      float warpA = fbm(vec2(vUv.x * 6.0 + q1 * 1.37, vUv.y * 9.0 - uTime * 18.0)) * 2.4;
      float warpB = fbm2(vec2(vUv.x * 13.0 - q2 * 2.13, vUv.y * 18.0 - uTime * 26.0)) * 1.9;
      float vein1 = pow(clamp(1.0 - abs(sin((vUv.x * 5.0 + vUv.y * 1.4 + warpA) * 3.14159)), 0.0, 1.0), 7.5);
      float vein2 = pow(clamp(1.0 - abs(sin((vUv.x * 11.0 - vUv.y * 2.6 + warpB) * 3.14159)), 0.0, 1.0), 9.0);
      float vein3 = pow(clamp(1.0 - abs(sin((vUv.x * 19.0 + warpA * 1.3 - warpB) * 3.14159)), 0.0, 1.0), 10.0);
      float boltNetwork = vein1 * 1.15 + vein2 * 0.95 + vein3 * 0.72;

      float flicker = 0.74 + 0.26 * sin(q1 * 11.3 + vUv.y * 7.0);
      float erode = smoothstep(uDissolve - 0.12, uDissolve + 0.14, boltNetwork * 0.65 + ndv * 0.45 + (1.0 - vUv.y) * 0.10);
      if (erode < 0.02) discard;

      float vertFade = smoothstep(0.0, 0.03, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
      float spineCore = pow(ndv, 2.6) * 0.62 * flicker;
      float baseHot = exp(-vUv.y * 6.5) * 0.55;
      float cascadeWave = exp(-pow((vUv.y - uCascadeY) * 11.0, 2.0)) * step(0.001, uCascadeY) * step(uCascadeY, 1.15) * 0.80;
      float intensity = (spineCore + boltNetwork * (0.45 + 0.65 * ndv) + baseHot * ndv + cascadeWave) * vertFade * erode;
      if (intensity < 0.04) discard;

      float fRim = 1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir)));
      float sheathRim = (fRim * fRim) * 0.24 * vertFade * erode;
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.14, 0.48, intensity));
      col = mix(col, uCoreColor, smoothstep(0.55, 0.96, intensity)) + uMidColor * sheathRim;
      gl_FragColor = vec4(col * 1.26, clamp((intensity + sheathRim * 0.65) * uOpacity * 0.94, 0.0, 0.95));
    }
  `;
	const PILLAR_DARK_FRAG = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    varying vec3 vParams;
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      float uOpacity = vParams.x;
      if (uOpacity < 0.01) discard;
      float uDissolve = vParams.y;
      float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
      float spiralX = vUv.x * 7.0 + vUv.y * 5.6 - uTime * 3.4;
      float n1 = fbm(vec2(spiralX, vUv.y * 8.0 - uTime * 11.5));
      float n2 = fbm2(vec2(vUv.x * 15.0 - vUv.y * 4.5 + uTime * 2.8, vUv.y * 14.0 - uTime * 16.0));
      float field = n1 * 0.62 + n2 * 0.48;
      float darkBand = smoothstep(0.54 + uDissolve * 0.36, 0.68 + uDissolve * 0.32, field);
      float edgeHot  = smoothstep(0.47 + uDissolve * 0.36, 0.56 + uDissolve * 0.36, field) * (1.0 - darkBand);
      float vertFade = smoothstep(0.02, 0.12, vUv.y) * smoothstep(0.98, 0.78, vUv.y);
      float rimGate  = smoothstep(0.08, 0.34, ndv) * smoothstep(0.96, 0.42, ndv);
      float mask = (darkBand + edgeHot * 0.85) * vertFade * rimGate;
      if (mask < 0.03) discard;

      vec3 col = mix(mix(uOuterColor * 1.15, uMidColor * 1.25, edgeHot), vec3(0.018, 0.008, 0.016), smoothstep(0.15, 0.55, darkBand));
      gl_FragColor = vec4(col, clamp(mask * uOpacity * 0.86, 0.0, 0.88));
    }
  `;
	const HELIX_BLADE_INST_VERT = `
    attribute vec2 aInstParams;
    varying vec2 vUv;
    varying vec2 vParams;
    uniform float uTime;
    uniform float uJitter;
    void main() {
      vUv = uv;
      vParams = aInstParams;
      float instSeed = instanceMatrix[3][0] * 0.41 + instanceMatrix[3][2] * 0.29;
      float ripple = sin(uv.y * 34.0 - uTime * 44.0 + uv.x * 6.283 + instSeed) * 0.11 * uJitter;
      vec3 p = position + normal * ripple;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0);
    }
  `;
	const HELIX_BLADE_FRAG = `
    varying vec2 vUv;
    varying vec2 vParams;
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      float uOpacity = vParams.x;
      if (uOpacity < 0.01) discard;
      float uDissolve = vParams.y;
      float n1 = fbm2(vec2(vUv.x * 3.5, vUv.y * 14.0 - uTime * 16.5));
      float qt = floor(uTime * 19.0);
      float zigzag = fbm2(vec2(vUv.x * 5.0 + qt * 1.7, vUv.y * 22.0 - uTime * 28.0));
      float crackArc = pow(clamp(1.0 - abs(sin((vUv.x * 3.0 + zigzag * 2.2) * 3.14159)), 0.0, 1.0), 6.0);
      float edgeShape = smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.24 + n1 * 0.58, vUv.x);
      float dissolveCut = smoothstep(uDissolve - 0.10, uDissolve + 0.16, n1 * 0.82 + crackArc * 0.45);
      float tipFade = smoothstep(0.0, 0.07, vUv.y) * smoothstep(1.0, 0.84, vUv.y);
      float val = (edgeShape * 0.48 + crackArc * 1.05) * smoothstep(1.0, 0.08, vUv.x) * dissolveCut * tipFade;
      if (val < 0.05) discard;
      float leadingHot = exp(-pow((vUv.x - 0.12) * 9.0, 2.0)) + crackArc * 0.75;
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.14, 0.52, val + leadingHot * 0.30));
      col = mix(col, uCoreColor, smoothstep(0.52, 0.92, leadingHot * 0.92 + val * 0.32));
      gl_FragColor = vec4(col * 1.20, clamp(val * uOpacity * 0.82, 0.0, 0.88));
    }
  `;
	const SPIKE_VERT = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    void main() {
      vUv = uv;
      vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
      vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
      vViewDir = normalize(cameraPosition - wp.xyz);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;
	const SPIKE_FRAG = `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vViewDir;
    uniform float uTime;
    uniform float uOpacity;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      float ndv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
      float n = fbm2(vec2(vUv.x * 5.0, vUv.y * 8.0 - uTime * 15.0));
      float tip = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
      float val = pow(ndv, 1.8) * (0.6 + 0.5 * n) * tip;
      if (val < 0.02) discard;
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.1, 0.55, val));
      col = mix(col, uCoreColor, smoothstep(0.60, 1.0, val));
      gl_FragColor = vec4(col * 1.32, clamp(val * uOpacity * 0.94, 0.0, 0.94));
    }
  `;
	const WAVE_INST_VERT = `
    attribute float aInstOpacity;
    varying vec2 vUv;
    varying float vOpacity;
    void main() {
      vUv = uv;
      vOpacity = aInstOpacity;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
    }
  `;
	const WAVE_RING_FRAG = `
    varying vec2 vUv;
    varying float vOpacity;
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uMidColor;
    uniform vec3 uOuterColor;
    
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }
    float fbm(vec2 p) {
      float v = 0.57 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.285 * vnoise(p);
      p = p * 2.05 + vec2(17.1, 31.7);
      v += 0.145 * vnoise(p);
      return v;
    }
    float fbm2(vec2 p) {
      return 0.667 * vnoise(p) + 0.333 * vnoise(p * 2.07 + vec2(17.1, 31.7));
    }
  
    void main() {
      if (vOpacity < 0.01) discard;
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      if (r > 1.0 || r < 0.48) discard;
      float ang = atan(p.y, p.x);
      float n = fbm2(vec2(ang * 4.5 + uTime * 1.8, r * 12.0));
      float ridge = exp(-pow((r - 0.87) * 24.0, 2.0));
      float trail = smoothstep(0.48, 0.87, r) * smoothstep(0.98, 0.87, r) * (0.35 + 0.65 * n);
      float val = ridge * 0.90 + trail * 0.42;
      vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.15, 0.62, val));
      col = mix(col, uCoreColor, smoothstep(0.76, 1.14, val));
      gl_FragColor = vec4(col * 0.86, clamp(val * vOpacity * 0.52, 0.0, 0.54));
    }
  `;
	function createSpearGeometry(length, maxRadius, radialSegs) {
		const pts = [
			new three.Vector2(.001, -length * .46),
			new three.Vector2(maxRadius * .22, -length * .32),
			new three.Vector2(maxRadius * .58, -length * .1),
			new three.Vector2(maxRadius * 1, length * .1),
			new three.Vector2(maxRadius * .78, length * .26),
			new three.Vector2(maxRadius * .28, length * .43),
			new three.Vector2(.001, length * .54)
		];
		const geo = new three.LatheGeometry(pts, radialSegs || 12);
		geo.computeVertexNormals();
		return geo;
	}
	function createCrossPlaneGeometry(size) {
		const h = size * .5;
		const pos = new Float32Array([
			-h,
			-h,
			0,
			h,
			-h,
			0,
			h,
			h,
			0,
			-h,
			h,
			0,
			0,
			-h,
			-h,
			0,
			-h,
			h,
			0,
			h,
			h,
			0,
			h,
			-h
		]);
		const uvs = new Float32Array([
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1,
			0,
			0,
			1,
			0,
			1,
			1,
			0,
			1
		]);
		const idx = [
			0,
			1,
			2,
			0,
			2,
			3,
			4,
			5,
			6,
			4,
			6,
			7
		];
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.BufferAttribute(pos, 3));
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setIndex(idx);
		return geo;
	}
	function createAngularRockGeometry(baseRadius, flatY, wSeg, hSeg) {
		const geo = new three.SphereGeometry(baseRadius || .18, wSeg || 5, hSeg || 4);
		const pos = geo.attributes.position;
		const v = new three.Vector3();
		for (let i = 0; i < pos.count; i++) {
			v.fromBufferAttribute(pos, i);
			const dirKey = Math.round(v.x * 100) * 1.3 + Math.round(v.y * 100) * 2.7 + Math.round(v.z * 100) * 4.1;
			v.multiplyScalar(.72 + hash11(dirKey) * .56);
			v.y *= flatY || .65;
			pos.setXYZ(i, v.x, v.y, v.z);
		}
		geo.computeVertexNormals();
		return geo;
	}
	function createHelicalBladesGeometry(strandCount, height, segments) {
		const positions = [], normals = [], uvs = [], indices = [];
		const turns = 2.15;
		for (let s = 0; s < strandCount; s++) {
			const baseAng = s / strandCount * Math.PI * 2;
			const vOffset = positions.length / 3;
			const dir = s % 2 === 0 ? 1 : -1;
			for (let i = 0; i <= segments; i++) {
				const f = i / segments;
				const y = f * height;
				const waist = 1 - .34 * Math.exp(-Math.pow((f - .22) * 4.5, 2));
				const rInner = (2.25 + f * 1.55 + Math.exp(-f * 6) * 1.5) * waist;
				const bladeW = (1.2 + Math.sin(f * Math.PI) * 1.1) * (1 - f * .28);
				const ang = baseAng + f * Math.PI * 2 * turns * dir;
				const ca = Math.cos(ang), sa = Math.sin(ang);
				const lagAng = ang - .26 * dir;
				const cl = Math.cos(lagAng), sl = Math.sin(lagAng);
				const rOuter = rInner + bladeW;
				positions.push(ca * rInner, y, sa * rInner, cl * rOuter, Math.max(.05, y - bladeW * .36), sl * rOuter);
				normals.push(ca, .18, sa, cl, -.18, sl);
				uvs.push(0, f, 1, f);
				if (i < segments) {
					const a = vOffset + i * 2;
					indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
				}
			}
		}
		const geo = new three.BufferGeometry();
		geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
		geo.setAttribute("normal", new three.Float32BufferAttribute(normals, 3));
		geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
		geo.setIndex(indices);
		geo.computeVertexNormals();
		return geo;
	}
	function createRibbonBatch(count, segments) {
		const vertsPerRibbon = (segments + 1) * 4;
		const totalVerts = count * vertsPerRibbon;
		const positions = new Float32Array(totalVerts * 3);
		const uvs = new Float32Array(totalVerts * 2);
		const alphas = new Float32Array(totalVerts);
		const indices = [];
		for (let r = 0; r < count; r++) {
			const vOff = r * vertsPerRibbon;
			for (let i = 0; i <= segments; i++) {
				const v = i / segments;
				const base = vOff + i * 4;
				uvs[(base + 0) * 2] = 0;
				uvs[(base + 0) * 2 + 1] = v;
				uvs[(base + 1) * 2] = 1;
				uvs[(base + 1) * 2 + 1] = v;
				uvs[(base + 2) * 2] = 0;
				uvs[(base + 2) * 2 + 1] = v;
				uvs[(base + 3) * 2] = 1;
				uvs[(base + 3) * 2 + 1] = v;
				if (i < segments) {
					const n = vOff + (i + 1) * 4;
					indices.push(base + 0, base + 1, n + 0, base + 1, n + 1, n + 0);
					indices.push(base + 2, base + 3, n + 2, base + 3, n + 3, n + 2);
				}
			}
		}
		const geo = new three.BufferGeometry();
		const posAttr = new three.BufferAttribute(positions, 3);
		const alphaAttr = new three.BufferAttribute(alphas, 1);
		if (three.DynamicDrawUsage !== void 0) {
			posAttr.setUsage(three.DynamicDrawUsage);
			alphaAttr.setUsage(three.DynamicDrawUsage);
		}
		geo.setAttribute("position", posAttr);
		geo.setAttribute("uv", new three.BufferAttribute(uvs, 2));
		geo.setAttribute("aAlpha", alphaAttr);
		geo.setIndex(indices);
		return geo;
	}
	function zeroRibbonInBatch(geo, slotIdx, segments) {
		const vertsPerRibbon = (segments + 1) * 4;
		const posArr = geo.attributes.position.array;
		const alphaArr = geo.attributes.aAlpha.array;
		const vStart = slotIdx * vertsPerRibbon;
		posArr.fill(0, vStart * 3, (vStart + vertsPerRibbon) * 3);
		alphaArr.fill(0, vStart, vStart + vertsPerRibbon);
	}
	const _vStart = new three.Vector3();
	const _vEnd = new three.Vector3();
	const _vDir = new three.Vector3();
	const _vSideA = new three.Vector3();
	const _vSideB = new three.Vector3();
	const _vUp = new three.Vector3(0, 1, 0);
	const _vAltUp = new three.Vector3(1, 0, 0);
	const _vPt = new three.Vector3();
	const _mat4 = new three.Matrix4();
	const _quat = new three.Quaternion();
	const _euler = new three.Euler();
	const _pos = new three.Vector3();
	const _scl = new three.Vector3();
	const _lookMat = new three.Matrix4();
	function updateRibbonInBatch(geo, slotIdx, segments, start, end, width, jagAmp, seed, timeStep, archOffset, taperTip, alphaVal) {
		const arr = geo.attributes.position.array;
		const alphaArr = geo.attributes.aAlpha.array;
		const vOff = slotIdx * ((segments + 1) * 4);
		_vDir.subVectors(end, start);
		const len = _vDir.length();
		if (len < .001 || alphaVal <= .005) {
			zeroRibbonInBatch(geo, slotIdx, segments);
			return;
		}
		_vDir.divideScalar(len);
		const refUp = Math.abs(_vDir.y) > .92 ? _vAltUp : _vUp;
		_vSideA.crossVectors(_vDir, refUp).normalize();
		_vSideB.crossVectors(_vDir, _vSideA).normalize();
		const s1 = seed * 13.7 + timeStep * 5.13;
		const s2 = seed * 29.3 + timeStep * 9.41;
		const ph1 = hash11(s1) * 6.283185;
		const ph2 = hash11(s2) * 6.283185;
		const invSeg = 1 / segments;
		for (let i = 0; i <= segments; i++) {
			const f = i * invSeg;
			_vPt.lerpVectors(start, end, f);
			const env = Math.sin(f * 3.14159265);
			const halfI = i >> 1;
			const macroA = Math.sin(f * 6.283185 + ph1) * .52;
			const macroB = Math.cos(f * 6.283185 + ph2) * .52;
			const midA = (hash11(s1 + halfI * 3.17) - .5) * 1.15;
			const midB = (hash11(s2 + halfI * 5.23) - .5) * 1.15;
			const microA = (hash11(s1 + i * 7.31) - .5) * .55;
			const microB = (hash11(s2 + i * 8.19) - .5) * .55;
			const arch = archOffset ? env * archOffset : 0;
			const offA = ((macroA + midA + microA) * jagAmp + arch) * env;
			const offB = (macroB + midB + microB) * jagAmp * env;
			const px = _vPt.x + _vSideA.x * offA + _vSideB.x * offB;
			const py = _vPt.y + _vSideA.y * offA + _vSideB.y * offB;
			const pz = _vPt.z + _vSideA.z * offA + _vSideB.z * offB;
			const w = width * (taperTip ? 1 - f * .9 : .18 + .82 * env) * (.72 + .38 * hash11(seed * 7.1 + i * 1.9 + timeStep));
			const vBase = vOff + i * 4;
			alphaArr[vBase] = alphaArr[vBase + 1] = alphaArr[vBase + 2] = alphaArr[vBase + 3] = alphaVal;
			const base = vBase * 3;
			const ax = _vSideA.x * w, ay = _vSideA.y * w, az = _vSideA.z * w;
			const bx = _vSideB.x * w, by = _vSideB.y * w, bz = _vSideB.z * w;
			arr[base + 0] = px - ax;
			arr[base + 1] = py - ay;
			arr[base + 2] = pz - az;
			arr[base + 3] = px + ax;
			arr[base + 4] = py + ay;
			arr[base + 5] = pz + az;
			arr[base + 6] = px - bx;
			arr[base + 7] = py - by;
			arr[base + 8] = pz - bz;
			arr[base + 9] = px + bx;
			arr[base + 10] = py + by;
			arr[base + 11] = pz + bz;
		}
	}
	var FiveThunderSpearsVFX = class {
		constructor(scene, options = {}) {
			this.scene = scene;
			this.duration = LANCE_TIMING.duration;
			this.group = new three.Group();
			scene.add(this.group);
			this.quality = options.quality || "high";
			this.colors = {
				core: new three.Color(options.coreColor || "#fff8e2"),
				mid: new three.Color(options.midColor || "#ffb829"),
				outer: new three.Color(options.outerColor || "#c44205")
			};
			this.jitterScale = finiteRange(options.jitterScale, 0, 4, 2);
			this.energyIntensity = finiteRange(options.energyIntensity, .4, 1.8, 1);
			this.pillarHeight = finiteRange(options.pillarHeight, .4, 2, 1);
			this.pillarRadius = finiteRange(options.pillarRadius, .4, 2, 1);
			this.formationSpread = finiteRange(options.formationSpread, .5, 1.8, 1);
			this.spearScale = finiteRange(options.spearScale, .5, 2, 1);
			this.density = finiteRange(options.density, .25, 1, 1);
			this.burstDuration = finiteRange(options.burstDuration, 1, 6, LANCE_TIMING.sustainEnd - LANCE_TIMING.eruption);
			this._syncDuration();
			this._sharedUniforms = {
				uCoreColor: { value: this.colors.core },
				uMidColor: { value: this.colors.mid },
				uOuterColor: { value: this.colors.outer }
			};
			this._spearCenters = [];
			for (let i = 0; i < 5; i++) this._spearCenters.push(new three.Vector3());
			this._waveStarts = [
				4.8,
				5.18,
				5.62,
				6.15
			];
			this._ringSpecs = [
				{
					y: 2.6,
					maxR: 6.2,
					tiltX: Math.PI * .5 + .04,
					tiltY: .03
				},
				{
					y: 7.4,
					maxR: 9.4,
					tiltX: Math.PI * .5 + .22,
					tiltY: .12
				},
				{
					y: 11.8,
					maxR: 8.4,
					tiltX: Math.PI * .5 - .25,
					tiltY: -.14
				},
				{
					y: 16.4,
					maxR: 11.2,
					tiltX: Math.PI * .5 + .06,
					tiltY: -.05
				},
				{
					y: 20.8,
					maxR: 14,
					tiltX: Math.PI * .5 - .03,
					tiltY: .02
				}
			];
			this._lastSpearArcKey = -1;
			this._lastChargeKey = -1;
			this._lastDetKey = -1;
			this._lastBranchKey = -1;
			this._lastParamSig = "";
			this._buildAllLayers();
			this._applyFormation();
			this.setQuality(this.quality);
		}
		_syncDuration() {
			const baseTail = LANCE_TIMING.duration - LANCE_TIMING.sustainEnd;
			this.duration = LANCE_TIMING.eruption + this.burstDuration + baseTail;
		}
		_mapTimeline(t) {
			const clamped = clamp(t, 0, this.duration);
			const baseBurst = LANCE_TIMING.sustainEnd - LANCE_TIMING.eruption;
			if (Math.abs(this.burstDuration - baseBurst) < 1e-6) return clamp(clamped, 0, LANCE_TIMING.duration);
			if (clamped <= LANCE_TIMING.eruption) return clamped;
			const sustainEndNow = LANCE_TIMING.eruption + this.burstDuration;
			if (clamped <= sustainEndNow) return LANCE_TIMING.eruption + (clamped - LANCE_TIMING.eruption) / this.burstDuration * baseBurst;
			return clamp(LANCE_TIMING.sustainEnd + (clamped - sustainEndNow), 0, LANCE_TIMING.duration);
		}
		_applyFormation() {
			const spread = this.formationSpread;
			const spScale = this.spearScale;
			for (let i = 0; i < 5; i++) {
				const cfg = this.spearConfigs[i];
				const base = this._baseTargets[i];
				if (i > 0) cfg.targetPos.set(base.x * spread, base.y, 1.6 + (base.z - 1.6) * spread);
				else cfg.targetPos.copy(base);
				this._spearDirs[i].subVectors(cfg.targetPos, cfg.spawnPos).normalize();
				this._spearPlantedPos[i].copy(cfg.targetPos).addScaledVector(this._spearDirs[i], -cfg.length * spScale * .22);
				this._spearQuats[i].setFromUnitVectors(_vUp, this._spearDirs[i]);
			}
			if (this.groundDecal) this.groundDecal.scale.set(spread, 1, spread);
			this._lastParamSig = "";
		}
		_applyCounts() {
			const mult = (this.quality === "low" ? .55 : this.quality === "medium" ? .78 : 1) * this.density;
			this._activeClouds = Math.max(8, Math.round(this.cloudCount * mult));
			this._activeSparks = Math.max(36, Math.round(this.sparkCount * mult));
			this._activeDebris = Math.max(8, Math.round(this.debrisCount * mult));
			this._activeWisps = Math.max(6, Math.round(this.wispCount * mult));
			this.cloudInst.count = this._activeClouds;
			this.sparkInst.count = this._activeSparks;
			this.debrisInst.count = this._activeDebris;
			this.wispInst.count = this._activeWisps;
			this._lastParamSig = "";
		}
		setQuality(tier) {
			this.quality = tier;
			this._applyCounts();
		}
		setTunables(next) {
			let formationDirty = false;
			let countDirty = false;
			if (next.energyIntensity !== this.energyIntensity) this.energyIntensity = next.energyIntensity;
			if (next.jitterScale !== this.jitterScale) this.jitterScale = next.jitterScale;
			if (next.pillarHeight !== this.pillarHeight) this.pillarHeight = next.pillarHeight;
			if (next.pillarRadius !== this.pillarRadius) this.pillarRadius = next.pillarRadius;
			if (next.formationSpread !== this.formationSpread) {
				this.formationSpread = next.formationSpread;
				formationDirty = true;
			}
			if (next.spearScale !== this.spearScale) {
				this.spearScale = next.spearScale;
				formationDirty = true;
			}
			if (next.density !== this.density) {
				this.density = next.density;
				countDirty = true;
			}
			if (next.burstDuration !== this.burstDuration) {
				this.burstDuration = next.burstDuration;
				this._syncDuration();
			}
			if (formationDirty) this._applyFormation();
			if (countDirty) this._applyCounts();
			this._lastParamSig = "";
		}
		setColors(coreHex, midHex, outerHex) {
			this.colors.core.set(coreHex);
			this.colors.mid.set(midHex);
			this.colors.outer.set(outerHex);
			if (this.sparkMat) this.sparkMat.color.copy(this.colors.mid);
			if (this.debrisEmissiveMat) this.debrisEmissiveMat.emissive.copy(this.colors.outer);
			if (this.pointLight) this.pointLight.color.copy(this.colors.mid);
		}
		_buildAllLayers() {
			this.spearConfigs = [
				{
					isGreat: true,
					length: 9.8,
					radius: .175,
					spawnPos: new three.Vector3(0, 16.5, -20.5),
					targetPos: new three.Vector3(0, 0, 1.6),
					formStart: 0,
					formEnd: .85,
					launchStart: 2.3,
					impactTime: LANCE_TIMING.impacts[4],
					haloScale: 0
				},
				{
					isGreat: false,
					length: 5.8,
					radius: .086,
					spawnPos: new three.Vector3(-2.6, 15.6, -20),
					targetPos: new three.Vector3(-.65, 0, 8.95),
					formStart: .72,
					formEnd: 1.25,
					launchStart: 1.5,
					impactTime: LANCE_TIMING.impacts[0],
					haloScale: 1.52
				},
				{
					isGreat: false,
					length: 5.8,
					radius: .086,
					spawnPos: new three.Vector3(2.6, 15.6, -20),
					targetPos: new three.Vector3(.65, 0, -5.75),
					formStart: .82,
					formEnd: 1.32,
					launchStart: 1.7,
					impactTime: LANCE_TIMING.impacts[1],
					haloScale: 1.52
				},
				{
					isGreat: false,
					length: 5.3,
					radius: .078,
					spawnPos: new three.Vector3(-4.6, 14.2, -19.2),
					targetPos: new three.Vector3(-7.35, 0, .95),
					formStart: .92,
					formEnd: 1.42,
					launchStart: 1.9,
					impactTime: LANCE_TIMING.impacts[2],
					haloScale: 1.38
				},
				{
					isGreat: false,
					length: 5.3,
					radius: .078,
					spawnPos: new three.Vector3(4.6, 14.2, -19.2),
					targetPos: new three.Vector3(7.35, 0, 2.25),
					formStart: 1,
					formEnd: 1.5,
					launchStart: 2.1,
					impactTime: LANCE_TIMING.impacts[3],
					haloScale: 1.38
				}
			];
			this._baseTargets = this.spearConfigs.map((cfg) => cfg.targetPos.clone());
			this._spearDirs = this.spearConfigs.map((cfg) => new three.Vector3().subVectors(cfg.targetPos, cfg.spawnPos).normalize());
			this._spearPlantedPos = this.spearConfigs.map((cfg, i) => new three.Vector3().copy(cfg.targetPos).addScaledVector(this._spearDirs[i], -cfg.length * .22));
			this._spearQuats = this._spearDirs.map((d) => new three.Quaternion().setFromUnitVectors(_vUp, d));
			const unitSpearGeo = createSpearGeometry(1, 1, 12);
			this._spearOuterParams = /* @__PURE__ */ new Float32Array(20);
			unitSpearGeo.setAttribute("aInstParams", new three.InstancedBufferAttribute(this._spearOuterParams, 4));
			this.spearOuterMat = new three.ShaderMaterial({
				vertexShader: SPEAR_INST_VERT,
				fragmentShader: SPEAR_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uJitter: { value: 1 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.spearOuterInst = new three.InstancedMesh(unitSpearGeo, this.spearOuterMat, 5);
			this.spearOuterInst.frustumCulled = false;
			this.group.add(this.spearOuterInst);
			const unitCoreGeo = createSpearGeometry(.96, .34, 10);
			this._spearCoreOps = /* @__PURE__ */ new Float32Array(5);
			unitCoreGeo.setAttribute("aInstOpacity", new three.InstancedBufferAttribute(this._spearCoreOps, 1));
			this.spearCoreMat = new three.ShaderMaterial({
				vertexShader: CORE_INST_VERT,
				fragmentShader: CORE_INST_FRAG,
				uniforms: { ...this._sharedUniforms },
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending
			});
			this.spearCoreInst = new three.InstancedMesh(unitCoreGeo, this.spearCoreMat, 5);
			this.spearCoreInst.frustumCulled = false;
			this.group.add(this.spearCoreInst);
			const unitFlareGeo = createCrossPlaneGeometry(1);
			this._spearFlareOps = /* @__PURE__ */ new Float32Array(5);
			unitFlareGeo.setAttribute("aInstOpacity", new three.InstancedBufferAttribute(this._spearFlareOps, 1));
			this.spearFlareMat = new three.ShaderMaterial({
				vertexShader: FLARE_INST_VERT,
				fragmentShader: FLARE_FRAG,
				uniforms: { ...this._sharedUniforms },
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.spearFlareInst = new three.InstancedMesh(unitFlareGeo, this.spearFlareMat, 5);
			this.spearFlareInst.frustumCulled = false;
			this.group.add(this.spearFlareInst);
			const spearHaloGeo = new three.PlaneGeometry(2.1, 2.1);
			this._spearHaloParams = /* @__PURE__ */ new Float32Array(8);
			spearHaloGeo.setAttribute("aInstParams", new three.InstancedBufferAttribute(this._spearHaloParams, 2));
			this.spearHaloMat = new three.ShaderMaterial({
				vertexShader: SPEAR_HALO_INST_VERT,
				fragmentShader: HALO_FRAG,
				uniforms: {
					uTime: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.spearHaloInst = new three.InstancedMesh(spearHaloGeo, this.spearHaloMat, 4);
			this.spearHaloInst.frustumCulled = false;
			this.group.add(this.spearHaloInst);
			const trailGeo = new three.CylinderGeometry(.03, .24, 4.6, 10, 1, true);
			trailGeo.translate(0, -2.3, 0);
			this._trailOps = /* @__PURE__ */ new Float32Array(5);
			trailGeo.setAttribute("aInstOpacity", new three.InstancedBufferAttribute(this._trailOps, 1));
			this.trailMat = new three.ShaderMaterial({
				vertexShader: TRAIL_INST_VERT,
				fragmentShader: TRAIL_FRAG,
				uniforms: {
					uTime: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.trailInst = new three.InstancedMesh(trailGeo, this.trailMat, 5);
			this.trailInst.frustumCulled = false;
			this.group.add(this.trailInst);
			this.spearArcs = [];
			for (let i = 0; i < 5; i++) {
				const arcCount = this.spearConfigs[i].isGreat ? 3 : 2;
				for (let a = 0; a < arcCount; a++) this.spearArcs.push({
					slotIdx: this.spearArcs.length,
					spearIdx: i,
					subIdx: a
				});
			}
			this.spearArcSegs = 9;
			this.spearArcGeo = createRibbonBatch(this.spearArcs.length, this.spearArcSegs);
			this.spearArcMat = new three.ShaderMaterial({
				vertexShader: BOLT_VERT,
				fragmentShader: BOLT_FRAG,
				uniforms: {
					uOpacity: { value: 1 },
					uBoost: { value: 1.32 },
					uCoreBias: { value: .96 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.spearArcMesh = new three.Mesh(this.spearArcGeo, this.spearArcMat);
			this.spearArcMesh.frustumCulled = false;
			this.spearArcMesh.renderOrder = 7;
			this.group.add(this.spearArcMesh);
			const groundGeo = new three.PlaneGeometry(28, 28);
			groundGeo.rotateX(-Math.PI / 2);
			this.groundMat = new three.ShaderMaterial({
				vertexShader: HALO_VERT,
				fragmentShader: GROUND_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uCrackIntensity: { value: 0 },
					uChargeRing: { value: 0 },
					uScorch: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.groundDecal = new three.Mesh(groundGeo, this.groundMat);
			this.groundDecal.position.set(0, .03, 1.6);
			this.group.add(this.groundDecal);
			this.chargeArcCount = 12;
			this.chargeArcSegs = 9;
			this.chargeArcGeo = createRibbonBatch(this.chargeArcCount, this.chargeArcSegs);
			this.chargeArcMat = new three.ShaderMaterial({
				vertexShader: BOLT_VERT,
				fragmentShader: BOLT_FRAG,
				uniforms: {
					uOpacity: { value: 1 },
					uBoost: { value: 1.3 },
					uCoreBias: { value: .92 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.chargeArcMesh = new three.Mesh(this.chargeArcGeo, this.chargeArcMat);
			this.chargeArcMesh.frustumCulled = false;
			this.chargeArcMesh.renderOrder = 7;
			this.group.add(this.chargeArcMesh);
			this.upwardLeaderCount = 28;
			this.upwardLeaderSegs = 8;
			this.upwardLeaderGeo = createRibbonBatch(this.upwardLeaderCount, this.upwardLeaderSegs);
			this.upwardLeaderMat = new three.ShaderMaterial({
				vertexShader: BOLT_VERT,
				fragmentShader: BOLT_FRAG,
				uniforms: {
					uOpacity: { value: 1 },
					uBoost: { value: 1.52 },
					uCoreBias: { value: .96 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.upwardLeaderMesh = new three.Mesh(this.upwardLeaderGeo, this.upwardLeaderMat);
			this.upwardLeaderMesh.frustumCulled = false;
			this.upwardLeaderMesh.renderOrder = 8;
			this.group.add(this.upwardLeaderMesh);
			this._lastLeaderKey = -1;
			const corePts = [
				new three.Vector2(2.45, 0),
				new three.Vector2(1.52, 1.8),
				new three.Vector2(.98, 4.4),
				new three.Vector2(1.18, 9.8),
				new three.Vector2(1.52, 16.8),
				new three.Vector2(2.05, 25.8)
			];
			const pillarCoreGeo = new three.LatheGeometry(corePts, 12);
			pillarCoreGeo.computeVertexNormals();
			this._pillarCoreParams = /* @__PURE__ */ new Float32Array(20);
			pillarCoreGeo.setAttribute("aInstParams", new three.InstancedBufferAttribute(this._pillarCoreParams, 4));
			this.pillarCoreMat = new three.ShaderMaterial({
				vertexShader: PILLAR_INST_VERT,
				fragmentShader: PILLAR_CORE_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uJitter: { value: 1 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.pillarCoreInst = new three.InstancedMesh(pillarCoreGeo, this.pillarCoreMat, 5);
			this.pillarCoreInst.frustumCulled = false;
			this.pillarCoreInst.renderOrder = 4;
			this.group.add(this.pillarCoreInst);
			const darkPts = [
				new three.Vector2(2.85, .2),
				new three.Vector2(1.78, 2.6),
				new three.Vector2(1.24, 5.4),
				new three.Vector2(1.54, 11.2),
				new three.Vector2(1.98, 18.2),
				new three.Vector2(2.58, 25.4)
			];
			const pillarDarkGeo = new three.LatheGeometry(darkPts, 12);
			pillarDarkGeo.computeVertexNormals();
			this._pillarDarkParams = /* @__PURE__ */ new Float32Array(20);
			pillarDarkGeo.setAttribute("aInstParams", new three.InstancedBufferAttribute(this._pillarDarkParams, 4));
			this.pillarDarkMat = new three.ShaderMaterial({
				vertexShader: PILLAR_INST_VERT,
				fragmentShader: PILLAR_DARK_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uJitter: { value: 1.1 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide
			});
			this.pillarDarkInst = new three.InstancedMesh(pillarDarkGeo, this.pillarDarkMat, 5);
			this.pillarDarkInst.frustumCulled = false;
			this.pillarDarkInst.renderOrder = 6;
			this.group.add(this.pillarDarkInst);
			const helicalBladeGeo = createHelicalBladesGeometry(2, 25, 22);
			this._bladeParams = /* @__PURE__ */ new Float32Array(10);
			helicalBladeGeo.setAttribute("aInstParams", new three.InstancedBufferAttribute(this._bladeParams, 2));
			this.helicalBladeMat = new three.ShaderMaterial({
				vertexShader: HELIX_BLADE_INST_VERT,
				fragmentShader: HELIX_BLADE_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uJitter: { value: 1 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.helicalBladeInst = new three.InstancedMesh(helicalBladeGeo, this.helicalBladeMat, 5);
			this.helicalBladeInst.frustumCulled = false;
			this.helicalBladeInst.renderOrder = 7;
			this.group.add(this.helicalBladeInst);
			const blastRingGeo = new three.PlaneGeometry(2, 2);
			this._allHaloParams = /* @__PURE__ */ new Float32Array(28);
			blastRingGeo.setAttribute("aInstParams", new three.InstancedBufferAttribute(this._allHaloParams, 2));
			this.allHaloMat = new three.ShaderMaterial({
				vertexShader: BLAST_HALO_INST_VERT,
				fragmentShader: BLAST_RING_FRAG,
				uniforms: {
					uTime: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.allHaloInst = new three.InstancedMesh(blastRingGeo, this.allHaloMat, 14);
			this.allHaloInst.frustumCulled = false;
			this.allHaloInst.renderOrder = 7;
			this.group.add(this.allHaloInst);
			this.spikeCount = 14;
			const spikeGeo = createSpearGeometry(1, .095, 6);
			spikeGeo.translate(0, .46, 0);
			this.spikeMat = new three.ShaderMaterial({
				vertexShader: SPIKE_VERT,
				fragmentShader: SPIKE_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.spikeInst = new three.InstancedMesh(spikeGeo, this.spikeMat, this.spikeCount);
			this.spikeInst.frustumCulled = false;
			this.spikeInst.renderOrder = 5;
			this.group.add(this.spikeInst);
			this.cloudCount = 38;
			const cloudGeo = new three.SphereGeometry(1.16, 7, 5);
			this.cloudMat = new three.ShaderMaterial({
				vertexShader: CLOUD_VERT,
				fragmentShader: CLOUD_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					uDissolve: { value: 0 },
					uInnerFlash: { value: .65 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.NormalBlending,
				side: three.FrontSide
			});
			this.cloudInst = new three.InstancedMesh(cloudGeo, this.cloudMat, this.cloudCount);
			this.cloudInst.frustumCulled = false;
			this.cloudInst.renderOrder = 2;
			this.group.add(this.cloudInst);
			const plumePts = [
				new three.Vector2(1.6, 0),
				new three.Vector2(4.4, 1.2),
				new three.Vector2(6.2, 2.8),
				new three.Vector2(5.4, 4.4),
				new three.Vector2(3.4, 5.8),
				new three.Vector2(2.1, 7.2)
			];
			const plumeGeo = new three.LatheGeometry(plumePts, 12);
			plumeGeo.computeVertexNormals();
			this.plumeMat = new three.ShaderMaterial({
				vertexShader: DOME_VERT,
				fragmentShader: PLUME_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					uDissolve: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.plumeMesh = new three.Mesh(plumeGeo, this.plumeMat);
			this.plumeMesh.position.set(0, .02, 1.6);
			this.plumeMesh.renderOrder = 4;
			this.group.add(this.plumeMesh);
			this.detonationBoltCount = 38;
			this.detBoltSegs = 9;
			this.detonationBoltGeo = createRibbonBatch(this.detonationBoltCount, this.detBoltSegs);
			this.detonationBoltMat = new three.ShaderMaterial({
				vertexShader: BOLT_VERT,
				fragmentShader: BOLT_FRAG,
				uniforms: {
					uOpacity: { value: 1 },
					uBoost: { value: 1.9 },
					uCoreBias: { value: 1.18 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.detonationBoltMesh = new three.Mesh(this.detonationBoltGeo, this.detonationBoltMat);
			this.detonationBoltMesh.frustumCulled = false;
			this.detonationBoltMesh.renderOrder = 8;
			this.group.add(this.detonationBoltMesh);
			this.branchArcCount = 26;
			this.branchSegs = 7;
			this.branchArcGeo = createRibbonBatch(this.branchArcCount, this.branchSegs);
			this.branchArcMat = new three.ShaderMaterial({
				vertexShader: BOLT_VERT,
				fragmentShader: BOLT_FRAG,
				uniforms: {
					uOpacity: { value: 1 },
					uBoost: { value: 1.52 },
					uCoreBias: { value: .98 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.branchArcMesh = new three.Mesh(this.branchArcGeo, this.branchArcMat);
			this.branchArcMesh.frustumCulled = false;
			this.branchArcMesh.renderOrder = 8;
			this.group.add(this.branchArcMesh);
			const domeGeo = new three.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI * .55);
			this.domeMat = new three.ShaderMaterial({
				vertexShader: DOME_VERT,
				fragmentShader: DOME_FRAG,
				uniforms: {
					uTime: { value: 0 },
					uOpacity: { value: 0 },
					uErode: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.domeMesh = new three.Mesh(domeGeo, this.domeMat);
			this.domeMesh.position.set(0, .02, 1.6);
			this.domeMesh.renderOrder = 5;
			this.group.add(this.domeMesh);
			const waveGeo = new three.PlaneGeometry(2, 2);
			waveGeo.rotateX(-Math.PI / 2);
			this._waveOps = /* @__PURE__ */ new Float32Array(4);
			waveGeo.setAttribute("aInstOpacity", new three.InstancedBufferAttribute(this._waveOps, 1));
			this.waveRingMat = new three.ShaderMaterial({
				vertexShader: WAVE_INST_VERT,
				fragmentShader: WAVE_RING_FRAG,
				uniforms: {
					uTime: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.waveRingInst = new three.InstancedMesh(waveGeo, this.waveRingMat, 4);
			this.waveRingInst.frustumCulled = false;
			this.waveRingInst.renderOrder = 6;
			this.group.add(this.waveRingInst);
			this.sparkCount = 150;
			const sparkGeo = new three.PlaneGeometry(.08, .86);
			this.sparkMat = new three.MeshBasicMaterial({
				color: this.colors.mid,
				transparent: true,
				opacity: .92,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.sparkInst = new three.InstancedMesh(sparkGeo, this.sparkMat, this.sparkCount);
			this.sparkInst.frustumCulled = false;
			this.sparkInst.renderOrder = 9;
			this.group.add(this.sparkInst);
			this.slabCount = 12;
			const slabGeo = createAngularRockGeometry(.74, .38, 4, 3);
			this.slabMat = new three.ShaderMaterial({
				vertexShader: SLAB_VERT,
				fragmentShader: SLAB_FRAG,
				uniforms: {
					uGlow: { value: .85 },
					...this._sharedUniforms
				}
			});
			this.slabInst = new three.InstancedMesh(slabGeo, this.slabMat, this.slabCount);
			this.slabInst.frustumCulled = false;
			this.slabInst.renderOrder = 3;
			this.group.add(this.slabInst);
			this.debrisCount = 22;
			const debrisGeo = createAngularRockGeometry(.28, .68, 4, 3);
			this.debrisEmissiveMat = new three.MeshStandardMaterial({
				color: 723468,
				roughness: .94,
				metalness: .08,
				flatShading: true,
				emissive: this.colors.outer,
				emissiveIntensity: .14
			});
			this.debrisInst = new three.InstancedMesh(debrisGeo, this.debrisEmissiveMat, this.debrisCount);
			this.debrisInst.frustumCulled = false;
			this.group.add(this.debrisInst);
			this.wispCount = 20;
			const wispGeo = new three.PlaneGeometry(2.2, 2.2);
			this.wispMat = new three.ShaderMaterial({
				vertexShader: WISP_INST_VERT,
				fragmentShader: `
          varying vec2 vUv;
          uniform float uOpacity;
          uniform vec3 uOuterColor;
          uniform vec3 uMidColor;
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r2 = dot(p, p);
            if (r2 > 1.0) discard;
            float g = exp(-r2 * 4.8) * smoothstep(1.0, 0.25, sqrt(r2));
            gl_FragColor = vec4(mix(uOuterColor * 0.45, uMidColor * 0.55, g), g * uOpacity * 0.28);
          }
        `,
				uniforms: {
					uOpacity: { value: 0 },
					...this._sharedUniforms
				},
				transparent: true,
				depthWrite: false,
				blending: three.AdditiveBlending,
				side: three.DoubleSide
			});
			this.wispInst = new three.InstancedMesh(wispGeo, this.wispMat, this.wispCount);
			this.wispInst.frustumCulled = false;
			this.group.add(this.wispInst);
			this.pointLight = new three.PointLight(this.colors.mid, 2.4, 34, 1.4);
			this.pointLight.position.set(0, 3.6, 1.6);
			this.group.add(this.pointLight);
		}
		getPhaseName(t) {
			if (t < .85) return "① 大雷槍鑄形";
			if (t < 1.5) return "② 五鳴列陣";
			if (t < 2.8) return "③ 逐一疾射貫地";
			if (t < 4.42) return "④ 蓄電聚力 (2.0s)";
			if (t < 4.8) return "④ 引雷升騰蓄爆";
			if (t < 5.2) return "⑤ 破界核爆初衝";
			if (t < 6.15) return "⑤ 五重雷柱貫天";
			if (t < 6.8) return "⑤ 五鳴逐環過載";
			return "⑥ 雷韻緩慢消散";
		}
		getCameraShake(t) {
			let amp = 0;
			if (t >= 4.8 && t < 5.55) amp += (1 - (t - 4.8) / .75) * .36;
			if (t >= 6.15 && t < 6.65) amp += (1 - (t - 6.15) / .5) * .22;
			return amp <= .001 ? 0 : amp;
		}
		update(t, camera) {
			const animT = clamp(t, 0, this.duration);
			const T = this._mapTimeline(animT);
			const timeStep = Math.floor(animT * 24);
			const jit = this.jitterScale;
			const inten = this.energyIntensity;
			const pH = this.pillarHeight;
			const pRad = this.pillarRadius;
			const spread = this.formationSpread;
			const spScale = this.spearScale;
			const paramSig = `${jit.toFixed(2)}_${inten.toFixed(2)}_${pH.toFixed(2)}_${pRad.toFixed(2)}_${spread.toFixed(2)}_${spScale.toFixed(2)}_${this.density.toFixed(2)}_${this.burstDuration.toFixed(2)}`;
			const paramsChanged = paramSig !== this._lastParamSig;
			if (paramsChanged) this._lastParamSig = paramSig;
			const chargeProgress = smoothstep(2.8, 4.8, T);
			const implodeT = smoothstep(4.26, 4.74, T) * (1 - smoothstep(4.78, 4.85, T));
			const explodeRise = smoothstep(4.78, 4.9, T);
			const explodeSustain = explodeRise * (1 - smoothstep(6.75, LANCE_TIMING.sustainEnd, T));
			const aftershock = smoothstep(6.12, 6.2, T) * (1 - smoothstep(6.2, 6.65, T));
			const dissolvePhase = smoothstep(6.8, 8.75, T);
			let anySpear = false, anyHalo = false, anyTrail = false;
			for (let i = 0; i < 5; i++) {
				const cfg = this.spearConfigs[i];
				const dir = this._spearDirs[i];
				const plantedPos = this._spearPlantedPos[i];
				const sQuat = this._spearQuats[i];
				const formT = smoothstep(cfg.formStart, cfg.formEnd, T);
				const flyT = clamp((T - cfg.launchStart) / (cfg.impactTime - cfg.launchStart), 0, 1);
				const planted = T >= cfg.impactTime;
				const spearFadeStart = cfg.isGreat ? 6.45 : 4.88;
				const spearFadeEnd = cfg.isGreat ? 7.45 : 5.45;
				const spearOp = T < cfg.formStart ? 0 : formT * (1 - smoothstep(spearFadeStart, spearFadeEnd, T));
				if (spearOp <= .01) {
					this._spearCenters[i].copy(T < cfg.launchStart ? cfg.spawnPos : plantedPos);
					this._spearOuterParams[i * 4] = 0;
					this._spearCoreOps[i] = 0;
					this._spearFlareOps[i] = 0;
					_mat4.makeScale(0, 0, 0);
					this.spearOuterInst.setMatrixAt(i, _mat4);
					this.spearCoreInst.setMatrixAt(i, _mat4);
					this.spearFlareInst.setMatrixAt(i, _mat4);
				} else {
					anySpear = true;
					if (T < cfg.launchStart) {
						const preLaunch = smoothstep(cfg.launchStart - .22, cfg.launchStart, T);
						_pos.copy(cfg.spawnPos).addScaledVector(dir, -preLaunch * .55);
						_pos.y += Math.sin(T * 4.2 + i * 1.4) * .06;
					} else if (!planted) _pos.lerpVectors(cfg.spawnPos, plantedPos, easeInCubic(flyT));
					else {
						_pos.copy(plantedPos);
						if (T >= 2.8 && T < 4.85) {
							const vib = (chargeProgress * .05 + implodeT * .08) * jit;
							_pos.x += Math.sin(T * 68 + i * 3.1) * vib;
							_pos.z += Math.cos(T * 64 + i * 2.7) * vib;
						}
					}
					this._spearCenters[i].copy(_pos);
					const lenScl = cfg.length * spScale * lerp(.18, 1, easeOutCubic(formT)) * (flyT > 0 && !planted ? 1 + Math.sin(flyT * Math.PI) * .25 : 1);
					const radScl = cfg.radius * spScale * lerp(.28, 1, easeOutExpo(formT)) * (1 + chargeProgress * (T < 6.8 ? .18 : 0));
					_scl.set(radScl, lenScl, radScl);
					_mat4.compose(_pos, sQuat, _scl);
					this.spearOuterInst.setMatrixAt(i, _mat4);
					this.spearCoreInst.setMatrixAt(i, _mat4);
					this._spearOuterParams[i * 4 + 0] = spearOp;
					this._spearOuterParams[i * 4 + 1] = smoothstep(spearFadeStart - .08, spearFadeEnd, T);
					this._spearOuterParams[i * 4 + 2] = planted && T < 6.85 ? chargeProgress * .85 + explodeSustain * .55 : 0;
					this._spearCoreOps[i] = spearOp;
					const flareSize = (cfg.isGreat ? 3.25 : .86) * spScale * lerp(.28, 1, easeOutExpo(formT));
					_vPt.copy(_pos).addScaledVector(dir, lenScl * .05);
					_scl.set(flareSize, flareSize, flareSize);
					_mat4.compose(_vPt, sQuat, _scl);
					this.spearFlareInst.setMatrixAt(i, _mat4);
					this._spearFlareOps[i] = spearOp * (cfg.isGreat ? .95 + chargeProgress * .4 : .55 + chargeProgress * .45);
				}
				if (!cfg.isGreat) {
					const hIdx = i - 1;
					const haloAppear = smoothstep(cfg.formStart + .06, cfg.formEnd, T);
					const haloPost = smoothstep(cfg.launchStart, cfg.launchStart + .48, T);
					const haloOp = T < cfg.formStart ? 0 : haloAppear * (1 - haloPost);
					this._spearHaloParams[hIdx * 2 + 0] = haloOp;
					this._spearHaloParams[hIdx * 2 + 1] = (i % 2 === 0 ? 1 : -1) * 4.8;
					if (haloOp > .01) {
						anyHalo = true;
						_vPt.copy(cfg.spawnPos).addScaledVector(dir, -cfg.length * .22);
						_lookMat.lookAt(_vPt, cfg.targetPos, _vUp);
						_quat.setFromRotationMatrix(_lookMat);
						const hScl = cfg.haloScale * spScale * lerp(.35, 1, easeOutCubic(haloAppear)) * (1 + haloPost * .55);
						_scl.set(hScl, hScl, hScl);
						_mat4.compose(_vPt, _quat, _scl);
						this.spearHaloInst.setMatrixAt(hIdx, _mat4);
					} else {
						_mat4.makeScale(0, 0, 0);
						this.spearHaloInst.setMatrixAt(hIdx, _mat4);
					}
				}
				const trailOp = flyT > .01 && T < cfg.impactTime + .26 ? Math.sin(clamp(flyT, 0, 1) * Math.PI) * (1 - smoothstep(cfg.impactTime, cfg.impactTime + .26, T)) * .85 : 0;
				this._trailOps[i] = trailOp;
				if (trailOp > .01) {
					anyTrail = true;
					const tw = (cfg.isGreat ? 1.45 : .8) * 1.12 * spScale;
					_scl.set(tw, 1.65 + flyT * 1.55, tw);
					_mat4.compose(this._spearCenters[i], sQuat, _scl);
					this.trailInst.setMatrixAt(i, _mat4);
				} else {
					_mat4.makeScale(0, 0, 0);
					this.trailInst.setMatrixAt(i, _mat4);
				}
			}
			this.spearOuterInst.visible = anySpear;
			this.spearCoreInst.visible = anySpear;
			this.spearFlareInst.visible = anySpear;
			if (anySpear) {
				this.spearOuterMat.uniforms.uTime.value = T;
				this.spearOuterMat.uniforms.uJitter.value = jit;
				this.spearOuterInst.instanceMatrix.needsUpdate = true;
				this.spearOuterInst.geometry.attributes.aInstParams.needsUpdate = true;
				this.spearCoreInst.instanceMatrix.needsUpdate = true;
				this.spearCoreInst.geometry.attributes.aInstOpacity.needsUpdate = true;
				this.spearFlareInst.instanceMatrix.needsUpdate = true;
				this.spearFlareInst.geometry.attributes.aInstOpacity.needsUpdate = true;
			}
			this.spearHaloInst.visible = anyHalo;
			if (anyHalo) {
				this.spearHaloMat.uniforms.uTime.value = T;
				this.spearHaloInst.instanceMatrix.needsUpdate = true;
				this.spearHaloInst.geometry.attributes.aInstParams.needsUpdate = true;
			}
			this.trailInst.visible = anyTrail;
			if (anyTrail) {
				this.trailMat.uniforms.uTime.value = T;
				this.trailInst.instanceMatrix.needsUpdate = true;
				this.trailInst.geometry.attributes.aInstOpacity.needsUpdate = true;
			}
			const spearArcWindow = T >= .08 && T < 7.35;
			this.spearArcMesh.visible = spearArcWindow;
			const spearArcKey = T >= 1.48 && T <= 2.78 ? Math.floor(T * 60) : timeStep;
			if (spearArcWindow && (spearArcKey !== this._lastSpearArcKey || paramsChanged)) {
				this._lastSpearArcKey = spearArcKey;
				let anySpearArc = false;
				for (let k = 0; k < this.spearArcs.length; k++) {
					const arc = this.spearArcs[k];
					const cfg = this.spearConfigs[arc.spearIdx];
					const endT = cfg.isGreat ? 7.35 : 5.4;
					if (T < cfg.formStart + .08 || T >= endT) {
						zeroRibbonInBatch(this.spearArcGeo, arc.slotIdx, this.spearArcSegs);
						continue;
					}
					anySpearArc = true;
					const formT = smoothstep(cfg.formStart + .08, cfg.formEnd, T);
					const fadeOut = 1 - smoothstep(endT - .65, endT, T);
					const dir = this._spearDirs[arc.spearIdx];
					const center = this._spearCenters[arc.spearIdx];
					const halfL = cfg.length * spScale * (cfg.isGreat ? .56 : .52);
					_vStart.copy(center).addScaledVector(dir, -halfL);
					_vEnd.copy(center).addScaledVector(dir, halfL);
					const w = (cfg.isGreat ? .115 : .068) * (1 + chargeProgress * .3);
					const jag = (cfg.isGreat ? .42 : .24) * jit * (1 + chargeProgress * .32);
					const arch = (arc.subIdx - .5) * (cfg.isGreat ? .24 : .14);
					const al = formT * fadeOut * (.72 + .28 * hash11(timeStep + k * 7.7));
					updateRibbonInBatch(this.spearArcGeo, arc.slotIdx, this.spearArcSegs, _vStart, _vEnd, w, jag, k * 19.3 + 1.1, timeStep + arc.subIdx * 3, arch, false, al);
				}
				this.spearArcMesh.visible = anySpearArc;
				if (anySpearArc) {
					this.spearArcGeo.attributes.position.needsUpdate = true;
					this.spearArcGeo.attributes.aAlpha.needsUpdate = true;
				}
			}
			let impactCount = 0;
			for (let i = 0; i < 5; i++) impactCount += smoothstep(this.spearConfigs[i].impactTime, this.spearConfigs[i].impactTime + .12, T);
			const crackVal = (impactCount * .2 * .5 + chargeProgress * .45 + explodeSustain * .95 + aftershock * .45) * (1 - smoothstep(7.15, 8.7, T)) * inten;
			const chargeRingVal = smoothstep(2.7, 3.2, T) * (1 - smoothstep(4.72, 4.95, T)) * (.5 + chargeProgress * .72);
			const scorchVal = smoothstep(4.8, 5.1, T) * (1 - smoothstep(7.35, 8.75, T));
			this.groundDecal.visible = crackVal > .01 || chargeRingVal > .01 || scorchVal > .01;
			if (this.groundDecal.visible) {
				this.groundMat.uniforms.uTime.value = T;
				this.groundMat.uniforms.uCrackIntensity.value = crackVal;
				this.groundMat.uniforms.uChargeRing.value = chargeRingVal;
				this.groundMat.uniforms.uScorch.value = scorchVal;
			}
			const chargeActive = T >= 2.75 && T < 4.9;
			this.chargeArcMesh.visible = chargeActive;
			if (chargeActive && (timeStep !== this._lastChargeKey || paramsChanged)) {
				this._lastChargeKey = timeStep;
				const cCenter = this._spearCenters[0];
				for (let i = 0; i < this.chargeArcCount; i++) if (i < 4) {
					const outer = this._spearCenters[i + 1];
					_vStart.set(outer.x, outer.y + .9, outer.z);
					_vEnd.set(cCenter.x, cCenter.y + 1.5 + i % 2 * .5, cCenter.z);
					const al = smoothstep(2.75, 3.15, T) * (1 - smoothstep(4.78, 4.9, T)) * (.65 + .35 * hash11(timeStep * 2 + i));
					updateRibbonInBatch(this.chargeArcGeo, i, this.chargeArcSegs, _vStart, _vEnd, (.068 + chargeProgress * .075) * inten, (.38 + chargeProgress * .35) * jit, 100 + i * 11, timeStep, .22, false, al);
				} else {
					const idx = i - 4;
					const baseAng = idx / 8 * Math.PI * 2 + T * (1.1 + implodeT * 3.2);
					const pull = 1 - (T * (1.5 + implodeT * 1.8) + idx * .27) % 1;
					const rad = lerp(.6, 8.2 * (1 - implodeT * .45), pull);
					_vStart.set(Math.cos(baseAng) * rad, .25 + pull * 3.2, 1.6 + Math.sin(baseAng) * rad);
					_vEnd.set(0, 1.9, 1.6);
					const op = smoothstep(2.85, 3.35, T) * (1 - smoothstep(4.78, 4.95, T)) * Math.sin(pull * Math.PI);
					updateRibbonInBatch(this.chargeArcGeo, i, this.chargeArcSegs, _vStart, _vEnd, .06 * (.65 + chargeProgress * .65), .32 * jit, 200 + i * 17, timeStep, .3, true, op * .85);
				}
				this.chargeArcGeo.attributes.position.needsUpdate = true;
				this.chargeArcGeo.attributes.aAlpha.needsUpdate = true;
			}
			const leaderActive = T >= 3.4 && T < 4.9;
			this.upwardLeaderMesh.visible = leaderActive;
			if (leaderActive) {
				const leaderStep = Math.floor(T * 26);
				if (leaderStep !== this._lastLeaderKey || paramsChanged) {
					this._lastLeaderKey = leaderStep;
					const riseProg = smoothstep(3.45, 4.78, T);
					const crescendo = easeInQuad(smoothstep(4.2, 4.79, T));
					const fadeOut = 1 - smoothstep(4.79, 4.9, T);
					for (let i = 0; i < this.upwardLeaderCount; i++) {
						const pillarIdx = i < 12 ? 0 : 1 + Math.floor((i - 12) / 4);
						const baseCfg = this.spearConfigs[pillarIdx];
						const isCenter = pillarIdx === 0;
						const r1 = hash11(i * 11.7 + 1.3);
						const r2 = hash11(i * 23.1 + 4.9);
						const r3 = hash11(i * 37.3 + 2.1);
						const awaken = smoothstep(r1 * .44, r1 * .44 + .2, riseProg);
						if (awaken <= .01) {
							_vStart.set(0, -100, 0);
							_vEnd.set(0, -100, 0);
							updateRibbonInBatch(this.upwardLeaderGeo, i, this.upwardLeaderSegs, _vStart, _vEnd, 0, 0, 1, leaderStep, 0, false, 0);
							continue;
						}
						const cycle = (T * ((.72 + r2 * .68) * (1 + crescendo * .85)) + r3) % 1;
						const maxReach = (isCenter ? 3.8 + riseProg * 11.5 + crescendo * 4.5 : 2.8 + riseProg * 8.5 + crescendo * 3.5) * (.78 + r2 * .44);
						const spanLen = lerp(1.5, 4.8 + crescendo * 3.2, riseProg) * (.72 + r1 * .48);
						const yTip = .35 + easeOutCubic(cycle) * maxReach;
						const yBase = Math.max(.06, yTip - spanLen);
						const baseAng = r1 * Math.PI * 2 + T * (.55 + r2 * .75) * (i % 2 === 0 ? 1 : -1);
						const radBase = (isCenter ? .28 + r2 * 1.95 : .22 + r2 * 1.25) * (1 - crescendo * .28);
						const radTip = radBase * (.78 + .32 * Math.sin(cycle * Math.PI + r3 * 6.28));
						const tipAng = baseAng + (.28 + r3 * .45) * (i % 2 === 0 ? 1 : -1);
						_vStart.set(baseCfg.targetPos.x + Math.cos(baseAng) * radBase, yBase, baseCfg.targetPos.z + Math.sin(baseAng) * radBase);
						_vEnd.set(baseCfg.targetPos.x + Math.cos(tipAng) * radTip, yTip, baseCfg.targetPos.z + Math.sin(tipAng) * radTip);
						const cycleEnv = Math.sin(cycle * Math.PI);
						const flicker = .55 + .45 * hash11(leaderStep * 3.1 + i * 7.7);
						const alpha = awaken * Math.pow(cycleEnv, .65) * fadeOut * flicker * (.78 + crescendo * .42);
						const w = (.03 + r3 * .026 + crescendo * .024) * (isCenter ? 1.12 : .92) * inten;
						const jAmp = (.28 + riseProg * .36) * jit;
						updateRibbonInBatch(this.upwardLeaderGeo, i, this.upwardLeaderSegs, _vStart, _vEnd, w, jAmp, 420 + i * 19, leaderStep, .32, true, alpha);
					}
					this.upwardLeaderGeo.attributes.position.needsUpdate = true;
					this.upwardLeaderGeo.attributes.aAlpha.needsUpdate = true;
				}
			}
			const pillarOp = smoothstep(LANCE_TIMING.eruption, 4.87, T) * (1 - smoothstep(7.15, 8.38, T));
			const darkOp = smoothstep(4.86, 4.98, T) * (1 - smoothstep(6.95, 7.85, T));
			const bladeOp = smoothstep(4.86, 4.98, T) * (1 - smoothstep(6.8, 7.45, T));
			const prePinch = T >= 6.03 && T < 6.16 ? 1 - .24 * Math.sin(clamp((T - 6.03) / .13, 0, 1) * Math.PI) : 1;
			const cascadeY = T >= 6.14 && T < 6.72 ? (T - 6.14) / .46 : -1;
			const subCascadeY = T >= 6.12 && T < 6.62 ? (T - 6.12) / .42 : -1;
			this.pillarCoreInst.visible = pillarOp > .01;
			this.pillarDarkInst.visible = darkOp > .01;
			this.helicalBladeInst.visible = bladeOp > .01;
			if (this.pillarCoreInst.visible) {
				const needleShoot = easeOutExpo(clamp((T - 4.8) / .1, 0, 1));
				const barrelExpand = easeOutExpo(clamp((T - 4.86) / .18, 0, 1));
				const filamentShrink = 1 - smoothstep(7.05, 8.38, T) * .88;
				const pulse = 1 + .07 * Math.sin(T * 30) * Math.cos(T * 19) + aftershock * .22;
				const cRad = lerp(.24, 1.16, barrelExpand) * prePinch * filamentShrink * pulse * inten * pRad;
				const cH = lerp(.12, 1.06, needleShoot) * inten * pH;
				_pos.set(0, .02, 1.6);
				_euler.set(0, T * 2.5, 0);
				_quat.setFromEuler(_euler);
				_scl.set(cRad, cH, cRad);
				_mat4.compose(_pos, _quat, _scl);
				this.pillarCoreInst.setMatrixAt(0, _mat4);
				this._pillarCoreParams[0] = pillarOp;
				this._pillarCoreParams[1] = smoothstep(7, 8.38, T);
				this._pillarCoreParams[2] = cascadeY;
				this._pillarCoreParams[3] = 0;
				_euler.set(0, -T * 1.95, 0);
				_quat.setFromEuler(_euler);
				_scl.set(cRad * 1.05, cH, cRad * 1.05);
				_mat4.compose(_pos, _quat, _scl);
				this.pillarDarkInst.setMatrixAt(0, _mat4);
				this._pillarDarkParams[0] = darkOp * .88;
				this._pillarDarkParams[1] = smoothstep(6.9, 7.85, T);
				this._pillarDarkParams[2] = cascadeY;
				this._pillarDarkParams[3] = 0;
				if (this.helicalBladeInst.visible) {
					const bRad = lerp(.45, 1.08, easeOutExpo(clamp((T - 4.86) / .24, 0, 1))) * prePinch * (1 + aftershock * .16) * inten * pRad;
					_euler.set(0, T * 2.85, 0);
					_quat.setFromEuler(_euler);
					_scl.set(bRad, cH, bRad);
					_mat4.compose(_pos, _quat, _scl);
					this.helicalBladeInst.setMatrixAt(0, _mat4);
					this._bladeParams[0] = bladeOp;
					this._bladeParams[1] = smoothstep(6.75, 7.45, T);
				}
				const subGlobalOp = smoothstep(4.8, 4.88, T) * (1 - smoothstep(6.95, 7.95, T));
				const subBladeOp = smoothstep(4.86, 5, T) * (1 - smoothstep(6.75, 7.35, T));
				for (let s = 0; s < 4; s++) {
					const instIdx = s + 1;
					const spCfg = this.spearConfigs[instIdx];
					const pStart = 4.8 + s * .045;
					const pShrink = 1 - smoothstep(6.9 + s * .06, 7.75 + s * .06, T) * .9;
					if (T < pStart || pShrink <= .02 || subGlobalOp <= .01) {
						_mat4.makeScale(0, 0, 0);
						this.pillarCoreInst.setMatrixAt(instIdx, _mat4);
						this.pillarDarkInst.setMatrixAt(instIdx, _mat4);
						this._pillarCoreParams[instIdx * 4] = 0;
						this._pillarDarkParams[instIdx * 4] = 0;
						if (this.helicalBladeInst.visible) {
							this.helicalBladeInst.setMatrixAt(instIdx, _mat4);
							this._bladeParams[instIdx * 2] = 0;
						}
						continue;
					}
					const pShoot = easeOutExpo(clamp((T - pStart) / .12, 0, 1));
					const pExpand = easeOutExpo(clamp((T - pStart - .05) / .18, 0, 1));
					const pPulse = 1 + .08 * Math.sin(T * 33 + s * 1.7) + aftershock * .24;
					const sRad = lerp(.14, s < 2 ? .62 : .56, pExpand) * prePinch * pShrink * pPulse * inten * pRad;
					const sH = lerp(.08, s < 2 ? .82 : .72, pShoot) * inten * pH;
					_pos.set(spCfg.targetPos.x, .02, spCfg.targetPos.z);
					_euler.set(0, T * (s % 2 === 0 ? 2.6 : -2.4) + s * 1.2, 0);
					_quat.setFromEuler(_euler);
					_scl.set(sRad, sH, sRad);
					_mat4.compose(_pos, _quat, _scl);
					this.pillarCoreInst.setMatrixAt(instIdx, _mat4);
					this._pillarCoreParams[instIdx * 4 + 0] = subGlobalOp * .96;
					this._pillarCoreParams[instIdx * 4 + 1] = smoothstep(6.85, 7.95, T);
					this._pillarCoreParams[instIdx * 4 + 2] = subCascadeY;
					this._pillarCoreParams[instIdx * 4 + 3] = instIdx * 1.37;
					_euler.set(0, -T * (s % 2 === 0 ? 2.1 : -1.9) + s * .8, 0);
					_quat.setFromEuler(_euler);
					_scl.set(sRad * 1.04, sH, sRad * 1.04);
					_mat4.compose(_pos, _quat, _scl);
					this.pillarDarkInst.setMatrixAt(instIdx, _mat4);
					this._pillarDarkParams[instIdx * 4 + 0] = subGlobalOp * .85;
					this._pillarDarkParams[instIdx * 4 + 1] = smoothstep(6.8, 7.65, T);
					this._pillarDarkParams[instIdx * 4 + 2] = subCascadeY;
					this._pillarDarkParams[instIdx * 4 + 3] = instIdx * 1.37;
					if (this.helicalBladeInst.visible) {
						_euler.set(0, T * (s % 2 === 0 ? 3.2 : -3) + s * 1.5, 0);
						_quat.setFromEuler(_euler);
						_scl.set(sRad * .92, sH, sRad * .92);
						_mat4.compose(_pos, _quat, _scl);
						this.helicalBladeInst.setMatrixAt(instIdx, _mat4);
						this._bladeParams[instIdx * 2 + 0] = subBladeOp * .88;
						this._bladeParams[instIdx * 2 + 1] = smoothstep(6.7, 7.35, T);
					}
				}
				this.pillarCoreMat.uniforms.uTime.value = animT;
				this.pillarCoreMat.uniforms.uJitter.value = jit * (.95 + aftershock * .45);
				this.pillarCoreInst.instanceMatrix.needsUpdate = true;
				this.pillarCoreInst.geometry.attributes.aInstParams.needsUpdate = true;
				if (this.pillarDarkInst.visible) {
					this.pillarDarkMat.uniforms.uTime.value = animT;
					this.pillarDarkMat.uniforms.uJitter.value = jit * 1.1;
					this.pillarDarkInst.instanceMatrix.needsUpdate = true;
					this.pillarDarkInst.geometry.attributes.aInstParams.needsUpdate = true;
				}
				if (this.helicalBladeInst.visible) {
					this.helicalBladeMat.uniforms.uTime.value = animT;
					this.helicalBladeMat.uniforms.uJitter.value = jit * (1 + aftershock * .35);
					this.helicalBladeInst.instanceMatrix.needsUpdate = true;
					this.helicalBladeInst.geometry.attributes.aInstParams.needsUpdate = true;
				}
			}
			let anyBlastHalo = false;
			if (T >= 4.8 && T < 7.95) {
				for (let i = 0; i < 5; i++) {
					const sp = this._ringSpecs[i];
					const startT = 4.84 + i * .06;
					const endT = 7.18 + i * .17;
					const op = smoothstep(startT, startT + .18, T) * (1 - smoothstep(endT - .36, endT, T)) * .78;
					const casPulse = Math.exp(-Math.pow((T - (6.15 + i * .07)) / .14, 2));
					this._allHaloParams[i * 2 + 0] = op;
					this._allHaloParams[i * 2 + 1] = casPulse;
					if (op > .01) {
						anyBlastHalo = true;
						const rad = lerp(1.8, sp.maxR, easeOutExpo(clamp((T - startT) / .45, 0, 1))) * (1 + casPulse * .24) * prePinch * inten * pRad;
						_pos.set(0, (sp.y + smoothstep(startT, endT, T) * 1.4) * pH, 1.6);
						_euler.set(sp.tiltX, sp.tiltY, T * (i % 2 === 0 ? 2.3 : -2) + i * .7);
						_quat.setFromEuler(_euler);
						_scl.set(rad, rad, rad);
						_mat4.compose(_pos, _quat, _scl);
						this.allHaloInst.setMatrixAt(i, _mat4);
					} else {
						_mat4.makeScale(0, 0, 0);
						this.allHaloInst.setMatrixAt(i, _mat4);
					}
				}
				const machLife = clamp((T - 4.8) / 1.15, 0, 1);
				const machOp = T >= 4.8 && machLife < 1 ? Math.sin(Math.pow(machLife, .4) * Math.PI) * .68 : 0;
				this._allHaloParams[10] = machOp;
				this._allHaloParams[11] = 0;
				if (machOp > .01) {
					anyBlastHalo = true;
					const mRad = lerp(1.5, 13.2, easeOutExpo(machLife)) * inten;
					_pos.set(0, 1.35, 1.6);
					_euler.set(-Math.PI * .5, 0, 0);
					_quat.setFromEuler(_euler);
					_scl.set(mRad, mRad, mRad);
					_mat4.compose(_pos, _quat, _scl);
					this.allHaloInst.setMatrixAt(5, _mat4);
				} else {
					_mat4.makeScale(0, 0, 0);
					this.allHaloInst.setMatrixAt(5, _mat4);
				}
				const subHaloOp = smoothstep(4.88, 5.05, T) * (1 - smoothstep(6.85, 7.6, T)) * .78;
				for (let s = 0; s < 4; s++) {
					const spCfg = this.spearConfigs[s + 1];
					const pStart = 4.8 + s * .045;
					const hScale = lerp(.1, s < 2 ? 1.02 : .9, easeOutExpo(clamp((T - pStart) / .12, 0, 1))) * inten;
					for (let hIdx = 0; hIdx < 2; hIdx++) {
						const slot = 6 + s * 2 + hIdx;
						this._allHaloParams[slot * 2 + 0] = subHaloOp;
						this._allHaloParams[slot * 2 + 1] = aftershock;
						if (subHaloOp > .01 && T >= pStart) {
							anyBlastHalo = true;
							const ringY = ((hIdx === 0 ? 5.2 : 12.6) * hScale + smoothstep(pStart, 7.5, T) * 1.1) * pH;
							const ringR = (hIdx === 0 ? 3.8 : 4.9) * easeOutExpo(clamp((T - pStart) / .35, 0, 1)) * (1 + aftershock * .22) * prePinch * inten * pRad;
							_pos.set(spCfg.targetPos.x, ringY, spCfg.targetPos.z);
							_euler.set(Math.PI * .5 + (hIdx === 0 ? .14 : -.16), s % 2 === 0 ? .08 : -.08, T * (hIdx === 0 ? 2.4 : -2.1) + s);
							_quat.setFromEuler(_euler);
							_scl.set(ringR, ringR, ringR);
							_mat4.compose(_pos, _quat, _scl);
							this.allHaloInst.setMatrixAt(slot, _mat4);
						} else {
							_mat4.makeScale(0, 0, 0);
							this.allHaloInst.setMatrixAt(slot, _mat4);
						}
					}
				}
			}
			this.allHaloInst.visible = anyBlastHalo;
			if (anyBlastHalo) {
				this.allHaloMat.uniforms.uTime.value = T;
				this.allHaloInst.instanceMatrix.needsUpdate = true;
				this.allHaloInst.geometry.attributes.aInstParams.needsUpdate = true;
			}
			const spikeLife = clamp((T - 4.8) / 1.45, 0, 1);
			const spikeOp = T >= 4.8 && spikeLife < 1 ? Math.sin(Math.pow(spikeLife, .35) * Math.PI) * (1 + aftershock * .35) : 0;
			this.spikeInst.visible = spikeOp > .01;
			if (this.spikeInst.visible) {
				this.spikeMat.uniforms.uTime.value = T;
				this.spikeMat.uniforms.uOpacity.value = spikeOp;
				const shoot = easeOutExpo(spikeLife);
				const lenEnv = easeOutExpo(clamp(spikeLife * 2.2, 0, 1)) * (1 - spikeLife * .32) * inten;
				const radEnv = (1 - spikeLife * .55) * inten;
				for (let i = 0; i < this.spikeCount; i++) {
					const r1 = hash11(i * 2.17 + .7), r2 = hash11(i * 4.31 + 1.9);
					const ang = i / this.spikeCount * Math.PI * 2 + r1 * .25;
					const elev = .52 + i % 3 * .34 + r2 * .22;
					const ce = Math.cos(elev);
					const dx = Math.cos(ang) * ce, dy = Math.sin(elev), dz = Math.sin(ang) * ce;
					_vDir.set(dx, dy, dz).normalize();
					const dist = lerp(1.4, 3.2 + r1 * 2.2, shoot) * inten;
					_pos.set(dx * dist, .4 + dy * dist * .6, 1.6 + dz * dist);
					_quat.setFromUnitVectors(_vUp, _vDir);
					_scl.set((1.35 + r1 * .85) * radEnv, (6.5 + r2 * 6) * lenEnv, (1.35 + r1 * .85) * radEnv);
					_mat4.compose(_pos, _quat, _scl);
					this.spikeInst.setMatrixAt(i, _mat4);
				}
				this.spikeInst.instanceMatrix.needsUpdate = true;
			}
			const cloudGlobal = smoothstep(4.82, 5.12, T) * (1 - smoothstep(6.75, 8.25, T));
			this.cloudInst.visible = cloudGlobal > .01;
			if (this.cloudInst.visible) {
				this.cloudMat.uniforms.uTime.value = T;
				this.cloudMat.uniforms.uOpacity.value = cloudGlobal;
				this.cloudMat.uniforms.uDissolve.value = smoothstep(6.55, 8.25, T);
				this.cloudMat.uniforms.uInnerFlash.value = clamp(.28 + explodeSustain * .42 + aftershock * .25, 0, .8);
				const age = Math.max(0, T - 4.8);
				const expT = easeOutCubic(clamp(age / 2.2, 0, 1));
				const activeC = this._activeClouds;
				const groundSplit = Math.round(activeC * .42);
				const canopyDenom = Math.max(1, activeC - groundSplit);
				for (let i = 0; i < activeC; i++) {
					const r1 = hash11(i * 3.31 + .4), r2 = hash11(i * 6.73 + 2.1), r3 = hash11(i * 9.17 + 5.3);
					const ang = i * 2.3999632 + r1 * .65 + age * (i % 2 === 0 ? .15 : -.12);
					let rad, y, sz;
					if (i < groundSplit) {
						rad = lerp(3.4, 6.8 + r2 * 4.2, expT) * inten;
						y = .7 + r3 * 2 + age * .24;
						sz = (1.68 + r2 * 1.48) * (.55 + .58 * expT) * inten;
					} else {
						const tier = (i - groundSplit) / canopyDenom;
						rad = lerp(4.2, (5.2 + tier * 9.6) * (.82 + r2 * .36), expT) * inten;
						y = lerp(16.8, 17.8 + tier * 5.2 + r3 * 1.8, expT) + age * .2;
						sz = (2.15 + r1 * 2.45) * (.52 + .62 * expT) * inten;
					}
					_pos.set(Math.cos(ang) * rad, y, 1.6 + Math.sin(ang) * rad);
					_euler.set(r1 * 6.28 + age * .32, ang, r3 * 6.28);
					_quat.setFromEuler(_euler);
					_scl.set(sz * 1.18, sz * .82, sz);
					_mat4.compose(_pos, _quat, _scl);
					this.cloudInst.setMatrixAt(i, _mat4);
				}
				this.cloudInst.instanceMatrix.needsUpdate = true;
			}
			const plumeOp = explodeRise * (1 - smoothstep(6.5, 7.35, T));
			this.plumeMesh.visible = plumeOp > .01;
			if (this.plumeMesh.visible) {
				const pLife = easeOutCubic(clamp((T - 4.8) / 2, 0, 1));
				const wScl = lerp(.5, 1.48, pLife) * inten;
				this.plumeMesh.scale.set(wScl, lerp(.45, 1.28, pLife) * inten, wScl);
				this.plumeMesh.rotation.y = T * 1.5;
				this.plumeMat.uniforms.uTime.value = T;
				this.plumeMat.uniforms.uOpacity.value = plumeOp * .8;
				this.plumeMat.uniforms.uDissolve.value = smoothstep(6.4, 7.35, T);
			}
			const boltOp = explodeRise * (1 - smoothstep(6.85, 7.8, T));
			this.detonationBoltMesh.visible = boltOp > .01;
			const fastStep = Math.floor(T * 22);
			if (this.detonationBoltMesh.visible && (fastStep !== this._lastDetKey || paramsChanged)) {
				this._lastDetKey = fastStep;
				const midStep = Math.floor(T * 14);
				const burstExpand = easeOutExpo(clamp((T - 4.8) / .28, 0, 1));
				const fadeW = 1 - smoothstep(6.9, 7.8, T) * .7;
				for (let i = 0; i < this.detonationBoltCount; i++) {
					const al = boltOp * (hash11(fastStep * 1.73 + i * 11.37) > .24 ? .65 + .55 * hash11(fastStep * 3.11 + i * 5.7) : 0) * (1 + aftershock * .35);
					if (al < .02) {
						zeroRibbonInBatch(this.detonationBoltGeo, i, this.detBoltSegs);
						continue;
					}
					if (i < 14) {
						const stepSeed = i % 2 === 0 ? fastStep : midStep;
						const baseAng = i / 14 * Math.PI * 2 + T * (i % 2 === 0 ? 2.1 : -1.8) + hash11(stepSeed + i * 3.1) * 1.4;
						const topAng = baseAng + (i % 2 === 0 ? 1.85 : -1.85) + (hash11(stepSeed * 2 + i * 5.3) - .5) * 1.2;
						const rBase = (.6 + i % 4 * .85) * inten, rTop = (1.5 + i % 4 * 1.05) * inten;
						const yStart = (i % 3 === 0 ? .18 : 1.5 + hash11(i * 4.1 + stepSeed) * 6.5) * inten;
						_vStart.set(Math.cos(baseAng) * rBase, yStart, 1.6 + Math.sin(baseAng) * rBase);
						_vEnd.set(Math.cos(topAng) * rTop, (18.5 + i % 4 * 2.4) * burstExpand * inten, 1.6 + Math.sin(topAng) * rTop);
						updateRibbonInBatch(this.detonationBoltGeo, i, this.detBoltSegs, _vStart, _vEnd, (i < 6 ? .23 : .14) * fadeW * inten, (i < 6 ? 2.35 : 1.85) * jit, 320 + i * 29, stepSeed, 1.05, false, al);
					} else if (i < 30) {
						const j = i - 14, pIdx = j % 4 + 1, pPos = this.spearConfigs[pIdx].targetPos, subSlot = j >> 2;
						const stepSeed = subSlot % 2 === 0 ? fastStep : midStep;
						const baseAng = subSlot * .25 * Math.PI * 2 + T * (pIdx % 2 === 0 ? 2.4 : -2.2) + hash11(stepSeed + j * 3.7) * 1.5;
						const topAng = baseAng + (subSlot % 2 === 0 ? 1.65 : -1.65);
						const rB = (.45 + subSlot % 2 * .65) * inten, rT = (.95 + subSlot % 3 * .75) * inten;
						const yS = (subSlot === 0 ? .16 : 1.2 + hash11(j * 5.1 + stepSeed) * 5.2) * inten;
						_vStart.set(pPos.x + Math.cos(baseAng) * rB, yS, pPos.z + Math.sin(baseAng) * rB);
						_vEnd.set(pPos.x + Math.cos(topAng) * rT, (15.5 + subSlot % 3 * 2.2) * burstExpand * inten, pPos.z + Math.sin(topAng) * rT);
						updateRibbonInBatch(this.detonationBoltGeo, i, this.detBoltSegs, _vStart, _vEnd, (subSlot < 2 ? .17 : .11) * fadeW * inten, 1.65 * jit, 420 + i * 31, stepSeed, .8, false, al);
					} else if (i < 38) {
						const j = i - 30, pIdx = j % 4 + 1;
						const pA = this.spearConfigs[pIdx].targetPos;
						const pB = j < 4 ? this.spearConfigs[0].targetPos : this.spearConfigs[pIdx % 4 + 1].targetPos;
						_vStart.set(pA.x, (3.2 + hash11(fastStep + j * 4.3) * 13.5) * inten, pA.z);
						_vEnd.set(pB.x, (3.8 + hash11(fastStep * 1.7 + j * 6.1) * 14.5) * inten, pB.z);
						updateRibbonInBatch(this.detonationBoltGeo, i, this.detBoltSegs, _vStart, _vEnd, .175 * fadeW * inten, 1.85 * jit, 490 + i * 33, fastStep, .9, false, al);
					} else {
						const j = i - 38, pPos = this.spearConfigs[j + 1].targetPos;
						const ang = Math.atan2(pPos.z - 1.6, pPos.x) + (hash11(midStep + j * 6.1) - .5) * 1.1;
						const reach = (13 + hash11(midStep + j * 2.9) * 5.5) * burstExpand * inten;
						_vStart.set(pPos.x, (10 + j % 2 * 6.5) * inten, pPos.z);
						_vEnd.set(Math.cos(ang) * reach, (.2 + j % 2 * 8.5) * inten, 1.6 + Math.sin(ang) * reach);
						updateRibbonInBatch(this.detonationBoltGeo, i, this.detBoltSegs, _vStart, _vEnd, .17 * fadeW * inten, 2.15 * jit, 520 + i * 37, fastStep, 1.05, true, al);
					}
				}
				this.detonationBoltGeo.attributes.position.needsUpdate = true;
				this.detonationBoltGeo.attributes.aAlpha.needsUpdate = true;
			}
			const branchWindow = T >= .22 && T < 8.5;
			const branchKey = T >= 2.28 && T <= 2.78 ? Math.floor(T * 60) : timeStep;
			if (!branchWindow) this.branchArcMesh.visible = false;
			else if (branchKey !== this._lastBranchKey || paramsChanged) {
				this._lastBranchKey = branchKey;
				let anyBranch = false;
				const burstAge = easeOutCubic(clamp((T - 4.84) / 2, 0, 1));
				for (let i = 0; i < this.branchArcCount; i++) if (T < 4.78) {
					if (i >= 12) {
						zeroRibbonInBatch(this.branchArcGeo, i, this.branchSegs);
						continue;
					}
					anyBranch = true;
					const sp0 = this.spearConfigs[0], dir0 = this._spearDirs[0], c0 = this._spearCenters[0];
					const formT = smoothstep(.22, .85, T);
					if (i < 6) {
						_vStart.copy(c0).addScaledVector(dir0, (-.5 + i / 5 * .28) * sp0.length);
						const spread = .75 + i % 3 * .42 + hash11(i * 4.7 + timeStep) * .45;
						_vEnd.copy(_vStart).addScaledVector(dir0, -(2.4 + hash11(i * 6.1 + timeStep) * 1.2));
						_vEnd.x += (i % 2 === 0 ? 1 : -1) * spread;
						_vEnd.y += .55 + hash11(i * 3.1 + timeStep) * .75;
						updateRibbonInBatch(this.branchArcGeo, i, this.branchSegs, _vStart, _vEnd, .068, .32 * jit, 500 + i * 13, timeStep, .18, true, formT * (.68 + .32 * hash11(timeStep * 2 + i * 4.3)));
					} else {
						_vStart.copy(c0).addScaledVector(dir0, (-.18 + (i - 6) / 5 * .56) * sp0.length);
						const ang = i / 6 * Math.PI * 2 + hash11(timeStep + i * 3.7) * .9;
						const outR = 1.05 * (.7 + .6 * hash11(i * 5.1 + timeStep));
						_vEnd.copy(_vStart).addScaledVector(dir0, .3);
						_vEnd.x += Math.cos(ang) * outR;
						_vEnd.y += Math.sin(ang) * outR * .85;
						_vEnd.z += Math.sin(ang + 1.1) * outR * .6;
						updateRibbonInBatch(this.branchArcGeo, i, this.branchSegs, _vStart, _vEnd, .048, .26 * jit, 500 + i * 13, timeStep, 0, true, formT * (.5 + .5 * hash11(timeStep * 2 + i * 4.3)));
					}
				} else if (T < 7.45) {
					const op = smoothstep(4.84, 4.98, T) * (1 - smoothstep(6.85, 7.45, T));
					if (op <= .02 || hash11(timeStep * 2.17 + i * 7.91) <= .28) {
						zeroRibbonInBatch(this.branchArcGeo, i, this.branchSegs);
						continue;
					}
					anyBranch = true;
					if (i < 16) {
						const ang = i / 16 * Math.PI * 2 + hash11(timeStep + i * 3.7) * .9;
						const rStart = (3.8 + i % 3 * 2.4) * inten;
						const rEnd = (9.8 + hash11(i * 4.7 + timeStep) * 6.5) * (.65 + .4 * burstAge) * inten;
						_vStart.set(Math.cos(ang) * rStart, (18.4 + i % 4 * 1.4) * inten, 1.6 + Math.sin(ang) * rStart);
						_vEnd.set(Math.cos(ang + .32) * rEnd, (6.8 + hash11(i * 6.3 + timeStep) * 8.2) * inten, 1.6 + Math.sin(ang + .32) * rEnd);
						updateRibbonInBatch(this.branchArcGeo, i, this.branchSegs, _vStart, _vEnd, .125 * inten, 1.45 * jit, 600 + i * 17, timeStep, .55, true, op * (.65 + .45 * hash11(timeStep + i * 5.9) + aftershock * .3));
					} else {
						const j = i - 16, pIdx = j % 5, pPos = this.spearConfigs[pIdx].targetPos;
						const ang = j / 20 * Math.PI * 2 + T * 2.2 + hash11(timeStep + j * 4.3) * 1.1;
						const yMid = (1.6 + j / 20 * (pIdx === 0 ? 19.5 : 16) + (hash11(timeStep + j * 2.1) - .5) * 2.2) * inten;
						const rStart = (pIdx === 0 ? 1.5 : .85) * inten, rEnd = (4.6 + hash11(i * 4.1 + timeStep) * 4.4) * inten;
						_vStart.set(pPos.x + Math.cos(ang) * rStart, yMid, pPos.z + Math.sin(ang) * rStart);
						_vEnd.set(pPos.x + Math.cos(ang + .42) * rEnd, Math.max(.2, yMid + (hash11(i * 2.9 + timeStep) - .45) * 4.8), pPos.z + Math.sin(ang + .42) * rEnd);
						updateRibbonInBatch(this.branchArcGeo, i, this.branchSegs, _vStart, _vEnd, .092 * inten, 1.28 * jit, 650 + i * 19, timeStep, .38, true, op * (.62 + .48 * hash11(timeStep + i * 7.3)));
					}
				} else {
					const resOp = (1 - smoothstep(7.25, 8.5, T)) * (i < 8 ? 1 : 0);
					if (resOp <= .02) {
						zeroRibbonInBatch(this.branchArcGeo, i, this.branchSegs);
						continue;
					}
					anyBranch = true;
					const ang = i / 8 * Math.PI * 2 + Math.floor(T * 5) * .7;
					const rA = .8 + hash11(i * 3.1 + timeStep) * 2.2, rB = rA + 2 + hash11(i * 7.3 + timeStep) * 2.4;
					_vStart.set(Math.cos(ang) * rA, .14, 1.6 + Math.sin(ang) * rA);
					_vEnd.set(Math.cos(ang + .45) * rB, .18 + hash11(i + timeStep) * .42, 1.6 + Math.sin(ang + .45) * rB);
					updateRibbonInBatch(this.branchArcGeo, i, this.branchSegs, _vStart, _vEnd, .046, .24 * jit, 700 + i * 19, timeStep, .14, true, resOp * (.4 + .6 * hash11(timeStep * 3 + i)));
				}
				this.branchArcMesh.visible = anyBranch;
				if (anyBranch) {
					this.branchArcGeo.attributes.position.needsUpdate = true;
					this.branchArcGeo.attributes.aAlpha.needsUpdate = true;
				}
			}
			const domeT = clamp((T - 4.8) / .85, 0, 1);
			const domeOp = T >= 4.8 && T < 5.65 ? Math.sin(domeT * Math.PI) : 0;
			this.domeMesh.visible = domeOp > .01;
			if (this.domeMesh.visible) {
				const domeRad = lerp(1.2, 10.6, easeOutExpo(domeT)) * inten;
				this.domeMesh.scale.set(domeRad, domeRad * .58, domeRad);
				this.domeMat.uniforms.uTime.value = T;
				this.domeMat.uniforms.uOpacity.value = domeOp * .52;
				this.domeMat.uniforms.uErode.value = smoothstep(.22, 1, domeT);
			}
			let anyWave = false;
			if (T >= 4.8 && T < 7.65) for (let i = 0; i < 4; i++) {
				const startT = this._waveStarts[i];
				const life = clamp((T - startT) / 1.45, 0, 1);
				const op = T >= startT && life < 1 ? Math.sin(life * Math.PI) * (1 - life * .32) * .56 : 0;
				this._waveOps[i] = op;
				if (op > .01) {
					anyWave = true;
					const rad = lerp(1.2, 11.8 + i * .9, easeOutCubic(life)) * inten;
					_pos.set(0, .08 + i * .04, 1.6);
					_quat.identity();
					_scl.set(rad, rad, rad);
					_mat4.compose(_pos, _quat, _scl);
					this.waveRingInst.setMatrixAt(i, _mat4);
				} else {
					_mat4.makeScale(0, 0, 0);
					this.waveRingInst.setMatrixAt(i, _mat4);
				}
			}
			this.waveRingInst.visible = anyWave;
			if (anyWave) {
				this.waveRingMat.uniforms.uTime.value = T;
				this.waveRingInst.instanceMatrix.needsUpdate = true;
				this.waveRingInst.geometry.attributes.aInstOpacity.needsUpdate = true;
			}
			const sparksActive = T >= 1.84;
			this.sparkInst.visible = sparksActive;
			if (sparksActive) {
				const activeSp = this._activeSparks;
				const b1 = Math.round(activeSp * .22), b2 = Math.round(activeSp * .42), b3 = Math.round(activeSp * .8);
				const activeEnv3 = smoothstep(4.82, 5.02, T) * (1 - smoothstep(6.85, 8.35, T));
				const endFade4 = 1 - smoothstep(8.25, 8.78, T);
				for (let i = 0; i < activeSp; i++) {
					const r1 = hash11(i * 1.13 + .5), r2 = hash11(i * 2.71 + 1.3), r3 = hash11(i * 4.19 + 2.9);
					const ang = r1 * Math.PI * 2;
					let vis = false;
					if (i < b1) {
						const cfg = this.spearConfigs[i % 5];
						const dt = T - cfg.impactTime;
						if (dt > 0 && dt < .72) {
							vis = true;
							const spd = 2.6 + r2 * 4.2, vy = 3 + r3 * 4, fade = 1 - dt / .72;
							_pos.set(cfg.targetPos.x + Math.cos(ang) * spd * dt, Math.max(.05, vy * dt - 4.9 * dt * dt), cfg.targetPos.z + Math.sin(ang) * spd * dt);
							_scl.set(.76 * fade, (1.05 + r2 * 1.15) * fade, 1);
							_vDir.set(Math.cos(ang) * spd, vy - 9.8 * dt, Math.sin(ang) * spd).normalize();
							_quat.setFromUnitVectors(_vUp, _vDir);
						}
					} else if (i < b2) {
						if (T >= 2.75 && T < 7.15) {
							vis = true;
							const cycle = ((T - 2.75) * (.85 + r2 * .65) + r3) % 1;
							const swirlAng = ang + cycle * 4.8 + T * 1.8;
							const rad = lerp(4.8, .35, cycle) * (.6 + r1 * .7) * (1 - implodeT * .45);
							_pos.set(Math.cos(swirlAng) * rad, .12 + cycle * 6.8, 1.6 + Math.sin(swirlAng) * rad);
							const env = Math.sin(cycle * Math.PI) * smoothstep(2.75, 3.2, T) * (1 - smoothstep(6.6, 7.15, T));
							_scl.set(.66 * env, (1 + r2 * 1) * env, 1);
							_vDir.set(-Math.sin(swirlAng), 2.1, Math.cos(swirlAng)).normalize();
							_quat.setFromUnitVectors(_vUp, _vDir);
						}
					} else if (i < b3) {
						const dt = T - 4.82;
						if (dt > 0 && activeEnv3 > .01) {
							vis = true;
							const cycle = (dt * (.55 + r2 * .48) + r3) % 1;
							const hAng = ang + cycle * 5.2 + T * 2.2;
							const rad = (2.4 + r1 * 5.2 + cycle * 2.6) * inten;
							_pos.set(Math.cos(hAng) * rad, .25 + cycle * 23.5 * inten * pH, 1.6 + Math.sin(hAng) * rad);
							const env = Math.sin(cycle * Math.PI) * activeEnv3;
							_scl.set(.92 * env, (1.9 + r2 * 2.5) * env, 1);
							_vDir.set(-Math.sin(hAng) * 4.2, 11.5, Math.cos(hAng) * 4.2).normalize();
							_quat.setFromUnitVectors(_vUp, _vDir);
						}
					} else {
						const age = T - 4.8 - r3 * 1.8;
						if (age > 0 && age < 3.4) {
							vis = true;
							const life = age / 3.4, spd = (3.6 + r2 * 6.8) * inten, vy = (4 + r1 * 6.5) * inten;
							const drag = 1 - life * .55, driftAng = ang + age * .45;
							_pos.set(Math.cos(driftAng) * spd * age * drag, Math.max(.08, vy * age * .72 - 1.4 * age * age + 1.2 * Math.sin(age * 2.5 + i)), 1.6 + Math.sin(driftAng) * spd * age * drag);
							const fade = (1 - life) * endFade4;
							_scl.set(.92 * fade, (1.3 + r2 * 1.6) * fade, 1);
							_vDir.set(Math.cos(driftAng) * 2, 2.8 - 1.6 * age, Math.sin(driftAng) * 2).normalize();
							_quat.setFromUnitVectors(_vUp, _vDir);
						}
					}
					if (!vis) _mat4.makeScale(0, 0, 0);
					else _mat4.compose(_pos, _quat, _scl);
					this.sparkInst.setMatrixAt(i, _mat4);
				}
				this.sparkInst.instanceMatrix.needsUpdate = true;
			}
			const slabsActive = T >= 4.82 && T < 8.75;
			this.slabInst.visible = slabsActive;
			if (slabsActive) {
				for (let i = 0; i < this.slabCount; i++) {
					const r1 = hash11(i * 4.13 + 2.7), r2 = hash11(i * 6.37 + .9), r3 = hash11(i * 8.11 + 5.1);
					const dt = T - (4.82 + r3 * .28);
					if (dt > 0 && dt < 3.7) {
						const liftAge = Math.min(dt, 2), dropAge = Math.max(0, dt - 2);
						const orbitAng = i / this.slabCount * Math.PI * 2 + r1 * .4 + liftAge * (.55 + r2 * .45);
						const rad = (4.4 + r2 * 4.2 + liftAge * .65) * inten;
						const y = Math.max(.14, (1.6 + r3 * 10.5) * easeOutCubic(clamp(liftAge / 1.45, 0, 1)) * inten - 4.2 * dropAge * dropAge);
						const sz = (.82 + r2 * .85) * smoothstep(0, .18, dt) * (1 - smoothstep(2.9, 3.65, dt)) * inten;
						_pos.set(Math.cos(orbitAng) * rad, y, 1.6 + Math.sin(orbitAng) * rad);
						const settled = y <= .16 ? 0 : 1;
						_euler.set(dt * (.7 + r1 * 1.1) * settled, orbitAng + dt * .5 * settled, dt * (.6 + r2 * .9) * settled);
						_quat.setFromEuler(_euler);
						_scl.set(sz * 1.32, sz * .78, sz);
						_mat4.compose(_pos, _quat, _scl);
					} else _mat4.makeScale(0, 0, 0);
					this.slabInst.setMatrixAt(i, _mat4);
				}
				this.slabInst.instanceMatrix.needsUpdate = true;
				this.slabMat.uniforms.uGlow.value = .9 * (1 - smoothstep(6.5, 8, T));
			}
			const debrisActive = T >= 4.8 && T < 8.05;
			this.debrisInst.visible = debrisActive;
			if (debrisActive) {
				const activeD = this._activeDebris;
				for (let i = 0; i < activeD; i++) {
					const r1 = hash11(i * 3.17 + 7.1), r2 = hash11(i * 5.23 + 1.9), r3 = hash11(i * 7.41 + 4.3);
					const dt = T - (4.8 + r3 * .3);
					if (dt > 0 && dt < 2.95) {
						const ang = r1 * Math.PI * 2, spd = (3.4 + r2 * 6.5) * inten, vy = (5 + r3 * 6.4) * inten;
						_pos.set(Math.cos(ang) * spd * dt, Math.max(.1, vy * dt - 6.2 * dt * dt), 1.6 + Math.sin(ang) * spd * dt);
						const sz = (.54 + r2 * .92) * (1 - smoothstep(2.1, 2.95, dt));
						_euler.set(dt * (3 + r1 * 5), dt * (2 + r2 * 4), r3 * 6);
						_quat.setFromEuler(_euler);
						_scl.set(sz * 1.35, sz * .65, sz);
						_mat4.compose(_pos, _quat, _scl);
					} else _mat4.makeScale(0, 0, 0);
					this.debrisInst.setMatrixAt(i, _mat4);
				}
				this.debrisInst.instanceMatrix.needsUpdate = true;
				this.debrisEmissiveMat.emissiveIntensity = .14 * (1 - smoothstep(6.7, 7.8, T));
			}
			const wispGlobal = smoothstep(4.85, 5.3, T) * (1 - smoothstep(7.35, 8.75, T));
			this.wispInst.visible = wispGlobal > .01;
			this.wispMat.uniforms.uOpacity.value = wispGlobal;
			if (this.wispInst.visible) this.orientWisps(T, camera);
			this.pointLight.visible = true;
			this.pointLight.intensity = (1.2 + chargeProgress * 2.2 + explodeSustain * 4 + aftershock * 2) * (1 - dissolvePhase) * inten;
		}
		orientWisps(T, camera) {
			if (this.wispInst.visible) {
				const camQuat = camera ? camera.quaternion : _quat.identity();
				const age = Math.max(0, T - 4.8);
				const activeW = this._activeWisps;
				for (let i = 0; i < activeW; i++) {
					const r1 = hash11(i * 6.13 + .9), r2 = hash11(i * 8.27 + 3.1);
					const ang = r1 * Math.PI * 2 + T * .25;
					const rad = 1.5 + r2 * 5.8 + age * .65;
					const y = .45 + (age * (.95 + r1 * .85) + r2 * 3) % 7.5;
					const sz = (1.45 + r2 * 1.95) * (.7 + age * .14);
					_pos.set(Math.cos(ang) * rad, y, 1.6 + Math.sin(ang) * rad);
					_scl.set(sz, sz, sz);
					_mat4.compose(_pos, camQuat, _scl);
					this.wispInst.setMatrixAt(i, _mat4);
				}
				this.wispInst.instanceMatrix.needsUpdate = true;
			}
		}
		reset() {
			this._lastSpearArcKey = -1;
			this._lastChargeKey = -1;
			this._lastLeaderKey = -1;
			this._lastDetKey = -1;
			this._lastBranchKey = -1;
			this._lastParamSig = "";
			this.group.traverse((obj) => {
				if (obj !== this.group && (obj.isMesh || obj.isLight)) obj.visible = false;
			});
		}
		dispose() {
			this.group.traverse((obj) => {
				if (obj.geometry) obj.geometry.dispose();
				if (obj.material) {
					if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
					else obj.material.dispose();
				}
			});
			this.scene.remove(this.group);
		}
	};
	function normalizeFiveThunderLancesOptions(options = {}) {
		const quality = options.quality === "low" || options.quality === "medium" ? options.quality : "high";
		return {
			size: finiteRange(options.size, .25, 2, 1),
			speed: finiteRange(options.speed, .25, 2, 1),
			quality,
			coreColor: hexColor(options.coreColor, palette.coreColor),
			midColor: hexColor(options.midColor, palette.midColor),
			outerColor: hexColor(options.outerColor, palette.outerColor),
			energyIntensity: finiteRange(options.energyIntensity, .4, 1.8, 1),
			jitterScale: finiteRange(options.jitterScale, 0, 4, 2),
			pillarHeight: finiteRange(options.pillarHeight, .4, 2, 1),
			pillarRadius: finiteRange(options.pillarRadius, .4, 2, 1),
			formationSpread: finiteRange(options.formationSpread, .5, 1.8, 1),
			spearScale: finiteRange(options.spearScale, .5, 2, 1),
			density: finiteRange(options.density, .25, 1, 1),
			burstDuration: finiteRange(options.burstDuration, 1, 6, LANCE_TIMING.sustainEnd - LANCE_TIMING.eruption)
		};
	}
	function createFiveThunderLancesEffect(spec, options = {}) {
		const { launch, sustainEnd } = LANCE_TIMING;
		const lifecycle = {
			start: launch,
			end: LANCE_TIMING.duration - sustainEnd,
			...spec.lifecycle
		};
		const group = new three.Group();
		group.name = spec.id;
		let settings = normalizeFiveThunderLancesOptions(options), elapsed = 0, disposed = false;
		const cast = new FiveThunderSpearsVFX(group, settings);
		let viewCamera;
		const wispOrientation = new three.Quaternion();
		group.scale.setScalar(settings.size);
		function seek(seconds, camera) {
			if (disposed || !Number.isFinite(seconds)) return;
			const next = clamp(seconds, 0, cast.duration);
			if (next < elapsed) cast.reset();
			elapsed = next;
			group.visible = elapsed < cast.duration;
			if (camera) viewCamera = camera;
			if (group.visible) {
				cast.update(elapsed, viewCamera);
				if (viewCamera) wispOrientation.copy(viewCamera.quaternion);
			}
		}
		seek(0);
		return {
			group,
			lifecycle,
			get duration() {
				return cast.duration;
			},
			get settings() {
				return settings;
			},
			get elapsed() {
				return elapsed;
			},
			get finished() {
				return disposed || elapsed >= cast.duration;
			},
			get phase() {
				return this.finished ? "finished" : elapsed < lifecycle.start ? "starting" : elapsed >= cast.duration - lifecycle.end ? "ending" : "active";
			},
			seek,
			update(dt, camera) {
				if (!this.finished && Number.isFinite(dt) && dt > 0) seek(elapsed + dt * settings.speed, camera);
			},
			reset() {
				cast.reset();
				seek(0);
			},
			setOptions(partial = {}) {
				if (disposed) return;
				const next = normalizeFiveThunderLancesOptions({
					...settings,
					...partial
				});
				if (next.quality !== settings.quality) cast.setQuality(next.quality);
				if (next.coreColor !== settings.coreColor || next.midColor !== settings.midColor || next.outerColor !== settings.outerColor) cast.setColors(next.coreColor, next.midColor, next.outerColor);
				cast.setTunables(next);
				settings = next;
				group.scale.setScalar(settings.size);
				seek(Math.min(elapsed, cast.duration));
			},
			render(renderer, scene, camera) {
				viewCamera = camera;
				if (!disposed && elapsed < cast.duration && cast.wispInst.visible && !wispOrientation.equals(camera.quaternion)) {
					cast.orientWisps(elapsed, camera);
					wispOrientation.copy(camera.quaternion);
				}
				renderer.render(scene, camera);
			},
			dispose() {
				if (!disposed) {
					disposed = true;
					group.visible = false;
					cast.dispose();
					group.removeFromParent();
				}
			}
		};
	}

//#endregion
exports.FiveThunderSpearsVFX = FiveThunderSpearsVFX;
exports.LANCE_TIMING = LANCE_TIMING;
exports.createFiveThunderLancesEffect = createFiveThunderLancesEffect;
exports.normalizeFiveThunderLancesOptions = normalizeFiveThunderLancesOptions;
return exports;
}
