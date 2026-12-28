// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/stellarExplosion.js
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
//#region src/effects/stellar-explosion-options.js
	const stars = 800;
	const embers = 896;
	const windRadius = 202;
	const windScale = 2;
	const STELLAR = Object.freeze({
		duration: 17.25,
		strike: 7.25,
		windDelay: .15,
		windDuration: 6.35,
		windFlight: 2.15,
		windSurge: 1.3,
		windSpeed: 3,
		windInner: 52,
		windBand: 18,
		windRadius,
		windScale,
		windReach: 404,
		color: "#ff3719",
		secondaryColor: "#28dfff",
		seed: 120097,
		starRange: 2,
		ribbons: 5,
		ribbonLength: 2,
		blastScale: 4,
		sealRadiusScale: 12,
		sealHeight: 12,
		stars,
		embers,
		maxParticles: 2496
	});
	function normalizeStellarOptions(values = {}) {
		return {
			color: hexColor(values.color, STELLAR.color),
			secondaryColor: hexColor(values.secondaryColor, STELLAR.secondaryColor),
			size: finiteRange(values.size, .25, 2, 1),
			speed: finiteRange(values.speed, .25, 2, 1),
			detail: finiteRange(values.detail, .25, 2, 1),
			density: finiteRange(values.density, .125, 1, 1),
			spread: finiteRange(values.spread, .6, 1.4, 1)
		};
	}

