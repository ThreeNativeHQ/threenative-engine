// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (electric-arrow-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	function electricArrowTip(size) {
		return 1.7 * size;
	}
	function createElectricArrowEffect(T, spec, options = {}) {
		const group = new T.Group();
		group.name = spec.id;
		const lifecycle = {
			start: spec.lifecycle?.start ?? 1.2,
			end: spec.lifecycle?.end ?? 1.4
		};
		let settings, time = 0, ending = -1, impact = false, disposed = false, travelSpeed = 0, count = 0;
		let sourceLocked = false;
		let variationSeed = three.random() * 4294967296 >>> 0;
		const noise = (key, salt = 0) => {
			let x = (variationSeed ^ spec.seed ^ Math.imul(key + 1, 2654435761) ^ Math.imul(salt + 1, 2246822507)) >>> 0;
			x = Math.imul(x ^ x >>> 16, 2146121005);
			x = Math.imul(x ^ x >>> 15, 2221713035);
			return ((x ^ x >>> 16) >>> 0) / 4294967296;
		};
		const direction = new T.Vector3(1, 0, 0), axis = new T.Vector3(1, 0, 0);
		const sourceWorld = new T.Matrix4(), inverse = new T.Matrix4(), scratch = new T.Vector3();
		const geometries = /* @__PURE__ */ new Set(), materials = /* @__PURE__ */ new Set();
		const u = {
			uTime: { value: 0 },
			uCharge: { value: 0 },
			uEnd: { value: -1 },
			uImpact: { value: 0 },
			uFlight: { value: 0 },
			uSize: { value: 1 },
			uDetail: { value: 1 },
			uColor: { value: new T.Color(spec.color) }
		};
		const common = `uniform float uTime,uCharge,uEnd,uImpact,uFlight,uSize,uDetail;uniform vec3 uColor;
    float hash(float n){return fract(sin(n*127.1+311.7)*43758.5453);}
    float fade(){return uEnd<0.0?1.0:1.0-smoothstep(0.0,uImpact>.5?.10:1.0,uEnd);}
    float charged(){return smoothstep(0.0,.2,uCharge);}
    // Fivefold instantaneous discharge energy, draining within 90ms; no range change.
    float contactPunch(float age){return 1.0+4.0*(1.0-smoothstep(.012,.09,max(0.0,age)));}
    const float PI=3.14159265359;`;
		const output = "\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n";
		function material(vertex, fragment, extra = {}, additive = true) {
			const m = new T.ShaderMaterial({
				uniforms: {
					...u,
					...extra
				},
				vertexShader: common + vertex,
				fragmentShader: common + fragment,
				transparent: true,
				depthWrite: false,
				depthTest: true,
				side: T.DoubleSide,
				forceSinglePass: true,
				blending: additive ? T.AdditiveBlending : T.NormalBlending,
				toneMapped: false
			});
			materials.add(m);
			return m;
		}
		function mesh(name, g, m, order = 2) {
			geometries.add(g);
			const o = new T.Mesh(g, m);
			o.name = name;
			o.renderOrder = order;
			o.frustumCulled = false;
			group.add(o);
			return o;
		}
		function arrowGeometry() {
			const p = [], idx = [], layers = [];
			const rings = [
				[-1.7, 0],
				[-1.48, .045],
				[.4, .055],
				[1.18, .09],
				[1.7, 0]
			];
			rings.forEach(([x, r]) => {
				for (let j = 0; j < 4; j++) {
					const a = j * Math.PI / 2 + Math.PI / 4;
					p.push(x, Math.cos(a) * r, Math.sin(a) * r);
				}
			});
			layers.push(...Array(p.length / 3).fill(0));
			for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < 4; j++) {
				const a = i * 4 + j, b = i * 4 + (j + 1) % 4;
				idx.push(a, b, a + 4, b, b + 4, a + 4);
			}
			for (let j = 0; j < 4; j++) {
				const a = j * Math.PI / 2 + Math.PI / 4, c = Math.cos(a), s = Math.sin(a), n = p.length / 3;
				const outline = [
					[.18, .49],
					[.6, .46],
					[1.6, .055],
					[.89, .21],
					[.46, .24]
				];
				for (const side of [-1, 1]) for (const [x, r] of outline) {
					const w = (.035 + .055 * Math.min(1, r / .3)) * side;
					p.push(x, c * r - s * w, s * r + c * w);
					layers.push(1);
				}
				for (let k = 1; k < 4; k++) idx.push(n, n + k + 1, n + k, n + 5, n + 5 + k, n + 6 + k);
				for (let k = 0; k < 5; k++) {
					const b = (k + 1) % 5;
					idx.push(n + k, n + b, n + k + 5, n + b, n + b + 5, n + k + 5);
				}
			}
			for (let j = 0; j < 4; j++) {
				const a = j * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), n = p.length / 3;
				p.push(-1.62, c * .06, s * .06, -1.48, c * .18, s * .18, -.92, c * .06, s * .06, -1.45, c * .06 - s * .035, s * .06 + c * .035);
				layers.push(1, 1, 1, 1);
				idx.push(n, n + 1, n + 3, n + 1, n + 2, n + 3, n + 2, n, n + 3, n, n + 2, n + 1);
			}
			const g = new T.BufferGeometry();
			g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
			g.setAttribute("aBlade", new T.Float32BufferAttribute(layers, 1));
			g.setIndex(idx);
			const flat = g.toNonIndexed();
			g.dispose();
			flat.computeVertexNormals();
			return flat;
		}
		const bodyVertex = `attribute float aBlade;varying float vBlade;varying vec3 vN,vV,vP;
    void main(){vec3 p=position*uSize;p.yz*=mix(.06,1.0,smoothstep(.05,.78,uCharge));
    vBlade=aBlade;vP=position;vec4 mv=modelViewMatrix*vec4(p,1);vN=normalize(normalMatrix*normal);vV=-mv.xyz;gl_Position=projectionMatrix*mv;}`;
		const bodyFragment = `varying float vBlade;varying vec3 vN,vV,vP;
    void main(){float rim=pow(1.0-abs(dot(normalize(vN),normalize(vV))),1.4);
    float reveal=smoothstep(-.2,.15,uCharge*3.8-(vP.x+1.7));float stripe=pow(.5+.5*sin(vP.x*24.0-uTime*15.0),14.0);
    float a=reveal*charged()*fade();
    // Contact erodes the arrow from tip to tail instead of fading a solid card.
    if(uImpact>.5){float age=max(0.0,uEnd)*${lifecycle.end.toFixed(4)};float cell=hash(floor(vP.x*23.0)+floor(atan(vP.z,vP.y)*5.0)*37.0);
      a*=1.0-smoothstep(.03,.10,age+(vP.x+1.7)*.010+cell*.015);}
    if(a<.003)discard;
    float head=smoothstep(.35,.62,vP.x),center=exp(-length(vP.yz)*26.0);
    float tip=smoothstep(1.08,1.7,vP.x),ridge=pow(rim,2.0);
    float tension=smoothstep(.86,1.0,uCharge)*.14;
    vec3 gold=uColor*(.48+.30*abs(normalize(vN).y));
    float hot=clamp((1.0-vBlade)*.90+center*.45+tip*.65+ridge*.22+stripe*.04+tension*tip,0.0,.95);
    vec3 col=mix(gold,vec3(1.0,.99,.88),hot);
    gl_FragColor=vec4(col,a*.94);${output}}`;
		mesh("projectile-core", arrowGeometry(), material(bodyVertex, bodyFragment, {}, false));
		const hg = new T.BufferGeometry(), hp = [], hu = [], hi = [];
		for (let k = 0; k < 3; k++) {
			const a = k * Math.PI / 3, c = Math.cos(a), s = Math.sin(a), n = hp.length / 3;
			hp.push(-2, -c * .95, -s * .95, 1.9, -c * .95, -s * .95, 1.9, c * .95, s * .95, -2, c * .95, s * .95);
			hu.push(0, 0, 1, 0, 1, 1, 0, 1);
			hi.push(n, n + 1, n + 2, n, n + 2, n + 3);
		}
		hg.setAttribute("position", new T.Float32BufferAttribute(hp, 3));
		hg.setAttribute("uv", new T.Float32BufferAttribute(hu, 2));
		hg.setIndex(hi);
		mesh("electric-arrow-halo", hg, material(`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position*uSize,1);}`, `varying vec2 vUv;void main(){float x=vUv.x,y=abs(vUv.y*2.0-1.0);float head=exp(-pow((x-.76)*7.0,2.0));float w=.08+head*.25;
    float core=exp(-pow(y/w,2.0)*3.0),halo=exp(-pow(y/(w+.25),2.0)*4.0);float taper=pow(max(0.0,sin(x*PI)),.6);
    float pulse=.94+.06*sin(uTime*13.0+x*8.0);float a=(core*.20+halo*.11)*taper*charged()*fade()*pulse*min(uDetail,1.5);
    if(a<.002)discard;gl_FragColor=vec4(uColor,a);${output}}`), 3);
		function pool(channels, forks, segments, rings = 0) {
			const paths = [], indices = [];
			let vertices = 0;
			for (let i = 0; i < channels * 2 * (forks + 1) + rings; i++) {
				const n = i >= channels * 2 * (forks + 1) ? 64 : segments;
				paths.push({
					offset: vertices,
					segments: n,
					points: new Float32Array((n + 1) * 3)
				});
				for (let j = 0; j < n; j++) {
					const a = vertices + j * 2;
					indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
				}
				vertices += (n + 1) * 2;
			}
			const geometry = new T.BufferGeometry();
			for (const [name, n] of [
				["position", 3],
				["aTangent", 3],
				["aWidth", 1],
				["aEvent", 4],
				["uv", 2]
			]) geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(vertices * n), n).setUsage(T.DynamicDrawUsage));
			geometry.setIndex(indices);
			const cache = new Float64Array(channels * 2);
			cache.fill(NaN);
			return {
				geometry,
				paths,
				channels,
				forks,
				cache,
				mode: -1,
				seed: -1,
				dirty: false
			};
		}
		const ribbonVertex = `attribute vec3 aTangent;attribute float aWidth;attribute vec4 aEvent;
    uniform float uClock,uCutoff,uAttack;varying float vF,vAcross,vEnergy,vRing,vAge;
    void main(){vF=uv.x;vAcross=uv.y;vRing=step(1.5,aEvent.w);vec3 p=position;
      float age=uClock-aEvent.x,life=max(.001,aEvent.y);vAge=age;
      float growth=smoothstep(0.0,uAttack,age);
      float live=smoothstep(0.0,.005,age)*pow(max(0.0,1.0-max(0.0,age)/life),.48);
      float ember=.10*exp(-max(0.0,age-life)*70.0)*step(life,age)*step(age,life+.04);
      vEnergy=(live+ember)*aEvent.z*smoothstep(vF-.07,vF+.015,growth);
      if(uCutoff>=0.0&&aEvent.x>uCutoff)vEnergy=0.0;
      if(vRing>.5){float t=max(0.0,age);p*=1.0-exp(-t*11.0);vEnergy=smoothstep(0.0,.025,age)*(1.0-smoothstep(.22,1.15,age))*aEvent.z;}
      vec4 mv=modelViewMatrix*vec4(p*uSize,1);vec2 tangent=(modelViewMatrix*vec4(aTangent,0)).xy;
      vec2 n=normalize(vec2(-tangent.y,tangent.x)+vec2(.00001,0));mv.xy+=n*uv.y*aWidth*uSize;
      gl_Position=projectionMatrix*mv;}`;
		function dischargeMaterial(clock, kind) {
			return material(ribbonVertex, `uniform float uClock;varying float vF,vAcross,vEnergy,vRing,vAge;
      void main(){float core=exp(-abs(vAcross)*mix(7.0,20.0,vRing)),halo=pow(max(0.0,1.0-abs(vAcross)),3.0);
      float energy=vEnergy*${kind === "impact" ? "mix(contactPunch(uClock),1.0,vRing)" : kind === "trail" ? "smoothstep(.55,1.0,uCharge)*fade()*uFlight" : "charged()*fade()"};
      float band=1.0;
      if(vRing>.5){float sector=floor(vF*23.0),edge=fract(vF*23.0);
        float breakTime=.19+hash(sector+7.0)*.48;
        band=(.46+.20*sin(vF*PI*18.0-uTime*5.0))*(1.0-smoothstep(breakTime,breakTime+.20,vAge));
        band*=mix(1.0,smoothstep(.02,.12,edge)*(1.0-smoothstep(.82,.98,edge)),smoothstep(.12,.42,vAge));}
    float a=(core*.95+halo*.32)*energy*band*min(1.35,.65+uDetail*.35);
      if(a<.002)discard;vec3 color=mix(uColor,vec3(1.0,.99,.87),core*(vRing>.5?.20:.82));
      gl_FragColor=vec4(color,a);${output}}`, {
				uClock: clock,
				uAttack: { value: kind === "impact" ? .012 : .024 },
				uCutoff: kind === "impact" ? { value: -1 } : stopClock
			});
		}
		const arrowClock = { value: 0 }, impactClock = { value: 0 }, stopClock = { value: -1 };
		const arcPool = pool(4, 3, 32), trailPool = pool(3, 0, 16), blastPool = pool(8, 3, 32, 2);
		mesh("electric-arrow-arcs", arcPool.geometry, dischargeMaterial(arrowClock, "arrow"), 4);
		const startPoint = /* @__PURE__ */ new Float64Array(3), endPoint = /* @__PURE__ */ new Float64Array(3);
		function fracture(path, start, end, key, amplitude, limit = 0) {
			const p = path.points, n = path.segments;
			for (let c = 0; c < 3; c++) {
				p[c] = start[c];
				p[n * 3 + c] = end[c];
			}
			for (let stride = n; stride > 1; stride /= 2) {
				const half = stride / 2, amp = amplitude * Math.pow(stride / n, .72);
				for (let i = half; i < n; i += stride) for (let c = 0; c < 3; c++) p[i * 3 + c] = (p[(i - half) * 3 + c] + p[(i + half) * 3 + c]) * .5 + (noise(key, i * 3 + c) - .5) * 2 * amp * (c === 0 ? .55 : 1);
			}
			for (let i = 0; i <= n; i++) {
				const j = i * 3;
				if (limit) {
					const r = Math.hypot(p[j], p[j + 1], p[j + 2]);
					if (r > limit) for (let c = 0; c < 3; c++) p[j + c] *= limit / r;
				} else {
					p[j] = T.MathUtils.clamp(p[j], -4.2, 1.72);
					const r = Math.hypot(p[j + 1], p[j + 2]);
					if (r > 1.35) {
						p[j + 1] *= 1.35 / r;
						p[j + 2] *= 1.35 / r;
					}
				}
			}
		}
		function uploadPath(batch, index, birth, life, power, width, kind = 0) {
			const path = batch.paths[index], p = path.points, n = path.segments, a = batch.geometry.attributes;
			for (let i = 0; i <= n; i++) {
				const before = Math.max(0, i - 1) * 3, after = Math.min(n, i + 1) * 3;
				const tx = p[after] - p[before], ty = p[after + 1] - p[before + 1], tz = p[after + 2] - p[before + 2], inv = 1 / (Math.hypot(tx, ty, tz) || 1);
				for (let side = 0; side < 2; side++) {
					const v = path.offset + i * 2 + side;
					a.position.setXYZ(v, p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
					a.aTangent.setXYZ(v, tx * inv, ty * inv, tz * inv);
					a.aWidth.setX(v, width * (kind === 2 ? 1 : 1 - i / n * .82));
					a.uv.setXY(v, i / n, side ? 1 : -1);
					a.aEvent.setXYZW(v, birth, life, power, kind);
				}
			}
			batch.dirty = true;
		}
		function generateEvent(batch, channel, event, bank, birth, mode) {
			const isBlast = batch === blastPool, isTrail = batch === trailPool;
			const family = isBlast ? 1e4 : isTrail ? 2e4 : 0, key = family + channel * 701 + event * 47;
			const routeEvent = event > 0 && event % 2 === 1 && noise(key, 99) < .5 ? event - 1 : event;
			const route = family + channel * 701 + routeEvent * 47, first = (channel * 2 + bank) * (batch.forks + 1);
			const life = .09 + noise(key, 1) * .05;
			const angle = isBlast ? noise(432, 2) * Math.PI * 2 + [
				0,
				.85,
				2.7,
				4.15
			][channel % 4] + (noise(route, 2) - .5) * .68 : noise(route, 2) * Math.PI * 2;
			const charge = Math.min(1, Math.max(0, birth) / lifecycle.start);
			let power = 1.05 + noise(key, 5) * .4, width = .235, amplitude = .4;
			if (isBlast) {
				const secondary = channel >= 4;
				const z = secondary ? (noise(route, 3) - .5) * .18 : .15 + noise(route, 3) * .68, r = Math.sqrt(1 - z * z), reach = secondary ? 1.6 + noise(route, 4) * 1.25 : 2.45 + noise(route, 4) * .8;
				startPoint.fill(0);
				endPoint[0] = z * reach;
				endPoint[1] = Math.cos(angle) * r * reach;
				endPoint[2] = Math.sin(angle) * r * reach;
				amplitude = secondary ? .28 : .52;
				width = secondary ? .11 : .25;
				power *= secondary ? Math.max(0, 1 - Math.max(0, birth - .22) / .55) * .42 : birth < .45 ? 1.12 : 0;
			} else if (isTrail) {
				startPoint[0] = -1.2;
				startPoint[1] = Math.cos(angle) * .06;
				startPoint[2] = Math.sin(angle) * .06;
				endPoint[0] = -2 - noise(route, 4) * 2.1;
				endPoint[1] = Math.cos(angle + .6) * .36;
				endPoint[2] = Math.sin(angle + .6) * .36;
				amplitude = .16;
				width = .095;
				power *= .58;
			} else {
				const tight = 1 - .72 * T.MathUtils.smoothstep(charge, .875, 1), radius = (.38 + noise(route, 3) * .65) * tight;
				startPoint[0] = charge < .3 ? -1.7 : -1.6 + noise(route, 6) * .9;
				startPoint[1] = Math.cos(angle) * (charge < .3 ? .88 : radius);
				startPoint[2] = Math.sin(angle) * (charge < .3 ? .88 : radius);
				endPoint[0] = charge < .3 ? -.55 + charge * 3 : .9 + noise(route, 7) * .72;
				endPoint[1] = Math.cos(angle + noise(route, 8) * 2) * .1;
				endPoint[2] = Math.sin(angle + noise(route, 8) * 2) * .1;
				amplitude = (.36 + noise(route, 10) * .38) * tight;
				power *= charge < .25 ? channel < 2 ? .65 : 0 : charge < .5 ? channel < 3 ? .85 : 0 : 1;
				if (mode === 1) {
					startPoint[0] -= .85;
					startPoint[1] *= 1.25;
					startPoint[2] *= 1.25;
					amplitude = .34 + noise(route, 10) * .2;
				}
			}
			if (event < 0 || birth < 0) power = 0;
			const main = batch.paths[first];
			fracture(main, startPoint, endPoint, route, amplitude, isBlast ? 3.25 : 0);
			uploadPath(batch, first, birth, life, power, width);
			for (let branch = 1; branch <= batch.forks; branch++) {
				const bkey = route + branch * 151, root = 5 + Math.floor(noise(bkey, 12) * 19), j = root * 3;
				for (let c = 0; c < 3; c++) startPoint[c] = main.points[j + c];
				const a = noise(bkey, 13) * Math.PI * 2, reach = (isBlast ? .6 : .3) + noise(bkey, 14) * (isBlast ? .8 : .66);
				endPoint[0] = startPoint[0] + (isBlast ? (noise(bkey, 15) - .25) * reach : mode === 1 ? -.3 - reach * .6 : .16 + noise(bkey, 15) * .45);
				endPoint[1] = startPoint[1] + Math.cos(a) * reach;
				endPoint[2] = startPoint[2] + Math.sin(a) * reach;
				if (!isBlast && charge > .86 && mode === 0) {
					endPoint[1] *= .65;
					endPoint[2] *= .65;
				}
				fracture(batch.paths[first + branch], startPoint, endPoint, bkey, .14 + reach * .16, isBlast ? 3.25 : 0);
				const strength = noise(key, 30 + branch) < .18 ? 0 : power * (.38 + noise(bkey, 31) * .3);
				uploadPath(batch, first + branch, birth + root / main.segments * (isBlast ? .012 : .024), life * .65, strength, width * .5, 1);
			}
		}
		function syncPool(batch, clock, mode = 0) {
			const period = batch === blastPool ? .15 : batch === trailPool ? .16 : .145;
			if (batch.seed !== variationSeed || batch.mode !== mode) {
				batch.cache.fill(NaN);
				batch.seed = variationSeed;
				batch.mode = mode;
			}
			for (let c = 0; c < batch.channels; c++) {
				const offset = batch === blastPool ? c < 4 ? c * .002 : .035 + (c - 4) * .022 : c * period / batch.channels;
				const current = Math.floor((clock - offset + 1e-9) / period);
				for (let bank = 0; bank < 2; bank++) {
					const event = current - bank, index = c * 2 + bank;
					if (batch.cache[index] === event) continue;
					batch.cache[index] = event;
					const birth = event * period + offset + (batch === blastPool && event === 0 && c < 4 ? 0 : noise(c + event * 47, batch === blastPool ? 700 : 300) * .012);
					generateEvent(batch, c, event, bank, birth, mode);
				}
			}
			if (batch.dirty) {
				for (const attr of Object.values(batch.geometry.attributes)) attr.needsUpdate = true;
				batch.dirty = false;
			}
		}
		const sigil = mesh("electric-arrow-sigil", new T.PlaneGeometry(2.6, 2.6), material(`varying vec2 vUv;void main(){vUv=uv*2.0-1.0;gl_Position=projectionMatrix*modelViewMatrix*vec4(position*uSize,1);}`, `varying vec2 vUv;float line(float d,float w){return 1.0-smoothstep(w,w+max(fwidth(d),.001),abs(d));}
    void main(){float r=length(vUv),a=atan(vUv.y,vUv.x)+uTime*.23;float rings=line(r-.89,.004)+line(r-.82,.002)+line(r-.57,.003);
    float sector=fract(a/(2.0*PI)*20.0),x=(sector-.5)*2.0,y=(r-.7)/.08;
    float rune=max(line(x,.085)*step(abs(y),.8),line(y-x*.65,.10)*step(abs(x),.65))*step(abs(y),1.0);
    float ticks=line(sin(a*32.0),.12)*step(.91,r)*step(r,.95);
    float t=max(0.0,uTime-${lifecycle.start.toFixed(4)});float alive=charged()*(1.0-smoothstep(0.0,.42,t))*fade();
    float spokes=line(sin(a*6.0),.03)*step(.3,r)*step(r,.52);float bloom=exp(-pow((r-.87)*25.0,2.0))*.21+exp(-r*r*5.0)*.10;
    float focus=mix(1.0,.43,smoothstep(.25,.9,uCharge));
    float alpha=(rings*.9+rune*.8+ticks*.7+spokes*.4+bloom)*alive*focus; if(r>1.0||alpha<.003)discard;gl_FragColor=vec4(uColor,alpha*min(uDetail,1.4));${output}}`), 1);
		sigil.rotation.y = Math.PI / 2;
		mesh("projectile-trails", trailPool.geometry, dischargeMaterial(arrowClock, "trail"), 3);
		for (let k = 0; k < 2; k++) {
			const index = blastPool.paths.length - 2 + k, path = blastPool.paths[index], r = 3.25 - k * .45;
			for (let i = 0; i <= path.segments; i++) {
				const a = i / path.segments * Math.PI * 2, j = i * 3;
				path.points[j] = k ? Math.sin(a) * r * .58 : 0;
				path.points[j + 1] = Math.cos(a) * r;
				path.points[j + 2] = Math.sin(a) * r * (k ? .82 : 1);
			}
			uploadPath(blastPool, index, .08 + k * .1, 1.1, .44, .13, 2);
		}
		const hitMesh = mesh("lifecycle-impact", blastPool.geometry, dischargeMaterial(impactClock, "impact"), 4);
		const glow = mesh("lifecycle-contact-glow", new T.PlaneGeometry(2, 2), material(`varying vec2 vUv;void main(){vUv=uv*2.0-1.0;vec4 center=modelViewMatrix*vec4(0,0,0,1);center.xy+=position.xy*uSize*(.65+(1.0-exp(-max(uEnd,0.0)*14.0))*1.9);gl_Position=projectionMatrix*center;}`, `varying vec2 vUv;void main(){float t=uEnd*${lifecycle.end.toFixed(4)},r=length(vUv),a=atan(vUv.y,vUv.x);
    float hot=exp(-r*r*55.0)*exp(-t*27.0);
    float horizontal=exp(-abs(vUv.y)*90.0)*exp(-abs(vUv.x)*5.0);
    float vertical=exp(-abs(vUv.x)*120.0)*exp(-abs(vUv.y)*9.0);
    float rays=(horizontal+vertical*.45)*exp(-t*24.0);
    float cloud=exp(-r*r*12.0)*exp(-t*7.0);
    // The brief contact peak yields to the lightning web and two shock rings.
    float alpha=((hot*1.15+rays*.85)*contactPunch(t)+cloud*.24)*(1.0-smoothstep(.72,1.0,r));
    if(alpha<.003)discard;gl_FragColor=vec4(mix(uColor,vec3(1.0,.99,.86),clamp(hot*1.3+rays,0.0,.95)),alpha);${output}}`), 5);
		const base = new T.PlaneGeometry(1, 1), pg = new T.InstancedBufferGeometry();
		pg.setIndex(base.index.clone());
		for (const key of Object.keys(base.attributes)) pg.setAttribute(key, base.attributes[key].clone());
		base.dispose();
		const seeds = new Float32Array(spec.maxParticles * 4);
		let seed = spec.seed;
		const random = () => {
			seed = seed * 1664525 + 1013904223 >>> 0;
			return seed / 4294967296;
		};
		for (let i = 0; i < seeds.length; i++) seeds[i] = random();
		pg.setAttribute("aSeed", new T.InstancedBufferAttribute(seeds, 4));
		const particles = mesh("electric-arrow-particles", pg, material(`attribute vec4 aSeed;uniform vec3 uContact;varying vec2 vUv;varying float vFade;
    void main(){vUv=uv*2.0-1.0;float a=aSeed.x*PI*2.0,z=aSeed.y*2.0-1.0;vec3 dir=vec3(z,sqrt(1.0-z*z)*cos(a),sqrt(1.0-z*z)*sin(a));vec3 p;
    if(uImpact>.5){float age=max(0.0,uEnd)*${lifecycle.end.toFixed(4)};float t=max(0.0,age-aSeed.w*.14);p=uContact+dir*(.1+(1.0-exp(-t*3.0))*(2.2+aSeed.z*.8))*uSize;p.y-=t*t*.16*uSize;vFade=smoothstep(0.0,.04,t)*(1.0-smoothstep(.30+aSeed.z*.3,1.35,t));}
    else{float f=fract(aSeed.z+uTime*.5);p=vec3(-2.2+f*3.6,dir.y,dir.z)*(1.0-f*.65)*uSize;vFade=sin(f*PI)*charged()*fade()*.6;}
    vec4 mv=modelViewMatrix*vec4(p,1);mv.xy+=position.xy*(.017+aSeed.w*.027)*uSize;gl_Position=projectionMatrix*mv;}`, `varying vec2 vUv;varying float vFade;void main(){float d=abs(vUv.x)+abs(vUv.y);float a=(1.0-smoothstep(.4,1.0,d))*vFade;if(a<.003)discard;gl_FragColor=vec4(mix(uColor,vec3(1),.35),a);${output}}`, { uContact: { value: new T.Vector3() } }), 4);
		function phase() {
			return disposed || ending >= 0 && time - ending >= lifecycle.end - 1e-9 ? "finished" : ending >= 0 ? "ending" : time >= lifecycle.start - 1e-9 ? "active" : "starting";
		}
		function sync() {
			u.uTime.value = time;
			u.uCharge.value = Math.min(1, (ending < 0 ? time : ending) / lifecycle.start);
			u.uEnd.value = ending < 0 ? -1 : (time - ending) / lifecycle.end;
			u.uImpact.value = impact ? 1 : 0;
			u.uFlight.value = travelSpeed > 0 ? 1 : 0;
			arrowClock.value = time;
			impactClock.value = Math.max(0, time - ending);
			stopClock.value = ending;
			const lastEventTime = ending < 0 ? time : ending;
			syncPool(arcPool, lastEventTime, travelSpeed > 0 ? 1 : 0);
			syncPool(trailPool, lastEventTime);
			if (impact) syncPool(blastPool, Math.min(.7, time - ending));
			group.visible = phase() !== "finished";
			hitMesh.visible = impact && phase() === "ending";
			glow.visible = hitMesh.visible && u.uEnd.value < .65;
			sigil.visible = time < lifecycle.start + .42 && phase() !== "finished";
			if (sourceLocked) {
				group.updateWorldMatrix(true, false);
				inverse.copy(group.matrixWorld).invert();
				sigil.matrix.multiplyMatrices(inverse, sourceWorld);
				sigil.matrix.decompose(sigil.position, sigil.quaternion, sigil.scale);
			} else {
				sigil.position.set(-1.7 * settings.size, 0, 0);
				sigil.rotation.set(0, Math.PI / 2, 0);
				sigil.scale.set(1, 1, 1);
			}
		}
		function setOptions(next = {}) {
			if (disposed) return;
			const previous = settings ?? {
				color: spec.color,
				size: 1,
				speed: 1,
				detail: 1,
				density: spec.defaultDensity ?? .5
			};
			settings = {
				...previous,
				...next
			};
			delete settings.quantity;
			delete settings.spread;
			delete settings.panelCount;
			for (const key of [
				"size",
				"speed",
				"detail",
				"density"
			]) {
				const min = key === "density" ? .125 : .25, max = key === "density" ? 1 : 2;
				settings[key] = T.MathUtils.clamp(Number.isFinite(settings[key]) ? settings[key] : previous[key], min, max);
			}
			if (!/^#[0-9a-f]{6}$/i.test(settings.color)) settings.color = spec.color;
			u.uColor.value.set(settings.color);
			u.uSize.value = settings.size;
			u.uDetail.value = settings.detail;
			count = Math.round(spec.maxParticles * settings.density);
			pg.instanceCount = count;
			sync();
		}
		function lockSource() {
			if (sourceLocked) return;
			group.updateWorldMatrix(true, true);
			sourceWorld.copy(sigil.matrixWorld);
			sourceLocked = true;
		}
		function update(dt) {
			if (disposed || phase() === "finished" || !Number.isFinite(dt) || dt < 0) return;
			if (ending < 0 && (travelSpeed > 0 || time + dt * settings.speed >= lifecycle.start)) lockSource();
			time += dt * settings.speed;
			if (ending < 0 && travelSpeed > 0) group.position.addScaledVector(direction, dt * travelSpeed);
			sync();
		}
		function stop() {
			if (disposed || ending >= 0) return;
			lockSource();
			ending = time;
			sync();
		}
		function hit(position, normal) {
			if (disposed || ending >= 0 || position && ![
				position.x,
				position.y,
				position.z
			].every(Number.isFinite)) return;
			lockSource();
			hitMesh.position.set(electricArrowTip(settings.size), 0, 0);
			if (position) {
				scratch.copy(position);
				if (group.parent) {
					group.parent.updateWorldMatrix(true, false);
					group.parent.worldToLocal(scratch);
				}
				const offset = hitMesh.position.clone().multiply(group.scale).applyQuaternion(group.quaternion);
				group.position.copy(scratch).sub(offset);
			}
			glow.position.copy(hitMesh.position);
			particles.material.uniforms.uContact.value.copy(hitMesh.position);
			group.updateWorldMatrix(true, false);
			inverse.copy(group.matrixWorld).invert();
			scratch.copy(normal ?? axis.clone().transformDirection(group.matrixWorld).negate());
			if (!Number.isFinite(scratch.lengthSq()) || scratch.lengthSq() < 1e-10) scratch.copy(axis).transformDirection(group.matrixWorld).negate();
			scratch.transformDirection(inverse);
			hitMesh.quaternion.setFromUnitVectors(axis, scratch);
			impact = true;
			stop();
		}
		function reset(replay = {}) {
			if (disposed) return;
			if (replay.variationSeed !== void 0 && (!Number.isInteger(replay.variationSeed) || replay.variationSeed < 0 || replay.variationSeed > 4294967295)) throw new RangeError("variationSeed must be an unsigned 32-bit integer");
			variationSeed = replay.variationSeed ?? variationSeed + 2654435769 >>> 0;
			time = 0;
			ending = -1;
			impact = false;
			sourceLocked = false;
			hitMesh.position.set(0, 0, 0);
			glow.position.set(0, 0, 0);
			hitMesh.quaternion.identity();
			sync();
		}
		function dispose() {
			if (disposed) return;
			disposed = true;
			group.visible = false;
			group.removeFromParent();
			for (const g of geometries) g.dispose();
			for (const m of materials) m.dispose();
			geometries.clear();
			materials.clear();
			group.clear();
		}
		setOptions(options);
		return {
			group,
			update,
			setOptions,
			hit,
			stop,
			reset,
			dispose,
			setEndpoints() {},
			setDirection(vector, speed = 4) {
				if (disposed || ending >= 0 || !vector || !Number.isFinite(vector.lengthSq()) || vector.lengthSq() === 0) return;
				direction.copy(vector).normalize();
				travelSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 0;
				group.quaternion.setFromUnitVectors(axis, direction);
			},
			get variationSeed() {
				return variationSeed;
			},
			get settings() {
				return { ...settings };
			},
			get elapsed() {
				return time;
			},
			get phase() {
				return phase();
			},
			get finished() {
				return phase() === "finished";
			},
			get particleCount() {
				return count;
			},
			get lifecycle() {
				return { ...lifecycle };
			}
		};
	}

return createElectricArrowEffect;
}
