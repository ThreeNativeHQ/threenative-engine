// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (billowing-airburst-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	function buildBillowingAirburstEffect({ THREE, spec, cap, uniforms, animated, mesh, instanced, shader, output, variation }) {
		if (spec.id !== "billowing-airburst") return false;
		const emissiveGain = 3;
		const explosionLightGain = .5;
		let state = (spec.seed ?? 829648) >>> 0;
		const random = () => {
			state = Math.imul(state, 1664525) + 1013904223 >>> 0;
			return state / 4294967296;
		};
		const field = `
    float hash3(vec3 p){p=fract(p*.3183099+vec3(.11,.17,.23));p*=17.0;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
    float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
      return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z);}
    float billow(vec3 p){return noise3(p)*.65+noise3(p*2.07+7.3)*.25+noise3(p*4.11-3.1)*.10;}
    float flameHeat(float age,float pattern){
      return 1.0-smoothstep(.26,.59,age*1.4+(.5-pattern)*.24);
    }
    vec3 heatColor(vec3 base,float heat){
      vec3 ember=base*vec3(.60,.025,.012);
      vec3 flame=mix(ember,base*vec3(1.05,.13,.06),smoothstep(.18,.72,heat));
      return mix(flame,vec3(1.0,.16,.025),smoothstep(.86,1.18,heat));
    }
  `;
		const jetPaths = Array.from({ length: 6 }, () => new THREE.Vector4());
		const jetBends = Array.from({ length: 6 }, () => new THREE.Vector4());
		const burstOffset = new THREE.Vector3();
		const burstUniforms = {
			uJetPaths: { value: jetPaths },
			uJetBends: { value: jetBends },
			uBurstOffset: { value: burstOffset }
		};
		variation.reset = () => {
			let v = (variation.seed ^ spec.seed) >>> 0;
			const next = () => {
				v = Math.imul(v, 1664525) + 1013904223 >>> 0;
				return v / 4294967296;
			};
			for (let i = 0; i < 6; i++) {
				let x, y, z, accepted = false;
				for (let attempt = 0; attempt < 64 && !accepted; attempt++) {
					y = next() * 1.84 - .92;
					const a = next() * Math.PI * 2, r = Math.sqrt(1 - y * y);
					x = Math.cos(a) * r;
					z = Math.sin(a) * r;
					accepted = jetPaths.slice(0, i).every((d) => x * d.x + y * d.y + z * d.z < .78);
				}
				if (!accepted) {
					let best = Infinity;
					for (let k = 0; k < 192; k++) {
						const fy = 1 - 2 * (k + .5) / 192, fa = k * 2.399963, fr = Math.sqrt(1 - fy * fy);
						const fx = Math.cos(fa) * fr, fz = Math.sin(fa) * fr;
						let score = -1;
						for (let j = 0; j < i; j++) score = Math.max(score, fx * jetPaths[j].x + fy * jetPaths[j].y + fz * jetPaths[j].z);
						if (score < best) {
							best = score;
							x = fx;
							y = fy;
							z = fz;
						}
					}
				}
				jetPaths[i].set(x, y, z, 3.4 + next() * 1.2);
				jetBends[i].set((next() - .5) * .8, (next() - .5) * .65, next() * .035, .82 + next() * .3);
			}
			burstOffset.set(next() * 19, next() * 19, next() * 19);
		};
		variation.reset();
		const geometrySeed = (spec.seed ?? 829648) >>> 0;
		let template = buildBillowingAirburstEffect.geometryTemplate;
		if (!template || template.THREE !== THREE || template.seed !== geometrySeed) {
			template = {
				THREE,
				seed: geometrySeed,
				lobes: [],
				samples: [],
				states: []
			};
			buildBillowingAirburstEffect.geometryTemplate = template;
		}
		const glowSamples = [];
		function lobeGeometry(jets) {
			const slot = jets ? 1 : 0, cached = template.lobes[slot];
			if (cached) {
				glowSamples.push(...template.samples[slot]);
				state = template.states[slot];
				return cached.clone();
			}
			const sampleStart = glowSamples.length;
			const sphere = new THREE.SphereGeometry(1, jets ? 20 : 40, jets ? 14 : 28);
			const positions = [], normals = [], lobes = [], data = [], indices = [];
			const lobesPerJet = 24, total = jets ? 144 : 9;
			for (let i = 0; i < total; i++) {
				const jet = jets ? Math.floor(i / lobesPerJet) : -1, k = jets ? i % lobesPerJet : i;
				const a = i * 2.399963 + (random() - .5) * .35, z = 1 - 2 * (i + .5) / total;
				const radial = Math.sqrt(Math.max(0, 1 - z * z));
				const u = jets ? k / 23 : 0;
				const lobe = jets ? [
					u,
					(random() - .5) * .3,
					(random() - .5) * .3,
					k === 23 ? .33 : .17 + random() * .14
				] : i === 0 ? [
					0,
					0,
					0,
					1.14
				] : [
					Math.cos(a) * radial * .86,
					z * .72,
					Math.sin(a) * radial * .86,
					.72 + random() * .19
				];
				const seed = [
					random(),
					jet,
					u,
					random()
				];
				if (!jets || k % 3 === 0 || k === 23) glowSamples.push({
					lobe,
					data: seed
				});
				const offset = positions.length / 3;
				for (let v = 0; v < sphere.attributes.position.count; v++) {
					positions.push(sphere.attributes.position.array[v * 3], sphere.attributes.position.array[v * 3 + 1], sphere.attributes.position.array[v * 3 + 2]);
					normals.push(sphere.attributes.normal.array[v * 3], sphere.attributes.normal.array[v * 3 + 1], sphere.attributes.normal.array[v * 3 + 2]);
					lobes.push(...lobe);
					data.push(...seed);
				}
				for (const index of sphere.index.array) indices.push(offset + index);
			}
			const geometry = new THREE.BufferGeometry();
			for (const [name, array, size] of [
				[
					"position",
					positions,
					3
				],
				[
					"normal",
					normals,
					3
				],
				[
					"aLobe",
					lobes,
					4
				],
				[
					"aData",
					data,
					4
				]
			]) geometry.setAttribute(name, new THREE.Float32BufferAttribute(array, size));
			geometry.setIndex(indices);
			if (jets) geometry.userData.jetIndexCount = sphere.index.count * lobesPerJet;
			sphere.dispose();
			template.states[slot] = state;
			template.lobes[slot] = geometry.clone();
			template.samples[slot] = glowSamples.slice(sampleStart);
			return geometry;
		}
		const lobeMotion = `
    void lobeMotion(float t,out vec3 center,out float swell,out float age){
      age=t;
      if(aData.y>=0.0){
        vec4 path=uJetPaths[int(aData.y)],bend=uJetBends[int(aData.y)];
        float u=aData.z;age=max(0.0,t-.025-bend.z-u*.11);
        float travel=(1.0-exp(-max(0.0,t-.045)*6.5))*path.w;
        vec3 d=path.xyz,side=normalize(cross(d,vec3(.13,1.0,.07))),up=normalize(cross(side,d));
        center=d*(.65+travel*u);
        center+=side*(sin(u*3.141593)*bend.x+aLobe.y)+up*(sin(u*3.7)*bend.y+aLobe.z);
        float drift=max(0.0,t-.65);
        center+=side*(aData.x-.5)*drift*.32+up*(aData.w-.5)*drift*.22;
        center.y+=drift*(.12+.14*u);
        swell=(1.0-exp(-age*30.0))*(1.0+min(t,.8)*.36)*bend.w;
      }else{
        float launch=1.0-exp(-t*19.0);
        float c=cos(t*.23),s=sin(t*.23);
        center=vec3(c*aLobe.x+s*aLobe.z,aLobe.y,-s*aLobe.x+c*aLobe.z)*launch;
        center*=1.0+min(t,.65)*.27;
        center.y+=max(0.0,t-.55)*(.14+aData.w*.16);
        center+=normalize(aLobe.xyz+vec3(.001))*smoothstep(.8,2.0,t)*.23;
        swell=launch*(1.0+min(t,.6)*.22);
      }
    }
  `;
		const volumeVertex = `
    uniform float uTime,uDetail,uQuantity;
    attribute vec4 aLobe,aData;
    uniform vec4 uJetPaths[6],uJetBends[6];uniform vec3 uBurstOffset;
    varying vec3 vSurface,vNormal,vView;varying float vSeed,vJet,vAlong,vAge;
    ${field}
    ${lobeMotion}
    vec3 surface(vec3 p,float t){
      float turn=t*(.52+aData.w*.40),c=cos(turn),s=sin(turn);
      vec3 r=vec3(c*p.x+s*p.z,p.y,-s*p.x+c*p.z);
      float rolling=sin(r.x*3.1+t*.8+aData.x*6.0)*sin(r.y*3.4-t*.6+aData.w*5.0)*sin(r.z*2.6+t*.5);
      float broad=noise3(r*2.1+uBurstOffset+vec3(0,-t*.25,0));
      float curls=pow(.5+.5*sin(r.x*5.0+t*.55+aData.x*7.0)*cos(r.y*4.0-t*.45)*sin(r.z*4.5+t*.3),2.0);
      float shape=1.0+rolling*(.08+.045*uDetail)+(broad-.5)*.14+curls*(.13+.055*uDetail);
      return r*shape;
    }
    void main(){
      float t=uTime;vSeed=aData.x;vJet=aData.y;vAlong=aData.z;vAge=t;
      vec3 p=surface(position,t);
      vec3 tangent=normalize(cross(normal,abs(normal.y)>.98?vec3(1,0,0):vec3(0,1,0))),bitangent=cross(normal,tangent);
      vec3 dx=surface(normalize(position+tangent*.012),t)-p;
      vec3 dy=surface(normalize(position+bitangent*.012),t)-p;
      vec3 center;float swell,age;lobeMotion(t,center,swell,age);vAge=age;
      vec3 localNormal=normalize(cross(dx,dy));
      #if AIRBURST_JETS == 1
        vec3 d=uJetPaths[int(aData.y)].xyz;p=d*dot(p,d)*1.24+(p-d*dot(p,d));
        localNormal-=d*dot(localNormal,d)*(1.0-1.0/1.24);
      #else
        p*=vec3(1.08,.94,1.0);localNormal/=vec3(1.08,.94,1.0);
      #endif
      p=center+p*aLobe.w*swell;
      vSurface=p;vNormal=normalize(normalMatrix*normalize(localNormal));
      vec4 mv=modelViewMatrix*vec4(p*uSize,1.0);vView=mv.xyz;
      gl_Position=projectionMatrix*mv;
    }
  `;
		const volumeFragment = `
    uniform float uTime,uQuantity;uniform vec3 uColor,uBurstOffset;
    varying vec3 vSurface,vNormal,vView;varying float vSeed,vJet,vAlong,vAge;
    ${field}
    void main(){
      if(uTime<=0.0||uTime>=2.4)discard;
      #if AIRBURST_JETS == 1
        if(vJet>=uQuantity||vAge<=.001)discard;
      #endif
      float t=uTime;
      vec3 flow=vSurface*1.65+uBurstOffset+vec3(0,-t*.36,t*.12);
      float broad=billow(flow),fine=noise3(flow*3.0);
      float localTime=t-vSeed*.14-vAlong*.08;
      float erosion=smoothstep(.72,2.16,localTime);
      float matter=broad*.72+fine*.12+.22;
      float edge=matter-erosion;
      float coverage=smoothstep(-.035,.065,edge);
      coverage*=1.0-smoothstep(1.8,2.4,t);
      if(coverage<.48)discard;
      vec3 n=normalize(vNormal),view=normalize(-vView);
      vec3 light=normalize(mat3(viewMatrix)*vec3(-.45,.8,.45));
      float diffuse=max(0.0,dot(n,light));
      float rim=pow(1.0-max(0.0,dot(n,view)),1.65);
      float heatAge=t;
      #if AIRBURST_JETS == 1
        heatAge=t-vAlong*.157;
      #endif
      float burn=flameHeat(heatAge,broad);
      // Key lighting shapes cooler folds; it never multiplies white-hot emission.
      float hot=burn*(.78+(broad-.5)*1.0+rim*.17);
      float whiteHot=pow(smoothstep(.84,1.10,hot),2.2);
      vec3 soot=mix(vec3(.002,.0025,.004),vec3(.022,.025,.033),pow(diffuse,1.1));
      soot*=.80+broad*.30;
      // Compress emissive energy before the LDR output clips away the hot folds.
      vec3 warmSurface=heatColor(uColor,.24+hot*.52)*(.8+burn*1.6)*(.30+.70*diffuse)*${explosionLightGain.toFixed(1)};
      vec3 hotEmission=vec3(1.0,.46,.075)*(1.0+burn*${emissiveGain.toFixed(1)})*${explosionLightGain.toFixed(1)};
      vec3 thermalMix=vec3(whiteHot,whiteHot,pow(whiteHot,2.0));
      vec3 fire=mix(vec3(1.0)-exp(-warmSurface),vec3(1.0)-exp(-hotEmission),thermalMix);
      vec3 color=mix(soot,fire,smoothstep(.20,.72,burn));
      float residual=(1.0-smoothstep(.40,1.08,heatAge*1.4))*(1.0-burn);
      float seams=pow(smoothstep(.35,.72,broad),1.35);
      float hotEdges=(rim*1.35+pow(max(0.0,broad-.48)*2.0,3.0)*.45)*seams;
      vec3 edgeLight=heatColor(uColor,.60+hotEdges*.20)*hotEdges*residual*${(emissiveGain * explosionLightGain).toFixed(1)};
      color+=(vec3(1.0)-color)*(vec3(1.0)-exp(-edgeLight));
      // A solid, dark billow first; irregular holes open before the last thin wisps fade.
      gl_FragColor=vec4(color,1.0);${output}
    }
  `;
		function volumeMaterial(jets) {
			const mat = shader(volumeFragment, volumeVertex, burstUniforms, false, { AIRBURST_JETS: jets ? 1 : 0 });
			mat.transparent = false;
			mat.depthWrite = true;
			mat.blending = THREE.NoBlending;
			mat.side = THREE.FrontSide;
			return mat;
		}
		const core = mesh(lobeGeometry(false), volumeMaterial(false), 1);
		core.name = "airburst-core";
		const jets = mesh(lobeGeometry(true), volumeMaterial(true), 1);
		jets.name = "airburst-jets";
		const glowPositions = [], glowUvs = [], glowLobes = [], glowData = [], glowIndices = [];
		for (const { lobe, data } of glowSamples) {
			const offset = glowPositions.length / 3;
			for (const [x, y] of [
				[-1, -1],
				[1, -1],
				[-1, 1],
				[1, 1]
			]) {
				glowPositions.push(x, y, 0);
				glowUvs.push((x + 1) / 2, (y + 1) / 2);
				glowLobes.push(...lobe);
				glowData.push(...data);
			}
			glowIndices.push(offset, offset + 1, offset + 2, offset + 2, offset + 1, offset + 3);
		}
		const glowGeometry = new THREE.BufferGeometry();
		for (const [name, array, size] of [
			[
				"position",
				glowPositions,
				3
			],
			[
				"uv",
				glowUvs,
				2
			],
			[
				"aLobe",
				glowLobes,
				4
			],
			[
				"aData",
				glowData,
				4
			]
		]) glowGeometry.setAttribute(name, new THREE.Float32BufferAttribute(array, size));
		glowGeometry.setIndex(glowIndices);
		glowGeometry.userData.coreIndexCount = glowSamples.filter((s) => s.data[1] < 0).length * 6;
		glowGeometry.userData.jetIndexCount = glowSamples.filter((s) => s.data[1] === 0).length * 6;
		const glowMaterial = shader(`
    uniform vec3 uColor;varying vec2 vUv;varying float vHeat,vJet,vHot;
    void main(){
      float r=length((vUv-.5)*2.0);
      if(r>=1.0)discard; // Outside the original zero-alpha footprint.
      // Center-weighted soft falloff: no flat bright band around the silhouette.
      float softHalo=exp(-r*r*5.0)*.6+exp(-r*r*2.0)*.4;
      float alpha=softHalo*(1.0-smoothstep(.65,1.0,r));
      alpha*=vHeat*(vJet>=0.0?.085:.065)*${(emissiveGain * explosionLightGain).toFixed(1)};
      if(alpha<.002)discard;
      vec3 tint=uColor*vec3(.72,.12,.06);
      tint=mix(tint,vec3(.85,.045,.008),vHot*exp(-r*r*8.0)*.12);
      gl_FragColor=vec4(tint,alpha);${output}
    }`, `
    uniform float uTime,uQuantity;uniform vec4 uJetPaths[6],uJetBends[6];uniform vec3 uBurstOffset;
    attribute vec4 aLobe,aData;varying vec2 vUv;varying float vHeat,vJet,vHot;
    ${field}
    ${lobeMotion}
    void main(){
      vUv=uv;vJet=aData.y;vec3 center;float swell,age;lobeMotion(uTime,center,swell,age);
      float heatAge=uTime-(aData.y>=0.0?aData.z*.157:0.0);
      float pattern=billow(center*1.65+uBurstOffset+vec3(0,-uTime*.36,uTime*.12));
      vHot=flameHeat(heatAge,pattern);
      float cooling=1.0-smoothstep(.40,1.08,heatAge*1.4);
      vHeat=(1.0-exp(-age*30.0))*(vHot+cooling*(1.0-vHot)*.30);
      if(aData.y>=uQuantity||age<=0.0)vHeat=0.0;
      // Maximum fragment alpha occurs at the center. Skip an entire quad only
      // when even its center is below the existing fragment discard threshold.
      if(vHeat*(vJet>=0.0?.085:.065)*${(emissiveGain * explosionLightGain).toFixed(1)}<.00199){gl_Position=vec4(2,2,2,1);return;}
      float bodyRadius=aLobe.w*swell*1.2;
      float radius=bodyRadius+(aData.y>=0.0?1.05:1.8)*min(1.0,swell);
      vec4 mv=modelViewMatrix*vec4(center*uSize,1.0);
      float scale=length(modelMatrix[1].xyz)*uSize;
      mv.xy+=position.xy*radius*scale;
      gl_Position=projectionMatrix*mv;
    }`, burstUniforms, true);
		glowMaterial.blending = THREE.AdditiveBlending;
		glowMaterial.forceSinglePass = true;
		glowMaterial.transparent = false;
		glowMaterial.depthTest = true;
		glowMaterial.depthWrite = false;
		const glow = mesh(glowGeometry, glowMaterial, 0);
		glow.name = "airburst-glow";
		const syncJets = () => {
			const count = Math.round(uniforms.uQuantity.value);
			jets.geometry.setDrawRange(0, jets.geometry.userData.jetIndexCount * count);
			glowGeometry.setDrawRange(0, glowGeometry.userData.coreIndexCount + glowGeometry.userData.jetIndexCount * count);
		};
		jets.onBeforeRender = syncJets;
		glow.onBeforeRender = syncJets;
		const flashMaterial = shader(`uniform float uTime;uniform vec3 uColor;varying vec2 vLocal;
    void main(){
      float t=uTime,r=length(vLocal);
      float burst=smoothstep(0.0,.012,t)*(1.0-smoothstep(.028,.090,t));
      float disk=exp(-pow(r/1.13,6.0));
      float halo=exp(-r*r*.8)*.16;
      float alpha=(disk+halo)*burst;
      if(alpha<.002)discard;
      vec3 color=mix(mix(uColor,vec3(1.0,.63,.18),.7),vec3(1.0,.88,.56),disk);
      gl_FragColor=vec4(color*1.65*${explosionLightGain.toFixed(1)},clamp(alpha,0.0,1.0));${output}
    }`, `varying vec2 vLocal;void main(){
      vLocal=position.xy*vec2(6.4,4.4);
      float scale=length(modelMatrix[1].xyz)*uSize;
      vec4 mv=modelViewMatrix*vec4(0,0,0,1);mv.z+=1.35*scale;
      mv.xy+=vLocal*scale;gl_Position=projectionMatrix*mv;
    }`, {}, true);
		flashMaterial.blending = THREE.AdditiveBlending;
		flashMaterial.forceSinglePass = true;
		const flash = mesh(new THREE.PlaneGeometry(1, 1), flashMaterial, 4);
		flash.name = "airburst-flash";
		const waveMaterial = shader(`uniform float uTime;uniform vec3 uBurstOffset;varying vec2 vWave;
    void main(){
      float r=length(vWave);if(r<.70||r>1.02)discard;
      float a=atan(vWave.y,vWave.x);
      float contour=.88+sin(a*11.0+uBurstOffset.x)*.042+sin(a*19.0+uBurstOffset.y)*.021+sin(a*5.0+uBurstOffset.z)*.027;
      float width=(.027+.008*sin(a*7.0+uBurstOffset.y))/1.5;
      float band=1.0-smoothstep(width*.4,width,abs(r-contour));
      float life=smoothstep(.035,.055,uTime)*(1.0-smoothstep(.045,.250,uTime));
      float alpha=band*life*.50;
      if(alpha<.003)discard;
      gl_FragColor=vec4(vec3(.27,.29,.34),alpha);${output}
    }`, `uniform float uTime;varying vec2 vWave;
    void main(){
      float t=max(0.0,uTime-.035),radius=1.5*min(5.8,.58+t*28.0);
      vWave=position.xy*2.0;vec4 mv=modelViewMatrix*vec4(0,0,0,1);
      mv.xy+=vWave*radius*uSize*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;
    }`, burstUniforms, false);
		waveMaterial.forceSinglePass = true;
		const wave = mesh(new THREE.PlaneGeometry(1, 1), waveMaterial, 2);
		wave.name = "airburst-shockwave";
		const arcPositions = [], arcUvs = [], arcIds = [], arcIndices = [];
		for (let id = 0; id < 2; id++) {
			const offset = arcPositions.length / 3;
			for (let i = 0; i <= 96; i++) for (let edge = 0; edge < 2; edge++) {
				arcPositions.push(0, 0, 0);
				arcUvs.push(i / 96, edge);
				arcIds.push(id);
			}
			for (let i = 0; i < 96; i++) {
				const a = offset + i * 2;
				arcIndices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
			}
		}
		const arcGeometry = new THREE.BufferGeometry();
		arcGeometry.setAttribute("position", new THREE.Float32BufferAttribute(arcPositions, 3));
		arcGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(arcUvs, 2));
		arcGeometry.setAttribute("aArc", new THREE.Float32BufferAttribute(arcIds, 1));
		arcGeometry.setIndex(arcIndices);
		const arcMaterial = shader(`
    uniform float uTime;uniform vec3 uColor,uBurstOffset;varying vec2 vUv;varying float vArc;
    ${field}
    void main(){
      float t=uTime-vArc*.035;
      float folds=noise3(vec3(vUv.x*15.0,vUv.y*1.9,uTime*1.8)+uBurstOffset+vArc*5.0);
      float tear=smoothstep(mix(.58,.34,vArc),mix(1.06,.85,vArc),t);
      float matter=folds*.65+sin(vUv.x*3.141593)*.35;
      float coverage=smoothstep(tear-.05,tear+.065,matter);
      float edge=abs(vUv.y-.5)*2.0;
      float alpha=(1.0-smoothstep(.62,1.0,edge))*pow(max(0.0,sin(vUv.x*3.141593)),.42)*coverage;
      alpha*=smoothstep(.055,.15,t)*(1.0-smoothstep(.75,1.08,t));
      if(alpha<.005)discard;
      float crease=pow(.5+.5*sin(vUv.x*33.0-uTime*7.0+vArc*4.0),2.0);
      vec3 tint=uColor*vec3(1.0,.16,.08);
      tint=mix(tint,vec3(1.0,.20,.025),crease*.30*(1.0-smoothstep(.15,.48,uTime)));
      gl_FragColor=vec4(tint*(1.25+folds*.65)*(1.0-vArc*.18)*${explosionLightGain.toFixed(1)},alpha);${output}
    }`, `
    uniform float uTime;uniform vec3 uBurstOffset;attribute float aArc;varying vec2 vUv;varying float vArc;
    vec3 ribbon(float u,float t){
      float phase=aArc*3.8+uBurstOffset.x*.11;
      float angle=u*(3.35-aArc*.45)+aArc*2.6+t*.55;
      float launch=1.0-exp(-max(0.0,t-.035)*24.0);
      float r=(2.02+aArc*.16+.20*sin(u*13.0-t*3.4+phase)+.10*sin(u*29.0+t*5.0))*launch;
      vec3 p=vec3(cos(angle)*r,sin(u*9.0-t*3.8+phase)*.30+sin(u*19.0+t*4.0)*.11,sin(angle)*r);
      float tilt=.35+aArc*.86;float y=p.y*cos(tilt)-p.z*sin(tilt);p.z=p.y*sin(tilt)+p.z*cos(tilt);p.y=y;
      p.y+=aArc*.16-(1.0-aArc)*(u-.5)*.85;return p;
    }
    void main(){
      vUv=uv;vArc=aArc;float t=max(0.0,uTime-aArc*.035);
      vec4 mv=modelViewMatrix*vec4(ribbon(uv.x,t)*uSize,1.0);
      vec4 next=modelViewMatrix*vec4(ribbon(uv.x+.004,t)*uSize,1.0);
      vec2 tangent=next.xy-mv.xy;tangent=length(tangent)>.0001?normalize(tangent):vec2(1,0);
      float width=(.10+.34*pow(max(0.0,sin(uv.x*3.141593)),.7))*(.68+.32*sin(uv.x*23.0-t*6.0+aArc));
      width*=1.0-smoothstep(.5,1.0,t)*.55;
      float twist=uv.x*10.0-t*4.0+aArc*.9;width*=(.65+.35*sin(twist))*mix(1.0,.24,aArc);
      mv.z+=(uv.y-.5)*width*sin(twist)*uSize*length(modelMatrix[1].xyz);
      mv.xy+=vec2(-tangent.y,tangent.x)*(uv.y-.5)*width*uSize*length(modelMatrix[1].xyz);
      gl_Position=projectionMatrix*mv;
    }`, burstUniforms, false);
		arcMaterial.forceSinglePass = true;
		const arcs = mesh(arcGeometry, arcMaterial, 3);
		arcs.name = "airburst-arcs";
		const emberPositions = [], emberUvs = [], emberParts = [], emberIndices = [];
		for (let i = 0; i <= 28; i++) for (let edge = 0; edge < 2; edge++) {
			emberPositions.push(0, 0, 0);
			emberUvs.push(i / 28, edge);
			emberParts.push(0);
		}
		for (let i = 0; i < 28; i++) {
			const a = i * 2;
			emberIndices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
		}
		const headOffset = emberPositions.length / 3;
		for (const [x, y] of [
			[-.5, -.5],
			[.5, -.5],
			[-.5, .5],
			[.5, .5]
		]) {
			emberPositions.push(x, y, 0);
			emberUvs.push(x + .5, y + .5);
			emberParts.push(1);
		}
		emberIndices.push(headOffset, headOffset + 1, headOffset + 2, headOffset + 2, headOffset + 1, headOffset + 3);
		const emberGeometry = new THREE.BufferGeometry();
		emberGeometry.setAttribute("position", new THREE.Float32BufferAttribute(emberPositions, 3));
		emberGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(emberUvs, 2));
		emberGeometry.setAttribute("aPart", new THREE.Float32BufferAttribute(emberParts, 1));
		emberGeometry.setIndex(emberIndices);
		const sparkMaterial = shader(`
    uniform vec3 uColor;varying vec2 vUv;varying float vFade,vPart,vLong;
    void main(){
      float alpha;vec3 color;vec3 particleColor=uColor;
      if(vPart>.5){
        float r=length((vUv-.5)*2.0);
        float core=exp(-r*r*28.0),halo=exp(-r*r*4.0)*(1.0-smoothstep(.65,1.0,r));
        alpha=(core*.98+halo*.48)*vFade;
        color=particleColor*(.5*${emissiveGain.toFixed(1)});
      }else{
        if(vLong<.5)discard;
        float edge=abs(vUv.y-.5)*2.0;
        alpha=exp(-edge*edge*3.5)*smoothstep(0.0,.16,vUv.x)*(.35+.50*vUv.x)*vFade;
        color=mix(vec3(.24,.20,.23),particleColor,pow(vUv.x,10.0));
      }
      if(alpha<.003)discard;
      gl_FragColor=vec4(color,alpha);${output}
    }`, `
    attribute vec4 seed;attribute float aPart;uniform float uTime;uniform vec3 uBurstOffset;
    varying vec2 vUv;varying float vFade,vPart,vLong;
    vec3 emberPath(float age,float isLong){
      // Fixed launch heading; drag slows expansion without steering the particle.
      float launchAngle=seed.x*6.283185+uBurstOffset.x*.17;
      float launchY=seed.y*1.82-.91;
      float horizontal=sqrt(max(0.0,1.0-launchY*launchY));
      vec3 launchDirection=vec3(cos(launchAngle)*horizontal,launchY,sin(launchAngle)*horizontal);
      float outwardDistance=(1.0-exp(-age*mix(3.8,2.5,isLong)))*mix(2.7+seed.z*2.0,5.15+seed.w*.15,isLong);
      float gravityDrop=age*age*(1.1+seed.w*.2);
      return launchDirection*(.12+outwardDistance)-vec3(0,gravityDrop,0);
    }
    void main(){
      vUv=uv;vPart=aPart;vLong=step(.90,seed.z);
      if(aPart<.5&&vLong<.5){vFade=0.0;gl_Position=vec4(2,2,2,1);return;}
      float age=max(0.0,uTime-.015-seed.w*.11);
      float life=mix(.55+seed.w*.5,1.38+seed.w*.28,vLong);
      vFade=smoothstep(0.0,.025,age)*(1.0-smoothstep(life*.54,life,age));
      vFade*=.88+.12*sin(age*(18.0+seed.y*15.0)+seed.x*11.0);
      float sampleAge=age;
      if(aPart<.5){sampleAge=max(0.0,age-(1.0-uv.x)*(.48+seed.w*.28));vFade*=smoothstep(0.0,.055,sampleAge)*vLong;}
      vec4 mv=modelViewMatrix*vec4(emberPath(sampleAge,vLong)*uSize,1.0);
      vec4 next=modelViewMatrix*vec4(emberPath(sampleAge+.008,vLong)*uSize,1.0);
      float scale=uSize*length(modelMatrix[1].xyz);
      // Perspective division also handles motion toward the camera.
      vec4 clip=projectionMatrix*mv,nextClip=projectionMatrix*next;
      vec2 projectedDelta=(nextClip.xy/max(nextClip.w,.0001)-clip.xy/max(clip.w,.0001))/vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
      float projectedSpeed=length(projectedDelta)*max(-mv.z,.0001)/max(.008*scale,.0001);
      float directionWeight=smoothstep(.02,.20,projectedSpeed);
      vec2 tangent=length(projectedDelta)>.000001?normalize(projectedDelta):vec2(1,0);
      vec2 side=vec2(-tangent.y,tangent.x);
      if(aPart>.5){
        float diameter=1.5*mix(.105+seed.w*.075,.36+seed.w*.12,vLong);
        float streak=1.0+(1.0-vLong)*(1.0-smoothstep(.025,.22,age))*1.7*directionWeight;
        mv.xy+=(tangent*position.x*diameter*streak+side*position.y*diameter)*scale;
      }else{
        float width=1.5*(.045+seed.w*.035)*(.25+.75*uv.x);
        mv.xy+=side*(uv.y-.5)*width*scale*directionWeight;
      }
      gl_Position=projectionMatrix*mv;
    }`, burstUniforms, false);
		sparkMaterial.forceSinglePass = true;
		const embers = instanced(emberGeometry, cap, 1, sparkMaterial, 4);
		embers.name = "airburst-embers";
		animated.push(() => {
			const t = Math.round(uniforms.uTime.value * 1e8) / 1e8;
			syncJets();
			core.visible = t > 0 && t < 2.11;
			jets.visible = t > 0 && t < 2.11;
			glow.visible = t > 0 && t < 1.3;
			flash.visible = t > 0 && t < .09;
			wave.visible = t > .035 && t < .25;
			arcs.visible = t > .055 && t < 1.1;
			embers.visible = t > .015 && t < 1.8;
		});
		return true;
	}

return buildBillowingAirburstEffect;
}