//#endregion
//#region src/effects/stellar-explosion-runtime.js
	const math = `
uniform float t, ribbonTime, power, spread, summit, absorbTime, starLimit;
const float strike=${STELLAR.strike};
uniform vec3 fire, ice;
uniform vec4 outflow;
uniform sampler2D field;
const float pi=3.14159265;
const float tau=6.2831853;
float sat(float x){return clamp(x,0.,1.);}
float ease(float x){return 1.-pow(max(1.-sat(x),0.),3.);}
float sq(float x){return x*x;}
float pulse(float a,float b,float c,float d,float x){return smoothstep(a,b,x)*(1.-smoothstep(c,d,x));}
float casting(){return 1.-.38*smoothstep(5.2,7.7,t)+.87*smoothstep(strike-.31,strike-.13,t);}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float fog(vec2 q){return texture2D(field,q).r;}
float grain(vec2 q){return texture2D(field,q).g;}
vec3 gold(){return mix(fire,vec3(1.,.84,.21),.68);}
vec3 chroma(float h){
  if(h<.20)return ice;
  if(h<.33)return vec3(.22,.36,1.);
  if(h<.48)return vec3(.12,1.,.46);
  if(h<.62)return vec3(1.,.83,.08);
  if(h<.72)return vec3(1.,.32,.07);
  if(h<.87)return vec3(1.,.09,.62);
  return vec3(.65,.18,1.);
}
varying vec2 p;
varying vec4 rnd, data;
varying vec3 tint;
`;
	const vertex = math + `
attribute vec4 seed;
vec4 project(vec3 center){return modelViewMatrix*vec4(center,1.);}
void world(vec3 center){gl_Position=projectionMatrix*project(center);}
// The ribbon width must turn with the projected tangent, including at the
// side of a spiral. Narrow the strip where the tangent aims at the camera.
vec2 normalXY(vec3 center,vec3 tangent){
  vec4 v=project(center);
  vec3 dir=normalize(mat3(modelViewMatrix)*tangent);
  vec2 projected=dir.xy-dir.z*v.xy/min(v.z,-.001);
  return vec2(-projected.y,projected.x)/max(.36,length(projected));
}
void face(vec3 center,vec2 offset){
  vec4 pos=project(center);
  pos.xy+=offset*length(modelViewMatrix[0].xyz);
  gl_Position=projectionMatrix*pos;
}
void main(){
  p=position.xy*2.;
  data=vec4(0.);
  tint=fire;
  rnd=seed;
  float i=float(gl_InstanceID), a=t-strike;
`;
	const fragment = math + `
float soft(float x,float k){return exp2(-k*abs(x));}
float spike(vec2 q,float w){
  vec2 b=abs(q);
  float f=max(0.,1.-max(b.x,b.y));
  return f*f*soft(min(b.x,b.y),w*(.14+max(b.x,b.y)));
}
float line(float d,float width){
  float aa=max(.00015,fwidth(d)*.55);
  return 1.-smoothstep(width-aa,width+aa,abs(d));
}
void emitFX(vec3 light,float absorb){
  gl_FragColor=vec4(max(light,vec3(0.)),sat(absorb));
  #ifndef STELLAR_DIRECT_SRGB
    gl_FragColor=sRGBTransferEOTF(gl_FragColor);
    #include <colorspace_fragment>
  #endif
}
void main(){
  float a=t-strike, r=length(p);
`;
	function directOutput(shader) {
		if (shader.outputColorSpace === three.SRGBColorSpace && three.ColorManagement.enabled && three.ColorManagement.workingColorSpace === three.LinearSRGBColorSpace) shader.fragmentShader = "#define STELLAR_DIRECT_SRGB\n" + shader.fragmentShader;
	}
	let sharedField;
	let users = 0;
	function randomSource(seed) {
		return () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
	}
	function randomValues(n, rand) {
		const out = new Float32Array(n);
		for (let i = 0; i < n; i++) out[i] = rand();
		return out;
	}
	function noiseTile() {
		const n = 256, pixels = new Uint8Array(n * n * 2);
		const src = randomValues(n * n, randomSource(STELLAR.seed));
		const sum = new Float64Array(n * n), rows = new Float64Array(n * 2);
		for (let step = 32, amp = .5; step >= 1; step >>= 1, amp *= .56) {
			const period = n / step, mask = period - 1;
			const weight = new Float64Array(step);
			for (let k = 0; k < step; k++) {
				const u = k / step;
				weight[k] = u * u * (3 - 2 * u);
			}
			for (let y = 0; y <= period; y++) {
				const offset = (y & 1) * n, prev = n - offset, start = (y & mask) * n;
				for (let i = 0; i < period; i++) {
					const a = src[start + i], b = src[start + (i + 1 & mask)], base = offset + i * step;
					for (let j = 0; j < step; j++) rows[base + j] = (1 - weight[j]) * a + weight[j] * b;
				}
				if (y === 0) continue;
				for (let j = 0; j < step; j++) {
					const k = ((y - 1) * step + j) * n, v = weight[j];
					for (let x = 0; x < n; x++) sum[k + x] += amp * ((1 - v) * rows[prev + x] + v * rows[offset + x]);
				}
			}
		}
		for (let i = 0; i < n * n; i++) {
			pixels[2 * i] = Math.min(255, sum[i] * 230);
			pixels[2 * i + 1] = src[i] * 255;
		}
		const tex = new three.DataTexture(pixels, n, n, three.RGFormat);
		tex.wrapS = tex.wrapT = three.RepeatWrapping;
		tex.magFilter = three.LinearFilter;
		tex.minFilter = three.LinearMipmapLinearFilter;
		tex.generateMipmaps = true;
		tex.needsUpdate = true;
		return tex;
	}
	function createStellarExplosionEffect(spec, options = {}) {
		const { duration, strike } = STELLAR, lifecycle = spec.lifecycle ?? {
			start: 5,
			end: 2.6
		};
		const group = new three.Group(), layers = [], rand = randomSource(STELLAR.seed);
		group.name = spec.id;
		let elapsed = 0, disposed = false, settings = normalizeStellarOptions(options);
		sharedField ??= noiseTile();
		users++;
		const castClose = strike - .115, castEnd = strike - .05;
		const castPoint = new three.Vector3(-124, 4.8, 198);
		const sealScale = new three.Vector3(STELLAR.sealRadiusScale, STELLAR.sealHeight, STELLAR.sealRadiusScale);
		const uniforms = {
			t: { value: 0 },
			ribbonTime: { value: 0 },
			absorbTime: { value: 0 },
			starLimit: { value: STELLAR.stars },
			summit: { value: 9.3 * sealScale.y },
			power: { value: 1 },
			spread: { value: 1 },
			outflow: { value: new three.Vector4() },
			fire: { value: new three.Color() },
			ice: { value: new three.Color() },
			field: { value: sharedField }
		};
		function layer(name, start, end, count, vs, fs, segments = 1, particles = false, seeds, disc = false) {
			const geo = new three.InstancedBufferGeometry();
			let points, indices;
			if (disc) {
				const sides = 12, radius = .5 / Math.cos(Math.PI / sides);
				points = /* @__PURE__ */ new Float32Array(39);
				indices = /* @__PURE__ */ new Uint16Array(36);
				for (let i = 0; i < sides; i++) {
					const ang = i * Math.PI * 2 / sides;
					points[3 * (i + 1)] = Math.cos(ang) * radius;
					points[3 * (i + 1) + 1] = Math.sin(ang) * radius;
					indices[3 * i] = 0;
					indices[3 * i + 1] = i + 1;
					indices[3 * i + 2] = (i + 1) % sides + 1;
				}
			} else {
				const stride = segments + 1;
				points = new Float32Array(6 * stride);
				indices = new Uint16Array(6 * segments);
				for (let i = 0; i <= segments; i++) {
					points[3 * i] = points[3 * (i + stride)] = i * (1 / segments) - .5;
					points[3 * i + 1] = .5;
					points[3 * (i + stride) + 1] = -.5;
					if (i === segments) break;
					const k = 6 * i;
					indices[k] = i;
					indices[k + 1] = indices[k + 3] = i + stride;
					indices[k + 2] = indices[k + 5] = i + 1;
					indices[k + 4] = i + stride + 1;
				}
			}
			geo.setIndex(new three.BufferAttribute(indices, 1));
			geo.setAttribute("position", new three.BufferAttribute(points, 3));
			geo.setAttribute("seed", new three.InstancedBufferAttribute(seeds ?? randomValues(count * 4, rand), 4));
			geo.instanceCount = count;
			const material = new three.ShaderMaterial({
				uniforms,
				vertexShader: vertex + vs + "\n}",
				fragmentShader: fragment + fs + "\n}",
				side: three.DoubleSide,
				forceSinglePass: true,
				transparent: true,
				depthTest: true,
				depthWrite: false,
				toneMapped: false,
				blending: three.CustomBlending,
				blendSrc: three.OneFactor,
				blendDst: three.OneMinusSrcAlphaFactor
			});
			material.onBeforeCompile = directOutput;
			const mesh = new three.Mesh(geo, material);
			mesh.frustumCulled = false;
			mesh.renderOrder = 10 + layers.length;
			mesh.name = name;
			group.add(mesh);
			layers.push({
				mesh,
				start,
				end,
				particles,
				count
			});
			return mesh;
		}
		layer("Nebula", 0, castClose, 1, `
    face(vec3(0.,0.,-.6),p*vec2(27.4,16.5)*(.41+1.46*smoothstep(.22,4.9,t)));
  `, `
    vec2 q=rot(.23)*vec2(p.x*1.3,p.y);
    q.y*=1.25;
    float d=length(q);
    vec2 uv=rot(d*3.3-t*.43)*q;
    float n=fog(uv*.63+vec2(.02*t,0.));
    float fil=fog(uv*vec2(.45,4.)+.06*n);
    float band=soft(uv.y+.10*(n-.5),9.)*(.25+fil*1.35);
    float w=smoothstep(.0,3.37,t)*casting()*sq(1.-smoothstep(.26,1.,r));
    vec3 hue=mix(vec3(.25,.055,.84),ice,smoothstep(.27,.69,n));
    vec3 col=hue*(band*.55+max(0.,n-.28)*.56)+vec3(.022,.036,.125);
    emitFX(col*w,.86*w);
  `).position.copy(castPoint);
		const ribbonSeeds = randomValues(64, rand).slice(0, STELLAR.ribbons * 4);
		layer("Ribbons", .65, castClose, STELLAR.ribbons, `
    float u=p.x*.5+.5;
    float phase=i*2.4;
    float wave=phase*1.7+u*8.+ribbonTime*(1.45+.29*sin(phase));
    // Two low sweeps, two rising arcs and one steep descent.
    float yaw=i<.5?2.66:i<1.5?-.58:i<2.5?3.51:i<3.5?.24:4.7;
    float pitch=i<.5?-.123:i<1.5?-.105:i<2.5?.52:i<3.5?.43:1.24;
    float angle=.87*sq(1.-u)+.11*sin(wave)+.14*sin(phase+.8*ribbonTime);
    float slope=-1.74*(1.-u)+.88*cos(wave);
    float run=34.*cos(pitch);
    vec2 xz=rot(angle)*vec2(run*u,0.);
    vec2 delta=rot(angle)*vec2(run,run*u*slope);
    float flutter=wave*1.33+phase;
    float rise=mix(21.2,34.,step(0.,pitch))*sin(pitch);
    float y=rise+1.34*sin(wave)+.48*sin(flutter);
    vec3 center=vec3(xz.x,u*y,xz.y);
    vec3 tangent=vec3(delta.x,y+u*(10.72*cos(wave)+5.1072*cos(flutter)),delta.y);
    // A rigid tilt keeps both low tails clear of the floor without shortening them.
    if(i<1.5){
      center.xy=rot(.078)*center.xy;
      tangent.xy=rot(.078)*tangent.xy;
    }
    center.xz=rot(yaw)*center.xz;
    tangent.xz=rot(yaw)*tangent.xz;
    center*=${STELLAR.ribbonLength.toFixed(1)};
    float twist=.74+.26*sin(wave+.93);
    float w=2.58*twist*smoothstep(0.,.13,u)*(1.-.53*u);
    // Include the narrowing at head-on turns. Interpolate signed distance and
    // half-width separately so the rim doesn't kink at each quad diagonal.
    vec2 offset=normalXY(center,tangent)*w;
    float width=length(offset);
    data=vec4(u,width,smoothstep(.65+.13*i,1.62+.13*i,t),p.y*width);
    tint=mix(ice,vec3(.56,.16,1.),.45+.41*sin(phase));
    face(center,offset*p.y);
  `, `
    float y=data.w/max(data.y,.00001);
    float flow=data.x*1.42+absorbTime*(.43+.13*rnd.w);
    float n=fog(vec2(flow,y*.29+rnd.y));
    float wave=pow(.5+.5*cos(11.*flow+2.6*y+n*3.),4.);
    float tail=fract(flow/1.42+rnd.z+.016*y);
    float dart=smoothstep(0.,.028,tail)*(1.-smoothstep(.028,.38,tail));
    float w=data.z*casting()*pulse(.0,.06,.8,1.,data.x)*(1.-smoothstep(.7,1.,abs(y)));
    float b=abs(y+.083*(n-.5));
    float rim=line(b-.425,.032)*(.55+.69*wave)+soft(b-.427,10.)*(.31+.69*n);
    float gleam=soft(y-.63,62.)*(.2+wave)+soft(y+.58,45.)*wave;
    vec3 c=tint*(rim+gleam)+vec3(.47,.73,1.)*wave*line(b-.423,.017);
    c*=smoothstep(.26,.4,b);
    float streak=soft(b-.456,12.)*smoothstep(.27,.41,b);
    c+=streak*dart*(tint*1.28+vec3(.77,.95,1.)*soft(tail-.03,28.));
    emitFX(c*w,w*(1.-smoothstep(.38,.47,b)));
  `, 112, false, ribbonSeeds).position.copy(castPoint);
		const stars = STELLAR.stars;
		const starRand = randomSource(STELLAR.seed + 53);
		const starSeeds = randomValues(stars * 4, starRand);
		const stellarPath = `
    float lead=1.-step(5.,i);
    float birth=mix(.44+4.16*sqrt(max(0.,i-5.)/max(1.,starLimit-5.)),i*.068,lead);
    float clock=max(0.,t-birth);
    float windup=smoothstep(.25,4.96,t);
    float sweep=smoothstep(5.03,6.51,t);
    float freq=.335+.28*seed.y;
    float cycle=clock*freq+(.124+.38*seed.z)*(1.-lead)+.16*windup;
    float h=fract(cycle);
    float edge=1.-h*(.35+.65*h);
    float turn=floor(cycle)*2.4;
    float lane=mod(i,7.);
    float angle=lane*tau/7.+seed.x*.98+turn;
    float tilt=fract(seed.w*22.3+seed.y*17.77);
    float strength=fract(seed.x*57.63+seed.y*11.29);
    float size=pow(strength,3.);
    // Stagger the first pass, then launch from the full perimeter.
    float reach=mix(14.+36.*seed.z,8.+1.3*i,lead*(1.-step(1.,cycle)));
    float z=(tilt-.69)*35.;
    float hue=fract(seed.y*.73+seed.w*1.72);
    tint=chroma(hue);
    float fade=smoothstep(birth,birth+.18,t)*pulse(0.,.123,.938,1.,h);
    fade*=casting()*(1.-.47*sweep)*(1.-smoothstep(6.95,7.11,t));
    fade*=smoothstep(.012,.215,edge);
    if(fade<.001){gl_Position=vec4(2.,2.,2.,1.);return;}
  `;
		const orbit = `
    float d=1.-age*(.35+.65*age);
    float b=angle+age*(.41+.65*tilt)+age*age*(1.18+.35*seed.x);
    float orbit=reach*d*(1.-.33*sweep);
    vec2 ray=vec2(cos(b),sin(b));
    // A raised outer arc feeds the low stationary focus, including in side view.
    vec3 c=vec3(orbit*ray.x,d*(ray.y*(4.3+reach*.18)+reach*.181+.13*reach*ray.x),z*d+.19*orbit*sin(b+.92));
    // Expand the orbit about the unchanged focus. Clip only at the floor.
    c*=${STELLAR.starRange.toFixed(1)};
    c.y=max(-4.48*d,c.y);
  `;
		const dust = layer("Dust", 0, castClose, stars, stellarPath + `
    float age=h;
    ${orbit}
    vec2 dir=normalize(c.xy+vec2(.0001));
    vec2 tangent=vec2(-dir.y,dir.x);
    vec2 offset=rot(-.40)*(dir*p.x*(.052+.45*seed.w*seed.w)+tangent*p.y*.042);
    face(c,offset*1.55);
    data.x=fade*(.36+seed.w*.76)*smoothstep(.54,2.8,t);
  `, `
    emitFX((.35+tint)*data.x*soft(r,3.)*power*(1.-smoothstep(.78,1.,r)),0.);
  `, 1, true);
		dust.position.copy(castPoint);
		layer("Veils", .87, castClose, 144, `
    float lane=mod(i,6.);
    float u=p.x*.5+.5;
    float mainBand=1.-step(6.,i);
    float b=lane*1.047+1.79*(1.-u)+.37*t;
    float rad=(82.+23.*seed.w)*u;
    float drift=(1.-mainBand)*(seed.x-.5);
    b+=drift*.24+sin(3.8*u-t*1.6+lane)*.093;
    vec3 axis=vec3(cos(b),.208+.21*sin(b+.56)+.05*sin(u*5.-t+lane)+.16*drift,.44*sin(b)-.22);
    vec3 dir=axis+u*(-1.79*vec3(-sin(b),.21*cos(b+.56),.44*cos(b)));
    float tide=smoothstep(1.1,4.8,t)*(1.-.76*smoothstep(5.,6.35,t));
    float gain=smoothstep(.87+.22*lane,2.57+.20*lane,t)*tide*casting();
    vec3 pos=axis*rad*(1.-.37*smoothstep(5.,6.67,t));
    float width=mix(.14+.215*seed.w,4.05+4.76*seed.x,mainBand)*(.14+.96*sin(u*pi));
    face(pos,normalXY(pos,dir)*p.y*width);
    data=vec4(u,mainBand,gain,lane);
    tint=chroma(fract(lane*.384+.12+drift*.03));
  `, `
    float u=data.x,y=p.y;
    float flow=u*1.22+t*.78;
    float n=fog(vec2(flow*.57,y*.41+rnd.z+u*.85));
    float edge=abs(y+.47*(n-.54));
    float streak=soft(edge-.13,27.)+.46*soft(edge-.32,55.);
    float body=(.15+.95*sq(n))*(soft(edge,4.)+.35*streak);
    float wave=pow(.5+.5*sin(12.*flow+7.*rnd.w+3.*n),3.);
    float thin=soft(y,4.8)*(.012+.29*wave);
    float f=data.z*pulse(0.,.14,.45,1.,u)*(1.-smoothstep(.76,1.,abs(y)));
    vec3 c=mix(tint,ice,.17);
    emitFX(c*f*mix(thin,body*(.54+.41*wave),data.y),0.);
  `, 72).position.copy(castPoint);
		const tails = layer("StarTrails", 0, castClose, stars, stellarPath + `
    float u=p.x*.5+.5;
    float lag=min(h,(.041+.154*size+.065*windup)*(.59+.58*seed.y));
    float age=h-u*lag;
    ${orbit}
    vec3 tangent=vec3(-ray.x-.94*ray.y,-.26*ray.y+.27*ray.x,-z/reach);
    float width=(.049+.228*size)*(1.-u*.86);
    face(c,normalXY(c,tangent)*p.y*width);
    data=vec4(u,fade*(.12+.79*size)*smoothstep(.04,.24,h),0.,0.);
  `, `
    float u=data.x;
    float f=data.y*sq(1.-u)*(1.-smoothstep(.68,1.,abs(p.y)));
    emitFX(f*(tint*soft(p.y,2.8)+vec3(.44,.42,.63)*soft(p.y,14.)),0.);
  `, 10, true, starSeeds);
		tails.position.copy(castPoint);
		const crosses = layer("Crosses", 0, castClose, stars, stellarPath + `
    float age=h;
    ${orbit}
    float flash=pow(.5+.5*sin(t*(3.5+seed.y*4.)+seed.w*35.),3.);
    float hero=max(lead*(1.-step(1.,cycle)),size);
    float sz=(.21+1.64*hero+1.5*pow(hero,5.))*(.84+.50*flash);
    sz*=mix(1.52,2.16,hero)*mix(1.,.66,sweep)*(.22+.78*smoothstep(.04,.53,edge));
    float spin=(seed.y-.5)*1.68+.18*sin(t*1.7+seed.x*tau);
    face(c,rot(spin)*p*sz*vec2(.84+seed.w*.41,1.12));
    data=vec4(fade,.87+flash*.61,step(.73,tilt),hero);
  `, `
    if(r>1.)discard;
    vec2 v=abs(p);
    float axis=min(v.x,v.y), tip=max(v.x,v.y);
    float blade=soft(axis,55.+132.*tip)*sq(1.-tip);
    float core=(1.-smoothstep(.012,.038,axis*(1.+tip*9.)))*(1.-smoothstep(.04,.84,tip));
    float ring=line(r-.237,.009)*data.z;
    float haze=soft(r,5.65);
    float diamond=1.-smoothstep(.065,.127,v.x+v.y);
    float shine=blade*1.72+core+.75*haze+.81*ring+.28*soft(r-.237,21.)*data.z;
    vec3 c=tint*shine+vec3(1.,.97,.91)*(.82*diamond+.34*ring+.38*blade);
    emitFX(c*data.x*data.y*(.76+.34*power)*(1.-smoothstep(.72,1.,r)),0.);
  `, 1, true, starSeeds);
		crosses.position.copy(castPoint);
		layer("Nucleus", 0, castClose, 1, `
    float sz=.32+.78*smoothstep(0.,4.79,t)+.04*sin(t*5.);
    face(vec3(0.),p*sz*3.96);
  `, `
    float d=r*2.75;
    vec2 q=rot(-t*1.94)*p;
    float noise=fog(q*1.53+vec2(.14*t,.0));
    float shell=d+.08*(noise-.5);
    float edge=soft(shell-.69,21.);
    float light=soft(d,2.8)+.16*soft(d-.72,5.);
    float whorl=sin(23.*shell-7.*t+noise*7.);
    float hot=smoothstep(.15,.79,noise)*(.5+.5*whorl);
    vec3 aura=mix(vec3(1.,.018,.34),ice,smoothstep(.66,.97,noise)+.17);
    float f=smoothstep(.0,.5,t)*casting();
    vec3 c=aura*(light+hot*(1.-smoothstep(.62,.7,d))+.8*edge)+vec3(1.,.66,.34)*(soft(d,4.)*1.3+.52*edge);
    emitFX(c*f,f*(1.-smoothstep(.63,.72,shell))*.88);
  `).position.copy(castPoint);
		const gathering = layers.map(({ mesh }) => mesh);
		layer("Seals", 5.06, 7.44, 5, `
    float age=t-5.06-i*(.38-.023*i);
    if(age<=0.||t>=7.30+.031*i){gl_Position=vec4(2.,2.,2.,1.);return;}
    float radius=3.13+abs(2.-i)*1.28;
    float collapse=smoothstep(7.04+.031*i,7.30+.031*i,t);
    float size=radius*(ease(age/.61)+.043*pulse(.09,.33,.34,.61,age))*(1.-.89*collapse);
    float y=9.3-i*1.69-.34*collapse;
    vec2 q=rot((1.-2.*mod(i,2.))*(age*.31+.24*i+.5*collapse))*p*size*1.16;
    data=vec4(i,age,smoothstep(0.,.23,age)*(1.-collapse),collapse);
    world(vec3(q.x,y,q.y));
  `, `
    vec2 q=p*1.16;
    float d=length(q);
    float ang=atan(q.y,q.x);
    // The tier index is interpolated. Round before mod so tier 3 cannot
    // alternate between a 9- and 12-fold pattern on neighboring pixels.
    float count=9.+mod(floor(data.x+.5),3.);
    float unit=tau/count;
    float phase=mod(ang+unit*.5,unit)-unit*.5;
    vec2 petal=d*vec2(cos(phase),abs(sin(phase)));
    // Opposite sweeps meet at the inner ring and the outer diamonds.
    float x=sat((d-.225)/.665);
    float swing=pi*(.9*sin(pi*x)+x);
    float bow=sin(phase*count*.5+swing)*d*2./count;
    float leaf=sin(phase*count*.5-swing)*d*2./count;
    float lace=pulse(.205,.24,.86,.895,d);
    float tooth=abs(d-.887)+abs(sin(phase*count*.5))*.105;
    float bead=length(petal-vec2(.89,.0));
    float heart=abs(d-.225);
    float wire=min(abs(d-.959),min(heart,abs(d-.82)));
    float inside=min(abs(d-.714),abs(d-.16));
    float weave=min(abs(bow),abs(leaf));
    float gild=(line(weave,.0105)*.95+soft(weave,57.)*.53)*lace;
    float circles=line(heart,.014)+line(d-.959,.009)+line(d-1.,.004)+line(inside,.003)+line(d-.82,.006);
    float glyphs=line(tooth-.075,.006)+line(bead-.056,.009)+line(bead,.021);
    float ticks=line(d-.923,.022)*smoothstep(.87,.99,cos(ang*count*12.));
    float rays=line(petal.y,.003)*pulse(.0,.17,.59,.82,d)*.55;
    float edge=soft(wire,53.)+.52*soft(bead,18.)+.24*soft(inside,64.);
    float goldInk=circles+gild+glyphs+ticks*.6+rays+.6*line(d-.41-.18*cos(phase*count),.003);
    float ink=min(1.4,goldInk)*(1.-smoothstep(.97,1.01,d));
    float pool=(1.-smoothstep(.88,1.07,d))*(.36+.43*fog(rot(.65*t)*q*.57));
    float front=soft(d-ease(data.y/.61),28.)*pulse(.0,.17,.42,.66,data.y);
    float flicker=.82+.18*sin(ang*count*2.-5.*t);
    vec3 base=fire*(pool*.73+edge*.77+front);
    vec3 writing=mix(fire,gold(),.84)*ink*flicker+vec3(1.,.79,.35)*soft(bead,55.);
    float k=data.z*(.85+.15*power);
    emitFX((base+writing)*k,k*(pool*.92+.54*ink));
  `).scale.copy(sealScale);
		layer("Tides", 5.06, 7.45, 7, `
    if(t<=5.06+.109*i){gl_Position=vec4(2.,2.,2.,1.);return;}
    float u=p.x*.5+.5;
    float b=i*2.4-u*3.6+1.6*t;
    float radius=mix(1.,10.5,u);
    float w=sin(pi*u)*(.42+.58*seed.y)*.325;
    vec3 c=vec3(cos(b)*radius,1.19+u*u*(4.2+3.6*seed.x)+.8*u*sin(5.*u+2.*t+i),sin(b)*radius);
    float wave=5.*u+2.*t+i;
    vec2 delta=rot(b)*vec2(9.5,-3.6*radius);
    vec3 tangent=vec3(delta.x,2.*u*(4.2+3.6*seed.x)+.8*sin(wave)+4.*u*cos(wave),delta.y);
    data=vec4(u,pulse(5.06+.109*i,5.72+.109*i,6.92,7.45,t),0.,0.);
    face(c,normalXY(c,tangent)*w*p.y);
  `, `
    float n=fog(vec2(data.x+.53*t,rnd.w+.24*p.y));
    float d=p.y+.38*(n-.53);
    float blade=soft(d,14.)+.54*soft(d-.37,29.)+.35*soft(d+.48,45.);
    float fade=data.y*pulse(0.,.52,.77,1.,data.x)*(1.-smoothstep(.66,1.,abs(p.y)))*.84;
    vec3 col=mix(vec3(.13,.11,.95),ice,n)*(.52*soft(d,3.)+blade)+.46*vec3(.73,1.,1.)*sq(blade);
    emitFX(col*fade,.23*fade*soft(d,3.));
  `, 96).scale.copy(sealScale);
		layer("Lance", 6.95, 7.59, 1, `
    float lo=summit*(1.-sq(sat((t-6.95)/.30)));
    float hi=summit*(1.-smoothstep(7.28,7.59,t));
    float width=1.+2.25*smoothstep(6.95,7.24,t)+2.8*smoothstep(7.25,7.31,t);
    face(vec3(0.,mix(lo,hi,p.y*.5+.5),0.),vec2(p.x*width*2.,0.));
  `, `
    float n=fog(vec2(p.x*.89,p.y*.09-t*1.18));
    float x=abs(p.x+.033*(n-.5));
    float f=pulse(6.95,7.01,7.34,7.59,t)*(1.-smoothstep(.83,1.,p.y));
    float thread=soft(x-.27*n,65.)*n;
    vec3 hue=mix(ice,fire,smoothstep(6.96,7.22,t));
    emitFX(f*(hue*(.9*soft(x,6.)+thread)+vec3(1.,.91,.64)*soft(x,24.)*2.3),0.);
  `);
		const blastScale = new three.Vector3(6.3, 4.7, 6.3).multiplyScalar(STELLAR.blastScale);
		function burstLayer(...args) {
			layer(...args).scale.copy(blastScale);
		}
		burstLayer("Faults", strike, strike + 4.92, 1, `
    world(vec3(p.x*10.*spread,.029,p.y*10.*spread));
  `, `
    float n=fog(p*1.4);
    float angle=atan(p.y,p.x);
    float reach=(.67+.21*sin(angle*5.)+.18*n)*ease((a+.02)/.58);
    float fade=1.-smoothstep(2.34,4.9,a);
    float v=angle*8.+n*3.1+.42*grain(p*.6);
    float crack=abs(sin(v));
    float split=min(crack,abs(cos(v*1.78+r*19.))+.085);
    float seam=(1.-smoothstep(reach-.19,reach,r))*fade;
    float f=seam*(soft(split,14.)+.55*soft(split,5.))*(1.-smoothstep(1.45,4.09,a));
    float pool=(1.-smoothstep(.82,2.78,a))*soft(r,6.);
    emitFX(f*mix(fire,gold(),f*.7)+pool*fire*.83+.032*seam,.86*seam);
  `);
		burstLayer("Waves", strike, strike + 2.64, 4, `
    float age=(a-i*.177+.138*(1.-step(.5,i)))/(.52+.44*i);
    float rad=spread*(.68+(11.9-i*.96)*ease(age));
    data=vec4(i,age,1.-smoothstep(.12,1.,age),0.);
    float w=.34+.85*sat(age);
    float b=p.x*pi;
    world(vec3(cos(b)*(rad+p.y*w),.12+i*.37+sat(age)*i*.65,sin(b)*(rad+p.y*w)));
  `, `
    float d=p.y+.13*(fog(p*vec2(3.,.11))-.5);
    float w=step(0.,data.y)*data.z*(1.-smoothstep(.78,1.,abs(p.y)));
    vec3 color=mix(gold(),vec3(1.,.95,.76),.46);
    emitFX((color*(soft(d,31.)*1.6+.42*soft(d+.24,52.))+fire*soft(d,4.1)*.94)*w,0.);
  `, 160);
		burstLayer("Rays", strike, strike + .81, 124, `
    float h=sat(a/(.29+.51*seed.w));
    float d=1.+(5.3+4.*seed.y)*(1.13+.76*ease(h));
    float len=(d-.44)*sq(1.-h);
    float b=i*2.4;
    vec3 dir=normalize(vec3(sin(b),.04+seed.x*1.52,cos(b)));
    float w=(.026+.14*pow(seed.z,4.))*(1.-h);
    vec3 pos=vec3(0.,.6,0.)+dir*(d-len*(.5-.5*p.x))*spread;
    vec2 v=(mat3(modelViewMatrix)*dir).xy;
    face(pos,w*p.y*normalize(vec2(-v.y,v.x)));
    data.x=1.-h;tint=mix(fire,vec3(1.,1.,.75),seed.w);
  `, `
    float m=1.-abs(p.x);
    emitFX((tint+vec3(.62,.45,.21))*data.x*m*soft(p.y,2.8),0.);
  `);
		const billowVertex = `
    vec2 uv=rot(data.z*data.x)*p*.38+rnd.xy*4.-vec2(0.,.35*data.x);
    rnd.xy=uv;
    tint.r*=smoothstep(0.,.075,data.x)*(1.-smoothstep(.62,1.,data.x));
  `;
		const combustion = `
    if(r>.999)discard;
    float h=data.x;
    vec2 uv=rnd.xy;
    float swirl=fog(uv*.74+data.y);
    float n=fog(uv+vec2(swirl*.34,-swirl*.28));
    float noise=n*.78+.22*fog(uv*2.9-.32*h);
    float body=(1.-r)+.62*(noise-.5)-.175;
    float cover=smoothstep(-.046,.032,body)*(1.-smoothstep(.77,1.,r));
    float heat=data.w+.85*noise+.2*swirl-.31*p.y+.33*body-.13;
    if(cover<=0.&&heat<=.18)discard;
    vec3 soot=mix(vec3(.048,.036,.081),vec3(.27,.111,.17),noise);
    // The glowing shell extends below the coal threshold and must fade
    // completely before switching to the unlit soot path.
    if(heat<=-.21){
      emitFX(soot*cover*tint.r,cover*tint.r);
      return;
    }
    float shell=soft(body,17.)*.85;
    vec3 coal=mix(vec3(.27,.018,.065),fire,.5);
    vec3 col=mix(soot,coal,smoothstep(.16,.35,heat));
    col=mix(col,fire,smoothstep(.37,.51,heat));
    col=mix(col,gold(),smoothstep(.56,.73,heat));
    col=mix(col,vec3(1.,.986,.79),smoothstep(.74,.98,heat));
    col+=shell*(fire*.56+gold()*.42)*smoothstep(-.21,.35,heat);
    float f=tint.r;
    float halo=soft(abs(body),6.)*(1.-smoothstep(.68,1.,r))*smoothstep(.18,.86,heat);
    emitFX((col*cover+.36*fire*halo)*f,cover*f);
  `;
		const plumeRaw = randomValues(216, rand);
		const plumeSeeds = /* @__PURE__ */ new Float32Array(104);
		plumeSeeds.set(plumeRaw.subarray(0, 24), 0);
		plumeSeeds.set(plumeRaw.subarray(48, 88), 24);
		plumeSeeds.set(plumeRaw.subarray(136, 176), 64);
		layer("Plume", strike, strike + 4.62, 26, `
    float centerLobe=1.-step(6.,i);
    // Start with a hot, open core, then ease into the slower billow.
    float attack=(.36+.20*ease(a/.14))*exp(-1.28*a);
    float age=a+attack-seed.y*.37*(1.-centerLobe)-.36*step(16.,i);
    float h=sat((age+.04)/(2.92+seed.z*1.32));
    // Skip fully transparent lobes before sampling the turbulence field.
    if(h<=0.||h>=.96){gl_Position=vec4(2.,2.,2.,1.);return;}
    float open=ease(age/(.97+seed.z*.55));
    float rise=ease((age-.15)/3.5);
    float b=i*2.4+.41*rise;
    float edge=(1.-.84*centerLobe)*(.22+.8*seed.w);
    float rad=edge*open*(4.24+1.23*rise+.8*exp(-a*3.));
    float plume=seed.z*seed.z;
    float y=.9+open*(1.2+(1.-edge)*2.34+3.05*plume)+rise*(1.58-1.52*edge+1.66*plume);
    float sz=(.48+2.28*ease((age+.04)/.69))*(.45+.65*seed.x+.34*centerLobe)*(1.+.13*rise)*mix(1.09,1.04,centerLobe);
    vec3 center=vec3(rad*cos(b)*spread,y,rad*sin(b)*spread);
    face(center,p*sz*vec2(1.+.21*seed.w,.66*(1.+plume*.38)));
    tint=vec3(1.);
    data=vec4(h,.13*age,seed.x*4.-2.,.58-.38*edge-1.38*h+.13*centerLobe);
  ` + billowVertex, combustion, 1, false, plumeSeeds, true).scale.set(7.2, 4.7, 7.2).multiplyScalar(STELLAR.blastScale);
		const surgeSeeds = randomValues(208, rand).slice(0, 96);
		burstLayer("Surge", strike + .06, strike + 4.1, 24, `
    float h=sat((a-.06-seed.y*.29)/(2.07+1.67*seed.z));
    if(h<=0.||h>=.96){gl_Position=vec4(2.,2.,2.,1.);return;}
    float b=i*2.4;
    float rad=(5.45+3.8*seed.y)*ease(1.47*h)*spread;
    float sz=(.36+seed.w*1.32)*ease(h*4.)*1.09;
    face(vec3(rad*cos(b),sz*(.31+.41*seed.y)+.13,rad*sin(b)),p*sz*vec2(1.28,.59+.34*seed.y));
    // Keep the far side of the ground wave from painting over the plume.
    float depth=(mat3(modelViewMatrix)*vec3(cos(b),0.,sin(b))).z;
    tint=vec3(.13+.87*smoothstep(-.72,.02,depth));
    data=vec4(h,h*.28,sign(sin(b))*2.9,.10-1.14*h-.26*seed.z);
  ` + billowVertex, combustion, 1, false, surgeSeeds, true);
		burstLayer("Arcs", strike, strike + 2.65, 12, `
    float u=p.x*.5+.5;
    float h=fract(a*2.76+seed.x);
    float b=i*2.4+h*.5;
    float z=floor(a*2.76+seed.x);
    float jitter=(grain(vec2(u*.23+seed.z,z*.26))-.5)*.73+(grain(vec2(u*.11,.12*z))-.5)*1.18;
    float rad=(1.2+u*(5.+seed.w*4.))*spread*ease((a+.16)/.58);
    vec3 c=vec3(rad*cos(b),1.37+sin(u*2.7)*seed.y*8.1,rad*sin(b));
    float reach=(5.+seed.w*4.)*spread*ease((a+.16)/.58);
    vec3 tangent=vec3(cos(b)*reach,2.7*cos(u*2.7)*seed.y*8.1,sin(b)*reach);
    face(c,normalXY(c,tangent)*(jitter+p.y*.16)*sin(pi*u));
    data=vec4(u,1.-h,0.,0.);
  `, `
    float f=data.y*pulse(0.,.17,.72,1.,data.x)*(1.-smoothstep(.69,2.65,a));
    emitFX((fire*soft(p.y,3.)+vec3(1.,.74,.42)*soft(p.y,13.)*2.3)*f,0.);
  `, 56);
		const smokeRaw = randomValues(152, rand);
		const smokeSeeds = /* @__PURE__ */ new Float32Array(92);
		smokeSeeds.set(smokeRaw.subarray(0, 56), 0);
		smokeSeeds.set(smokeRaw.subarray(104, 140), 56);
		burstLayer("AfterSmoke", strike + 1.15, duration, 23, `
    float foot=step(14.,i);
    float birth=1.15+seed.y*1.3;
    // Preserve the original overlap with the fire. Let the remaining cloud
    // rise more slowly once the wind is spent, without holding a still pose.
    float smokeTime=a-sq(max(0.,a-4.))/24.;
    float h=sat((smokeTime-birth)/(6.48+seed.w*1.98-birth));
    if(h<=0.||h>=.96){gl_Position=vec4(2.,2.,2.,1.);return;}
    float b=i*2.4+.57*h;
    float edge=mix(.12+.88*seed.z,1.,foot);
    float rad=edge*mix(4.18+1.44*ease(h),5.44+seed.x*2.9+h*1.67,foot)*spread;
    float lift=3.27+seed.x*2.36+(1.-edge)*1.98;
    float y=mix(lift+h*(2.26+2.17*seed.z),.58+seed.z*.91+h*1.39,foot);
    float size=(1.33+1.15*seed.w+.84*(1.-edge)+1.24*ease(h))*mix(1.08,.75,foot);
    float roll=foot*smoothstep(3.,6.6,a);
    rad+=roll*(.68*sin(2.7*h+6.*seed.x)-.35);
    y+=roll*(.31+.26*sin(4.*b+h*5.))+.82*(1.-foot)*smoothstep(4.,9.,a);
    vec3 c=vec3(rad*cos(b)+h*h*3.58,y,rad*sin(b));
    face(c,p*size*vec2(1.21,.91-.27*foot));
    data=vec4(h,pulse(0.,.24,.54,1.,h)*(1.-.36*foot),.47*smoothstep(.46,1.,h),edge);
    tint=vec3(1.-smoothstep(2.04,6.18,a),0.,0.);
    float spin=sign(cos(b))*(.73+1.45*seed.z)*h;
    rnd.xy=rot(spin)*p*.39+rnd.xy*3.7-vec2(.21,.48)*h;
  `, `
    if(r>=1.)discard;
    float h=data.x;
    vec2 uv=rnd.xy;
    float curl=fog(uv*.71+vec2(h*.28,.1));
    float n=fog(uv+vec2(.32,-.35)*curl);
    float f=.78*n+.22*fog(uv*2.83-.37*h);
    float body=.74-r+.98*(f-.5)-data.z;
    float cover=smoothstep(-.15,.09,body)*(1.-smoothstep(.68,1.,r));
    if(cover<=0.)discard;
    float fade=data.y;
    float heat=tint.r*sat(.57-.61*p.y+.21*(1.-data.w));
    float ridge=soft(body-.065,7.)*(.48+.5*curl);
    float light=sat(.12+.52*f+.23*p.y+.1*p.x+.52*ridge);
    vec3 soot=mix(vec3(.046,.032,.071),vec3(.39,.395,.52),light*light);
    float a0=cover*fade*.91;
    float alpha=a0*(1.28-.28*a0);
    if(heat==0.){
      emitFX(soot*alpha,alpha);
      return;
    }
    vec3 coal=fire*(.13+.67*ridge+.67*sq(f))+gold()*.16*ridge;
    vec3 color=soot+coal*heat;
    emitFX(color*alpha,alpha);
  `, 1, false, smokeSeeds, true);
		burstLayer("Debris", strike, strike + 3.42, 102, `
    float b=i*2.4;
    float age=max(0.,a+.057-seed.y*.046);
    float rad=(3.4+seed.z*9.)*(1.-exp(-age*3.9))*spread;
    float y=.18+age*(4.5+seed.x*11.-5.4*age)+(1.-exp(-age*6.))*seed.z*1.2;
    float sz=(.025+.21*pow(seed.y,3.))*pulse(-.08,-.01,2.26,3.4,a);
    vec2 v=rot(b+age*seed.w*13.)*(p*vec2(.59,1.))*sz;
    face(vec3(rad*sin(b),y,rad*cos(b)),v*step(.08,y));
    data.x=cos(b+age*10.);
  `, `
    vec2 q=p+vec2(.25*rnd.z-.08,.0);
    float d=max(max(abs(q.y+.4*q.x),abs(q.x-.21*q.y)),max(q.y*.66-q.x*.75,q.x+.73*q.y))-.67;
    d+=.105*sin(6.*q.y+9.*rnd.x+2.*q.x);
    float mask=1.-smoothstep(-.08,.01,d);
    vec3 c=vec3(.065,.035,.062)+.24*fire*step(.0,p.x+.28*p.y)*abs(data.x);
    emitFX((c+fire*soft(d,13.)*(1.-smoothstep(.65,2.6,a)))*mask,mask);
  `);
		burstLayer("Embers", strike, strike + 8.42, STELLAR.embers, `
    bool cinder=seed.y<.2;
    float birth=cinder ? 1.4+1.68*seed.w : seed.w*seed.w*1.36;
    float life=cinder ? 4.78+3.61*seed.x-birth : 1.09+seed.x*2.48;
    float h=sat((a-birth)/life);
    if(h<=0.||h>=1.){gl_Position=vec4(2.,2.,2.,1.);return;}
    float b=seed.z*tau;
    if(cinder){
      float band=seed.y*5.;
      float phase=seed.x*21.+seed.w*17.;
      float eddy=phase+4.8*h;
      float gust=ease((a-birth)/1.68);
      float run=2.16+4.32*band+gust*(.85+1.82*seed.w);
      float rad=(run+.51*sin(eddy)+.32*cos(1.74*eddy))*spread;
      b+=.26*gust+.19*sin(eddy*.85)+.23*h;
      float y=1.16+5.45*seed.w+h*(2.2+4.12*seed.z)-2.74*h*h+.71*cos(eddy);
      vec3 c=vec3(rad*cos(b)+h*h*3.58,y,rad*sin(b));
      float spin=phase+(.62+seed.w*1.08)*a;
      float size=.064+.116*sq(fract(phase*2.85));
      float roll=.51+.49*abs(cos(spin*1.48));
      face(c,rot(spin)*vec2(p.x*roll,p.y)*size);
      float front=smoothstep(-.65,.58,(mat3(modelViewMatrix)*vec3(cos(b),0.,sin(b))).z);
      float glint=.56+.44*pow(.5+.5*sin(eddy*3.17),4.);
      float alpha=pulse(.0,.14,.61,1.,h)*(.23+.77*front)*glint;
      data=vec4(h,alpha,1.,roll);
      tint=mix(gold(),fire,sat(.14+.78*h+.24*band));
    }else{
      float rad=(2.1+seed.y*10.)*(1.-exp(-h*4.))*spread;
      float y=.84+seed.w*3.39+h*(seed.x*25.-h*23.);
      float w=(.012+.048*seed.w)*pulse(.0,.05,.75,1.,h);
      vec3 pos=vec3(cos(b)*rad,y,sin(b)*rad);
      vec3 v=vec3(cos(b)*13.*exp(-h*4.),seed.x*25.-46.*h,sin(b)*13.*exp(-h*4.));
      vec2 dir=normalize((mat3(modelViewMatrix)*v).xy);
      float hot=1.-smoothstep(.88,2.05,a);
      face(pos,w*step(.05,y)*(dir*p.x*(1.+10.*sq(1.-h)*hot)+vec2(-dir.y,dir.x)*p.y));
      data=vec4(h,1.,0.,0.);
      tint=mix(fire,gold(),seed.y);
    }
  `, `
    if(data.z>.5){
      vec2 q=p+vec2(p.y*.31,.0);
      float chip=1.-smoothstep(.14,.29,abs(q.x)+.65*abs(q.y));
      float sheen=soft(length(p),4.8)*(1.-smoothstep(.71,1.,r));
      vec3 c=tint*(chip*1.18+.67*sheen)+fire*.32*sheen;
      c+=gold()*.41*chip*data.w*(1.-data.x);
      emitFX(c*data.y*power,0.);
    }else{
      float w=soft(r,4.)*(1.92+.43*sin(16.*t+39.*rnd.w));
      emitFX(tint*w*power*(1.-smoothstep(.76,1.,r)),0.);
    }
  `, 1, true);
		layer("Flare", 0, castEnd, 1, `
    float swell=smoothstep(1.4,4.98,t)*(1.-smoothstep(5.05,6.23,t));
    float intensity=smoothstep(.0,.82,t)*casting()*(.53+.06*sin(8.*t)+.38*smoothstep(3.7,4.8,t)+.57*swell);
    float snap=pulse(-.225,-.139,-.116,-.05,a);
    float span=1.4+intensity*4.+snap*8.1+swell*5.2;
    face(vec3(0.,0.,.28),p*span*vec2(1.+.19*snap,1.)*(1.-smoothstep(-.11,-.05,a)));
    data=vec4(intensity*(1.-smoothstep(-.115,-.05,a)),snap,0.,0.);
  `, `
    float k=data.x;
    float blade=spike(p*vec2(1.,1.75),186.);
    float center=soft(r,24.)*1.75;
    float glow=soft(r,6.)*.55;
    vec3 c=mix(vec3(1.,.29,.13),ice,smoothstep(4.94,5.55,t));
    vec3 col=c*(glow+blade*1.8+center)+vec3(1.,.88,.62)*(blade+center);
    // A sharp icy slash carries the last few frames after the stars close.
    float cut=spike(rot(.28)*p*vec2(1.33,1.4),244.);
    vec3 frost=mix(ice,vec3(.87,.95,1.),.47);
    col+=data.y*(frost*(.72*glow+1.26*blade+1.53*cut)+vec3(.38,.16,.87)*soft(r,8.));
    emitFX(col*k*(1.-smoothstep(.82,1.,r)),0.);
  `).position.copy(castPoint);
		burstLayer("ShockBlades", strike, strike + 1.38, 9, `
    float u=.5+.5*p.x;
    float lane=floor(i/3.);
    float h=sat((a-.095*lane)/(.66+lane*.35));
    float b=i*tau/3.+lane*1.31+(1.-2.*mod(lane,2.))*h*4.3+u*(1.96-1.25*h);
    float span=(.46+.54*ease(h*1.7))*(8.8+lane*1.54)*spread;
    float height=.34+lane*2.14+h*(.52+2.*lane);
    float tilt=.06+.108*lane;
    vec3 axis=vec3(cos(b),tilt*sin(b+lane*3.4),sin(b));
    vec3 tangent=vec3(-sin(b),tilt*cos(b+lane*3.4),cos(b));
    vec3 pos=axis*span+vec3(0.,height,0.);
    float width=(.32+.39*seed.x)*(.3+sin(u*pi))*(1.-.65*h);
    face(pos,normalXY(pos,tangent)*p.y*width);
    data=vec4(u,h,lane,step(.095*lane,a));
  `, `
    float u=data.x,h=data.y;
    float v=p.y+.065*(grain(vec2(u*.66,rnd.x-.45*a))-.5);
    float tracer=soft(v-.31,35.)+soft(v+.24,61.);
    float edge=soft(v,13.)*1.46+soft(v,4.6)*.57;
    float k=data.w*pulse(.0,.19,.67,1.,u)*(1.-smoothstep(.12,1.,h));
    vec3 hot=mix(vec3(1.,.95,.79),gold(),h*.65);
    emitFX(k*(hot*edge+fire*(tracer+.48*soft(v,3.)))*(1.-smoothstep(.65,1.,abs(p.y))),0.);
  `, 64);
		burstLayer("Eruption", strike, strike + .79, 41, `
    float u=.5+.5*p.x;
    float h=sat(a/(.29+.49*seed.w));
    float b=i*2.4;
    float flank=step(15.,i);
    float lift=mix(8.5+4.8*seed.z,2.1+7.8*seed.z,flank);
    float side=mix(.28+2.65*seed.y,4.5+6.7*seed.y,flank)*spread;
    vec3 ray=vec3(cos(b)*side,lift,sin(b)*side);
    float reach=(.84+.38*ease(h*2.))*mix(u,1.,h*h);
    vec3 c=vec3(0.,.34,0.)+ray*reach;
    float wide=(.15+.73*seed.x*seed.x)*(1.-h)*(.05+1.-u)*(.78+.22*smoothstep(0.,.29,u));
    face(c,normalXY(c,ray)*p.y*wide);
    data=vec4(u,h,flank,reach);
  `, `
    float u=data.x,h=data.y;
    float n=fog(vec2(1.45*data.w-2.7*a,rnd.x*3.+p.y*.23));
    float x=p.y+.26*(n-.54);
    float ray=soft(x,7.5)+.4*soft(x-.35,19.)+.54*soft(x+.24,26.);
    float m=(1.-smoothstep(.28+n*.45,1.,u))*(1.-smoothstep(.0,.97,h));
    vec3 col=mix(gold(),fire,.26+.42*u)*soft(x,3.4)+vec3(1.,.91,.71)*ray;
    emitFX(col*m*(.43+.81*n)*(1.-smoothstep(.72,1.,abs(p.y))),0.);
  `);
		layer("StrikeLight", 6.83, strike + .87, 1, `
    float drop=sq(sat((t-6.95)/.30));
    float hot=step(.0,a);
    float energy=.91*smoothstep(6.83,7.06,t)*(1.-hot)+2.26*hot*exp(-max(.0,a)*9.85);
    float span=mix(4.5,${(62 * STELLAR.blastScale).toFixed(1)},hot)*(.18+.82*exp(-max(.0,a)*5.4));
    face(vec3(0.,mix(summit,1.2,drop),0.),p*span*vec2(1.73,1.));
    data.x=energy;
  `, `
    float blade=spike(p,196.);
    vec3 hue=mix(ice,gold(),smoothstep(7.01,7.25,t));
    vec3 c=hue*(soft(r,5.6)*.61+blade)+vec3(1.,.92,.72)*(soft(r,22.)*2.25+blade*1.42);
    emitFX(c*data.x*(1.-smoothstep(.8,1.,r)),0.);
  `);
		burstLayer("FireJets", strike, strike + 1.68, 32, `
    float u=.5+.5*p.x;
    float age=sat((a+.14-seed.z*.086)/(.89+.66*seed.x));
    if(age>=.94){gl_Position=vec4(2.,2.,2.,1.);return;}
    float head=1.-pow(1.-age,3.);
    float h=head*(.48+.52*u);
    float b=i*2.4;
    vec2 dir=vec2(cos(b),sin(b));
    float reach=(7.5+5.4*seed.y)*spread;
    float lift=2.7+8.4*seed.w;
    float rad=h*reach;
    float y=.75+lift*h*(2.-1.45*h);
    vec3 pos=vec3(dir.x*rad,y,dir.y*rad);
    vec3 tangent=vec3(dir.x*reach,lift*(2.-2.9*h),dir.y*reach);
    float width=(.16+.45*seed.z)*(.9-.63*u)*smoothstep(.0,.12,head);
    face(pos,normalXY(pos,tangent)*p.y*width);
    float front=smoothstep(-.35,.43,(mat3(modelViewMatrix)*vec3(dir.x,0.,dir.y)).z);
    data=vec4(u,age,h,front);
  `, `
    float u=data.x;
    float n=fog(vec2(data.z*2.9+rnd.x*4.,p.y*.31-.46*a));
    float d=abs(p.y+.42*(n-.5));
    float body=1.-smoothstep(.06,.19+.4*n,d);
    float fade=pulse(.0,.23,.96,1.,u)*(1.-smoothstep(.25,.94,data.y));
    float heat=smoothstep(.22,.91,u+.53*n-.87*data.y);
    vec3 hot=mix(fire,gold(),heat)+vec3(1.,.87,.53)*heat*soft(d,8.);
    float k=fade*(.28+.72*data.w);
    vec3 c=mix(vec3(.21,.032,.053),hot,heat)*body+fire*soft(d,5.)*heat;
    emitFX(c*k,k*body*.91);
  `, 32);
		layer("Inrush", strike - .35, castEnd, 74, `
    float h=sat((a+.35-.084*seed.y)/(.202+.048*seed.x));
    float front=1.-h*h;
    float tail=1.-sq(sat((h-.33)/.77));
    float b=i*2.4+.2*h;
    vec3 axis=vec3(cos(b),sin(b)*.72,(seed.x-.5)*1.6);
    float u=p.x*.5+.5;
    vec3 pos=axis*(4.+9.6*seed.w)*mix(front,tail,u);
    float width=(.037+.125*seed.z)*(1.-.85*u);
    face(pos,normalXY(pos,axis)*p.y*width);
    data=vec4(u,pulse(0.,.43,.87,1.,h),h,0.);
    tint=mix(chroma(seed.z),ice,.47*h);
  `, `
    float lineGlow=soft(p.y,4.6)*pulse(0.,.09,.2,1.,data.x);
    vec3 c=tint+vec3(.82,.91,1.)*(1.-smoothstep(.0,.29,data.x));
    emitFX(c*lineGlow*data.y*(.87+.74*data.z),0.);
  `).position.copy(castPoint);
		const windStart = strike + STELLAR.windDelay;
		const windEnd = windStart + STELLAR.windDuration;
		function sampleWind(seconds) {
			const age = three.MathUtils.clamp(seconds - windStart, 0, STELLAR.windDuration);
			const x = Math.min(1, age / STELLAR.windFlight);
			const radius = STELLAR.windRadius * x * (2 - x);
			const tail = Math.max(0, age - STELLAR.windSurge);
			const damping = 1 / (1 + .46 * tail);
			const travel = STELLAR.windSpeed * (Math.min(age, STELLAR.windSurge) + tail * damping);
			const force = three.MathUtils.smoothstep(age, 0, .21) * (.23 + .77 * damping) * (1 - three.MathUtils.smoothstep(age, 3.92, STELLAR.windDuration));
			uniforms.outflow.value.set(radius, travel, force, damping);
		}
		const wind = `
    float dt=max(0.,t-${windStart});
    float travel=outflow.y;
    float gain=outflow.z;
    float drift=travel/${STELLAR.windSpeed.toFixed(1)};
    float trail=outflow.w;
    // The moving wake starts at the strike and opens a hollow center as
    // the front travels away. No second ring is emitted.
    float source=(${STELLAR.windInner}.0+${STELLAR.windBand}.0*fract(seed.y*7.83+seed.z*3.17))*smoothstep(18.,183.,outflow.x);
    float u=p.x*.5+.5;
    float phase=tau*seed.y;
    float speed=92.+seed.z*62.;
    float tip=outflow.x*(.957+.104*seed.w);
  `;
		const windView = `
    float unit=length(modelViewMatrix[0].xyz);
    float z=-project(pos).z/unit;
    float facing=(mat3(modelViewMatrix)*dir).z/unit;
    // At a grazing angle many long paths cross the same pixel. Lower the
    // optical density here and let each bright filament attenuate the next.
    float aerial=smoothstep(.13,.6,abs(modelViewMatrix[1].z)/unit);
    float view=mix(.22+.47*smoothstep(.05,.79,facing),.89,aerial);
    tint=vec3(z,aerial,dt);
  `;
		const windDustSeeds = randomValues(336, rand).slice(0, 144);
		layer("WindDust", windStart, windEnd, 36, wind + `
    float d=mix(source,tip,u);
    float x=d/${STELLAR.windRadius}.0;
    float head=smoothstep(.58,.87,u)*(1.-smoothstep(.88,1.,u));
    float curl=.11*(1.-trail)*sin(phase+drift*2.4+u*5.);
    float bend=.075*sin(phase+d*.028-drift*.85)+curl;
    float b=(i+.67*seed.w)*tau/36.+x*(.14+.24*seed.x)+bend;
    vec3 dir=vec3(cos(b),0.,sin(b));
    float width=(4.5+11.*x)*(1.+.85*seed.x);
    float height=(2.6+6.6*seed.y)*(1.+.18*sin(d*.083-travel+phase));
    height*=.68+.32*trail+head*(.4+.68*seed.z)*trail;
    vec3 pos=dir*d*spread;
    pos.y=.45+.65*height+1.6*sin(b*5.+x*8.-drift*1.4);
    ${windView}
    float py=p.y*.82;
    p.y=py;
    vec3 slope=vec3(-dir.z*width*spread,height,dir.x*width*spread);
    world(pos+slope*py);
    float flow=(d-travel*speed)*.009;
    float wall=1.+head*trail*(1.45-.92*smoothstep(1.1,1.9,dt));
    float stripFade=gain*view*wall*smoothstep(source,source+12.,d)*pulse(.0,.14,.84,1.,u);
    data=vec4(u,flow,stripFade,(1.-x)*(1.-smoothstep(.0,2.5,dt))*.51);
  `, `
    if(tint.x<=17.||data.z<.002)discard;
    float nearFade=smoothstep(17.,60.,tint.x);
    vec2 q=vec2(data.y,p.y*.38)+rnd.xw*4.;
    float n=fog(q+vec2(.19,.15)*fog(q*1.73+vec2(0.,.22*tint.z)));
    float detail=fog(q*vec2(1.63,3.45)+n*.23);
    float v=p.y+.66*(n-.5)+.15*sin(data.y*7.+rnd.z*23.);
    float mist=1.-smoothstep(.12,.86,abs(v)+.38*(.5-detail));
    if(mist<=0.)discard;
    float ridge=smoothstep(.41,.72,n*.61+detail*.39);
    float a0=mist*(.088+.48*ridge)*(1.-smoothstep(.66,1.,abs(p.y)))*data.z*nearFade;
    float alpha=a0*(2.05-1.05*a0);
    vec3 ash=mix(vec3(.22,.19,.22),vec3(.84,.82,.79),sat(.21+.32*p.y+.44*detail+.36*ridge));
    ash+=fire*data.w;
    emitFX(ash*alpha,alpha);
  `, 16, false, windDustSeeds).scale.setScalar(STELLAR.windScale);
		const windCrestSeeds = randomValues(176, rand).slice(0, 112);
		layer("WindCrests", windStart, windEnd, 28, wind + `
    float d=mix(source,tip,u);
    float stream=(d-speed*travel)*.028;
    float b=(i+seed.x*.82)*tau/28.+.0023*d+.053*sin(phase+.041*d-drift*1.55);
    vec3 dir=vec3(cos(b),0.,sin(b));
    float y=1.3+seed.x*8.3+d*(.009+.043*seed.z)+1.84*sin(stream+phase);
    vec3 pos=dir*d*spread+vec3(0.,y,0.);
    ${windView}
    float w=(1.34+2.1*seed.z)*(.46+.54*sin(pi*u))*(.55+.45*trail);
    vec3 side=vec3(-dir.z,0.,dir.x);
    world(pos+(vec3(0.,1.,0.)+side*(.47+seed.y))*p.y*w);
    float crest=1.+1.14*trail*smoothstep(.52,.9,u);
    data=vec4(u,stream,gain*view*crest*smoothstep(source,source+16.,d),d);
  `, `
    if(tint.x<=18.)discard;
    float flow=data.y;
    float nearFade=smoothstep(18.,61.,tint.x);
    float n=fog(vec2(flow*.25+rnd.x,.22*p.y+3.*rnd.w));
    float v=p.y+.25*sin(flow*2.+rnd.z*13.)+.38*(n-.5);
    float hair=soft(v,11.)+.45*soft(v-.36,19.)+.25*soft(v+.41,29.);
    float mist=soft(v,3.4)*(.25+.48*n);
    float cut=pulse(.0,.18,.82,1.,data.x)*(1.-smoothstep(.62,1.,abs(p.y)));
    float f=cut*data.z*nearFade*(.09+.65*smoothstep(.39,.74,n))*1.32;
    vec3 pearl=mix(vec3(1.,.79,.58),mix(vec3(.8,.92,1.),ice,.19),smoothstep(.0,1.6,tint.z));
    float opacity=(hair+.64*mist)*f*mix(.56,.8,tint.y);
    emitFX((pearl*hair+vec3(.55,.65,.8)*mist)*f*mix(.48,1.19,tint.y),opacity);
  `, 20, false, windCrestSeeds).scale.setScalar(STELLAR.windScale);
		const windStreakSeeds = randomValues(720, rand).slice(0, 480);
		layer("WindStreaks", windStart, windEnd, 120, wind + `
    float fullSpan=39.+45.*seed.w;
    float span=fullSpan*(.14+.86*trail);
    float pathLength=1.07*${STELLAR.windRadius}.0+fullSpan;
    float progress=fract(seed.x+travel*speed/pathLength);
    float head=pathLength*progress;
    float d=max(source,head-(1.-u)*span);
    if(head>tip+span||head<=source){gl_Position=vec4(2.,2.,2.,1.);return;}
    float b=i*2.39996+seed.z*.21+.0019*d+.055*sin(phase+drift*1.68);
    vec3 dir=vec3(cos(b),0.,sin(b));
    float y=1.4+seed.y*10.1+d*(.01+.047*seed.x)+sin(d*.035+phase-drift*2.4);
    vec3 pos=dir*d*spread+vec3(0.,y,0.);
    ${windView}
    float bend=d*.0019;
    vec3 axis=vec3(dir.x-dir.z*bend,(.01+.047*seed.x+.035*cos(d*.035+phase-drift*2.4))/spread,dir.z+dir.x*bend);
    float width=(.29+1.21*sq(seed.w))*sin(pi*u);
    face(pos,normalXY(pos,axis)*p.y*width);
    float alpha=gain*view*(1.-smoothstep(.84,1.,progress))*smoothstep(source,source+22.,d)*(1.-smoothstep(mix(source,tip,.82),tip,d));
    data=vec4(u,alpha,progress,seed.y);
  `, `
    if(tint.x<=19.)discard;
    float v=p.y+.19*sin(data.x*6.+rnd.x*7.);
    float m=data.y*pulse(.0,.53,.82,1.,data.x)*(.29+.61*rnd.z)*smoothstep(19.,55.,tint.x);
    float streak=soft(v,4.8)+.43*soft(v-.54,13.);
    vec3 col=mix(vec3(1.,.84,.62),vec3(.68,.89,1.),smoothstep(.0,1.33,tint.z));
    float stroke=m*streak*(1.-smoothstep(.7,1.,abs(p.y)))*1.18;
    emitFX(col*stroke*mix(.66,1.,tint.y),stroke*.59);
  `, 10, false, windStreakSeeds).scale.setScalar(STELLAR.windScale);
		for (const { mesh } of layers) {
			mesh.updateMatrix();
			mesh.matrixAutoUpdate = false;
		}
		let previousAperture = 1;
		function seek(seconds) {
			if (disposed || !Number.isFinite(seconds)) return;
			elapsed = three.MathUtils.clamp(seconds, 0, duration);
			uniforms.t.value = elapsed;
			sampleWind(elapsed);
			const ramp = three.MathUtils.clamp((elapsed - .44) / 4.16, 0, 1);
			const active = Math.min(uniforms.starLimit.value, Math.min(6, 1 + Math.floor(elapsed / .068)) + Math.floor((uniforms.starLimit.value - 5) * ramp * ramp));
			dust.geometry.instanceCount = tails.geometry.instanceCount = crosses.geometry.instanceCount = active;
			uniforms.ribbonTime.value = elapsed * 3;
			uniforms.absorbTime.value = uniforms.ribbonTime.value * 3;
			const close = three.MathUtils.clamp((elapsed - castClose + .205) / .205, 0, 1);
			const aperture = 1 - close * close;
			if (aperture !== previousAperture) {
				for (const mesh of gathering) {
					mesh.scale.setScalar(aperture);
					mesh.updateMatrix();
				}
				previousAperture = aperture;
			}
			group.visible = elapsed < duration;
			for (const { mesh, start, end } of layers) mesh.visible = elapsed >= start && elapsed < end;
		}
		function setOptions(patch) {
			if (disposed) return;
			settings = normalizeStellarOptions({
				...settings,
				...patch
			});
			group.scale.setScalar(settings.size);
			uniforms.fire.value.set(settings.color).convertLinearToSRGB();
			uniforms.ice.value.set(settings.secondaryColor).convertLinearToSRGB();
			uniforms.power.value = settings.detail;
			uniforms.spread.value = settings.spread;
			uniforms.starLimit.value = Math.round(stars * settings.density);
			for (const { mesh, particles, count } of layers) if (particles) mesh.geometry.instanceCount = Math.round(count * settings.density);
			seek(elapsed);
		}
		setOptions({});
		return {
			group,
			duration,
			lifecycle,
			seek,
			setOptions,
			async prewarm(renderer, camera, scene) {
				if (disposed) return;
				renderer.initTexture(sharedField);
				await renderer.compileAsync(group, camera, scene);
			},
			get settings() {
				return settings;
			},
			get elapsed() {
				return elapsed;
			},
			get particleCount() {
				return Math.round(STELLAR.maxParticles * settings.density);
			},
			get finished() {
				return disposed || elapsed >= duration;
			},
			get phase() {
				return this.finished ? "finished" : elapsed < 5 ? "starting" : elapsed >= duration - lifecycle.end ? "ending" : "active";
			},
			update(delta) {
				if (!this.finished && delta > 0 && Number.isFinite(delta)) seek(elapsed + delta * settings.speed);
			},
			reset() {
				seek(0);
			},
			dispose() {
				if (disposed) return;
				disposed = true;
				group.visible = false;
				group.removeFromParent();
				for (const { mesh } of layers) {
					mesh.geometry.dispose();
					mesh.material.dispose();
				}
				group.clear();
				if (--users === 0) {
					sharedField.dispose();
					sharedField = null;
				}
			}
		};
	}

//#endregion
exports.createStellarExplosionEffect = createStellarExplosionEffect;
return exports;
}
