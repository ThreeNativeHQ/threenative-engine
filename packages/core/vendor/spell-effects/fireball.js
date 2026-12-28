// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (fireball-impact-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three.
export default function load(three) {
const THREE = three;
	function upgradeFireball(THREE, fx) {
		const T = THREE;
		const presets = [
			{
				name: "1 · 現況",
				flash: 1,
				burst: 1,
				arc: 1,
				crack: 1,
				energy: 1,
				note: "A 原本體＋第 3 級光暈"
			},
			{
				name: "2 · 加強",
				flash: 1.5,
				burst: 1.25,
				arc: 1.15,
				crack: 1.1,
				energy: 1.2,
				note: "＋快速破散的橙金衝擊環"
			},
			{
				name: "3 · 強烈",
				flash: 2,
				burst: 1.5,
				arc: 1.3,
				crack: 1.2,
				energy: 1.4,
				note: "＋六束短促放射亮焰"
			},
			{
				name: "4 · 猛烈",
				flash: 3,
				burst: 1.8,
				arc: 1.5,
				crack: 1.35,
				energy: 1.65,
				note: "＋八條亮頭、衰減尾跡的火星"
			},
			{
				name: "5 · 極誇張",
				flash: 4,
				burst: 2.2,
				arc: 1.75,
				crack: 1.5,
				energy: 1.9,
				note: "＋七塊分離燃燒碎焰"
			},
			{
				name: "6 · 爆裂",
				flash: 5,
				burst: 2.6,
				arc: 2,
				crack: 1.65,
				energy: 2.1,
				note: "＋五團翻捲上飄煙塵"
			},
			{
				name: "7 · 超載",
				flash: 6,
				burst: 3,
				arc: 2.3,
				crack: 1.85,
				energy: 2.3,
				note: "＋六塊旋轉焦黑碎片"
			},
			{
				name: "8 · 極限",
				flash: 8,
				burst: 3.6,
				arc: 2.7,
				crack: 2.1,
				energy: 2.6,
				note: "先行火花／持久白熱爆閃／牆面餘熱"
			}
		];
		function patch(m, stage, a, b) {
			if (m[stage].split(a).length !== 2) throw Error("Non-unique shader patch: " + a);
			m[stage] = m[stage].replace(a, b);
			m.needsUpdate = true;
		}
		const f = (n) => Number(n).toFixed(4);
		function upgrade() {
			const level = 6;
			const p = presets[level], hit = fx.group.getObjectByName("lifecycle-impact"), glow = fx.group.getObjectByName("lifecycle-contact-glow"), aux = fx.group.getObjectByName("lifecycle-impact-wisps");
			patch(hit.material, "vertexShader", "(.10+.25*grow)*(1.0-smoothstep(.07,.17,t))", `(.10+.25*smoothstep(0.0,.06,t))*(1.0-smoothstep(.06,.18,t))*${f(p.flash)}`);
			patch(hit.material, "vertexShader", "float reach=(.85+seed*.8)*grow", `float reach=(.85+seed*.8)*grow*${f(p.burst)}`);
			patch(hit.material, "vertexShader", "float radius=(.32+.75*open+max(t-.1,0.0)*.13)", `float radius=${f(p.arc)}*(.32+.75*open+max(t-.1,0.0)*.13)`);
			patch(hit.material, "fragmentShader", "heat=.96;alpha=1.0-smoothstep(.075,.15,t);", "heat=.96;alpha=1.0-smoothstep(.06,.18,t);");
			patch(hit.material, "fragmentShader", "if(alpha<.005)discard;", `if(vPart<.5)c*=${f(p.energy)};if(alpha<.005)discard;`);
			patch(aux.material, "vertexShader", "(right*position.x+up*position.y)*1.8", `(right*position.x+up*position.y)*1.8*${f(p.crack)}`);
			patch(glow.material, "vertexShader", "position.xy*uSize", `position.xy*${f(p.flash)}*uSize`);
			patch(glow.material, "fragmentShader", "float flash=exp(-r*32.0)*(1.0-smoothstep(.055,.11,t));", `float flash=exp(-r*32.0)*(.25+.75*smoothstep(0.0,.06,t))*(1.0-smoothstep(.06,.18,t));`);
			patch(glow.material, "fragmentShader", "exp(-r*5.8)", `exp(-r*5.8*${f(p.flash * p.flash)})`);
			patch(glow.material, "fragmentShader", "gl_FragColor=vec4(c,flash*.95+halo);", `gl_FragColor=vec4(c*${f(p.energy)},flash*.95+halo);`);
			patch(hit.material, "vertexShader", "grow=1.0-exp(-t*34.0)", "grow=1.0");
			patch(hit.material, "vertexShader", `float radius=${f(p.arc)}*`, `float radius=${f(p.arc * 1.35)}*`);
			patch(aux.material, "vertexShader", `(right*position.x+up*position.y)*1.8*${f(p.crack)}`, `(right*position.x+up*position.y)*1.8*${f(p.crack * 1.35)}`);
			patch(hit.material, "vertexShader", `float reach=(.85+seed*.8)*grow*${f(p.burst)}`, `float reach=(.85+seed*.8)*.80*${f(p.burst)}`);
			patch(hit.material, "vertexShader", "float width=sin(pow(h,.7)*3.141593)*(.10+seed*.035)*retire", "float width=(.035+seed*.026)*sin(h*3.141593)");
			patch(hit.material, "vertexShader", "ray*(h*reach)+side*sin(h*3.141593)*.035*sin(aPart+t*14.0)", "ray*(h*reach+t*(7.0+seed*4.0))");
			patch(hit.material, "fragmentShader", "*smoothstep(0.0,.015,t)", "");
			patch(hit.material, "fragmentShader", "1.0-smoothstep(.085,.20,t)", "1.0-smoothstep(.02,.09,t)");
			patch(hit.material, "vertexShader", "+t*.26+h*span", "+t*(id<1.5?4.5:-3.8)+h*span");
			patch(glow.material, "fragmentShader", "(.25+.75*smoothstep(0.0,.06,t))*(1.0-smoothstep(.06,.18,t))", "(1.0-smoothstep(.012,.12,t))");
			patch(glow.material, "vertexShader", "(.5+(1.0-exp(-uImpactProgress*68.0))*.5)", "1.0");
			glow.material.uniforms.uPreviewBloomPass = { value: 0 };
			glow.material.fragmentShader = "uniform float uPreviewBloomPass;\n" + glow.material.fragmentShader;
			patch(glow.material, "fragmentShader", "flash*.95+halo", "flash*.55*mix(1.0,.25,uPreviewBloomPass)+halo");
			patch(glow.material, "fragmentShader", "(1.0-smoothstep(.012,.12,t))", "step(.05,t)*(1.0-smoothstep(.11,.35,t))");
			patch(glow.material, "fragmentShader", "(1.0-smoothstep(.06,.20,t))", "step(.05,t)*(1.0-smoothstep(.11,.35,t))");
			patch(hit.material, "fragmentShader", "1.0-smoothstep(.02,.09,t)", "step(.05,t)*(1.0-smoothstep(.11,.22,t))");
			patch(hit.material, "vertexShader", "ray*(h*reach+t*(7.0+seed*4.0))", "ray*(h*reach+max(t-.11,0.0)*(.09/.24)*(7.0+seed*4.0))");
			patch(hit.material, "vertexShader", "p=vec3(recoil,0,0)+ray*", "p=vec3(.05+max(max(t-.11,0.0)*(.09/.24)-.015,0.0)*1.2,0,0)+ray*");
			patch(aux.material, "vertexShader", "float age=max(0.0,t-.015);", "float begin=seed*.035,end=.85+seed*.25;float age=max(0.0,t-begin)*(.385+seed*.40)/(end-begin);");
			patch(aux.material, "vertexShader", "age*(4.0+seed*2.5)/(1.0+age*2.0)", "1.25*age*(4.0+seed*2.5)/(1.0+age*2.0)");
			patch(aux.material, "fragmentShader", "*smoothstep(.015,.045,t)*(1.0-smoothstep(.20+seed*.25,.40+seed*.40,t))", "*smoothstep(seed*.035,seed*.035+.015,t)*(1.0-smoothstep(.185+seed*.25,.385+seed*.40,max(0.0,t-seed*.035)*(.385+seed*.40)/(.85+seed*.25-seed*.035)))");
			patch(aux.material, "fragmentShader", "float cooling=smoothstep(1.1,2.0,t),retire=1.0-smoothstep(1.35+r*.22,2.0,t);", "float cooling=smoothstep(.60,2.0,t),retire=1.0-smoothstep(1.35+r*.22,2.0,t);");
			patch(aux.material, "fragmentShader", "c=mix(c,vec3(1.0,.86,.40),pow(heat,4.0));", `c=mix(c,vec3(1.0,.86,.40),pow(heat,4.0));
            // Irregular heat conducts away from the cracks, not a uniform red decal.
            float grain=noise2(q*6.0+vec2(3.7,8.2)),fine=noise2(q*17.0+vec2(2.1,4.9));
            float spread=exp(-min(mainLine,twig)*(5.0+grain*5.0));
            float area=(1.0-smoothstep(.48,.83,r+(grain-.5)*.18))*spread*(.32+.68*grain);
            float hotReveal=smoothstep(.12+r*.14,.42+r*.18,t);
            float coolMask=1.0-smoothstep(.60+grain*.30,1.75+grain*.25,t);
            float heated=area*hotReveal*coolMask;
            float spot=pow(grain,3.0)*exp(-min(mainLine,twig)*23.0)*(1.0-cooling);
            vec3 heatColor=mix(vec3(.32,.008,.001),vec3(1.0,.19,.015),1.0-cooling);
            heatColor=mix(heatColor,vec3(1.0,.63,.12),spot);
            float heatAlpha=heated*(1.10+.30*fine);
            c=(c*alpha+heatColor*heatAlpha)/max(alpha+heatAlpha,.0001);
            alpha=min(1.0,alpha+heatAlpha);`);
			glow.material.uniforms.uImpactSurface = hit.material.uniforms.uImpactSurface;
			glow.material.uniforms.uImpactPlaneNormal = hit.material.uniforms.uImpactPlaneNormal;
			glow.material.vertexShader = "uniform float uImpactSurface;uniform vec3 uImpactPlaneNormal;\n" + glow.material.vertexShader;
			patch(glow.material, "vertexShader", "void main(){vUv=uv;vec4 mv=", `void main(){vUv=uv;if(uImpactSurface>.5){vec3 n=normalize(uImpactPlaneNormal),helper=abs(n.y)<.9?vec3(0,1,0):vec3(0,0,1);vec3 right=normalize(cross(helper,n)),up=cross(n,right);vec3 surfacePosition=(right*position.x+up*position.y)*${f(p.flash)}*uSize*(.35+.65*uLifeOrigin)+n*.035*uSize;gl_Position=projectionMatrix*modelViewMatrix*vec4(surfacePosition,1.0);return;}vec4 mv=`);
			const volume = makeFlashVolume(glow, p);
			const core = removeCore(hit);
			const extra = createLayers(level, hit.material.uniforms, p);
			fx.group.add(extra);
			const extraGroups = extra.geometry.groups.map((g) => ({
				start: g.start,
				count: g.count
			}));
			const indices = extra.geometry.index, types = extra.geometry.attributes.aKind;
			let sparkStart = extraGroups[0].start;
			while (sparkStart < extraGroups[0].start + extraGroups[0].count && types.getX(indices.getX(sparkStart)) < 1.5) sparkStart += 3;
			const inverse = new T.Matrix4(), linearInverse = new T.Matrix3(), forward = new T.Vector3(), side = new T.Vector3(), worldUp = new T.Vector3(0, 1, 0);
			const sync = () => {
				{
					const t = hit.material.uniforms.uImpactProgress.value * 2, groups = extra.geometry.groups;
					groups[0].start = t >= .4 ? sparkStart : extraGroups[0].start;
					groups[0].count = t >= 1.1 ? 0 : extraGroups[0].start + extraGroups[0].count - groups[0].start;
					groups[1].count = t >= .38 && t < 1.4 ? extraGroups[1].count : 0;
					groups[2].count = t >= .13 && t < .825 ? extraGroups[2].count : 0;
					for (let i = 0; i < groups.length; i++) extra.material[i].visible = groups[i].count > 0;
				}
				extra.position.copy(hit.position);
				extra.quaternion.copy(hit.quaternion);
				extra.visible = hit.material.uniforms.uImpact.value > .5 && hit.material.uniforms.uImpactProgress.value < .72;
				{
					const u = hit.material.uniforms;
					glow.visible = hit.visible && u.uImpact.value > .5 && u.uImpactProgress.value >= .05 / 2 && u.uImpactProgress.value < .35 / 2;
				}
				if (extra.visible) {
					glow.quaternion.copy(hit.quaternion);
					extra.updateWorldMatrix(true, false);
					inverse.copy(extra.matrixWorld).invert();
					linearInverse.setFromMatrix4(inverse);
					forward.set(1, 0, 0).transformDirection(extra.matrixWorld);
					side.crossVectors(worldUp, forward);
					if (side.lengthSq() < 1e-8) side.set(0, 0, 1);
					else side.normalize();
					const u = extra.material[0].uniforms;
					u.uDebrisSlope.value = forward.y;
					u.uDebrisForward.value.copy(forward).applyMatrix3(linearInverse);
					u.uDebrisSide.value.copy(side).applyMatrix3(linearInverse);
					u.uDebrisUp.value.copy(worldUp).applyMatrix3(linearInverse);
				}
			};
			const update = fx.update.bind(fx), hitEvent = fx.hit.bind(fx);
			fx.update = (dt) => {
				update(dt);
				sync();
			};
			fx.hit = (...args) => {
				hitEvent(...args);
				sync();
			};
			sync();
			{
				const setOptions = fx.setOptions.bind(fx);
				fx.setOptions = (...args) => {
					setOptions(...args);
					sync();
				};
				const reset = fx.reset.bind(fx), stop = fx.stop.bind(fx);
				fx.reset = (...args) => {
					reset(...args);
					sync();
				};
				fx.stop = () => {
					stop();
					sync();
				};
			}
			const originalDispose = fx.dispose.bind(fx);
			let disposed = false;
			fx.dispose = () => {
				if (disposed) return;
				disposed = true;
				if (volume) volume.dispose();
				if (core) core.dispose();
				extra.removeFromParent();
				extra.geometry.dispose();
				for (const m of extra.material) m.dispose();
				originalDispose();
			};
			applyFireballPalette(fx);
			attachFireballGlow(T, fx);
			return fx;
		}
		function makeFlashVolume(glow, preset) {
			const material = glow.material, geometry = new T.BoxGeometry(2, 2, 2);
			glow.geometry = geometry;
			material.side = T.BackSide;
			material.forceSinglePass = true;
			material.uniforms.uFlashCameraToLocal = { value: new T.Matrix4() };
			material.uniforms.uFlashOrthographic = { value: 0 };
			glow.onBeforeRender = (_renderer, _scene, camera) => {
				material.uniforms.uFlashCameraToLocal.value.copy(camera.matrixWorldInverse).multiply(glow.matrixWorld).invert();
				material.uniforms.uFlashOrthographic.value = camera.isOrthographicCamera ? 1 : 0;
				material.uniformsNeedUpdate = true;
			};
			const radius = 1.6 * preset.flash, depth = radius * .32;
			material.vertexShader = `uniform float uSize,uLifeOrigin,uImpactSurface,uFlashOrthographic;uniform vec3 uImpactPlaneNormal;uniform mat4 uFlashCameraToLocal;
 varying vec3 vVolumeOrigin,vVolumeRay;
 void main(){
  vec3 n=uImpactSurface>.5?normalize(uImpactPlaneNormal):vec3(1,0,0),helper=abs(n.y)<.9?vec3(0,1,0):vec3(0,0,1);
  vec3 right=normalize(cross(helper,n)),up=cross(n,right);
  float scale=uSize*(.35+.65*uLifeOrigin),bottom=uImpactSurface>.5?.035:-${f(depth)},top=${f(depth)};
  vec3 local=right*position.x*${f(radius)}+up*position.y*${f(radius)}+n*mix(bottom,top,position.z*.5+.5);
  vec4 view=modelViewMatrix*vec4(local*scale,1.0);
  if(uFlashOrthographic>.5){vVolumeOrigin=(uFlashCameraToLocal*vec4(view.xy,0,1)).xyz/scale;vVolumeRay=(uFlashCameraToLocal*vec4(0,0,-1,0)).xyz;}
  else{vVolumeOrigin=(uFlashCameraToLocal*vec4(0,0,0,1)).xyz/scale;vVolumeRay=local-vVolumeOrigin;}
  gl_Position=projectionMatrix*view;
 }`;
			material.fragmentShader = `uniform float uImpactSurface;uniform vec3 uImpactPlaneNormal;varying vec3 vVolumeOrigin,vVolumeRay;
 float erfLight(float x){float a=abs(x),q=1.0/(1.0+.3275911*a);float y=1.0-(((((1.061405429*q-1.453152027)*q)+1.421413741)*q-.284496736)*q+.254829592)*q*exp(-a*a);return sign(x)*y;}
 float lightIntegral(vec3 o,vec3 d,float nearT,float farT,float radial){
  vec3 weight=vec3(sqrt(radial)/${f(radius)},sqrt(radial)/${f(radius)},2.0/${f(depth)});
  vec3 a=o*weight,b=d*weight;float aa=dot(b,b),ab=dot(a,b),closest=ab/aa;
  float perpendicular=max(0.0,dot(a,a)-ab*ab/aa);
  float integral=erfLight(sqrt(aa)*(farT+closest))-erfLight(sqrt(aa)*(nearT+closest));
  float normalization=uImpactSurface>.5?(.5+.5*abs(d.z))/erfLight(2.0*(1.0-.035/${f(depth)})):.5/erfLight(2.0);
  return clamp(exp(-perpendicular)*integral*normalization,0.0,1.0);
 }
 void volumeRay(out vec3 o,out vec3 d,out float nearT,out float farT){
  vec3 n=uImpactSurface>.5?normalize(uImpactPlaneNormal):vec3(1,0,0),helper=abs(n.y)<.9?vec3(0,1,0):vec3(0,0,1);
  vec3 right=normalize(cross(helper,n)),up=cross(n,right),ray=normalize(vVolumeRay);
  o=vec3(dot(vVolumeOrigin,right),dot(vVolumeOrigin,up),dot(vVolumeOrigin,n));d=vec3(dot(ray,right),dot(ray,up),dot(ray,n));
  float bottom=uImpactSurface>.5?.035:-${f(depth)};
  vec3 safeDirection=mix(vec3(-1),vec3(1),step(vec3(0),d))*max(abs(d),vec3(.000001));
  vec3 a=(vec3(-${f(radius)},-${f(radius)},bottom)-o)/safeDirection,b=(vec3(${f(radius)},${f(radius)},${f(depth)})-o)/safeDirection;
  vec3 entry=min(a,b),leave=max(a,b);nearT=max(0.0,max(entry.x,max(entry.y,entry.z)));farT=min(leave.x,min(leave.y,leave.z));
  // Match the approved front profile at the contact boundary.
  if(uImpactSurface>.5)o.z-=.035;
 }
 ` + material.fragmentShader;
			patch(material, "fragmentShader", "vec2 q=vUv*2.0-1.0;float t=uImpactProgress*2.0,r=dot(q,q);", "vec3 o,d;float nearT,farT;volumeRay(o,d,nearT,farT);if(farT<=nearT)discard;float t=uImpactProgress*2.0;");
			patch(material, "fragmentShader", "exp(-r*32.0)", "lightIntegral(o,d,nearT,farT,32.0)");
			patch(material, "fragmentShader", `exp(-r*5.8*${f(preset.flash * preset.flash)})`, `lightIntegral(o,d,nearT,farT,${f(5.8 * preset.flash * preset.flash)})`);
			material.fragmentShader = material.fragmentShader.replace("varying vec2 vUv;", "");
			material.needsUpdate = true;
			return { dispose: () => {
				glow.onBeforeRender = () => {};
				geometry.dispose();
			} };
		}
		function removeCore(hit) {
			const old = hit.geometry, positions = [], uvs = [], parts = [], indices = [], map = /* @__PURE__ */ new Map();
			for (let i = 0; i < old.attributes.aPart.count; i++) if (old.attributes.aPart.getX(i) >= .5) {
				map.set(i, parts.length);
				positions.push(old.attributes.position.getX(i), old.attributes.position.getY(i), old.attributes.position.getZ(i));
				uvs.push(old.attributes.uv.getX(i), old.attributes.uv.getY(i));
				parts.push(old.attributes.aPart.getX(i));
			}
			for (let i = 0; i < old.index.count; i += 3) {
				const a = old.index.getX(i), b = old.index.getX(i + 1), c = old.index.getX(i + 2);
				if (map.has(a) && map.has(b) && map.has(c)) indices.push(map.get(a), map.get(b), map.get(c));
			}
			const geo = new T.BufferGeometry();
			geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
			geo.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
			geo.setAttribute("aPart", new T.Float32BufferAttribute(parts, 1));
			geo.setIndex(indices);
			hit.geometry = geo;
			return { dispose: () => geo.dispose() };
		}
		function createLayers(level, shared, preset) {
			const positions = [], uv = [], kind = [], ids = [], ix = [], groups = [];
			function surface(k, id, rows, sides) {
				const start = kind.length;
				for (let j = 0; j <= rows; j++) for (let c = 0; c <= sides; c++) {
					positions.push(0, 0, 0);
					uv.push(j / rows, c / sides);
					kind.push(k);
					ids.push(id);
				}
				for (let j = 0; j < rows; j++) for (let c = 0; c < sides; c++) {
					const n = start + j * (sides + 1) + c;
					ix.push(n, n + 1, n + sides + 1, n + 1, n + sides + 2, n + sides + 1);
				}
			}
			surface(0, 0, 96, 6);
			if (level >= 2) for (let i = 0; i < 6; i++) surface(1, i, 16, 6);
			if (level >= 3) for (let i = 0; i < 8; i++) surface(2, i, 16, 4);
			if (level >= 4) for (let i = 0; i < 7; i++) surface(3, i, 18, 8);
			groups.push([
				0,
				ix.length,
				0
			]);
			let start = ix.length;
			if (level >= 5) for (let i = 0; i < 5; i++) surface(4, i, 1, 1);
			groups.push([
				start,
				ix.length - start,
				1
			]);
			start = ix.length;
			if (level >= 6) for (let i = 0; i < (level === 6 ? 30 : 6); i++) surface(5, i, 2, 3);
			groups.push([
				start,
				ix.length - start,
				2
			]);
			const g = new T.BufferGeometry();
			g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
			g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
			g.setAttribute("aKind", new T.Float32BufferAttribute(kind, 1));
			g.setAttribute("aId", new T.Float32BufferAttribute(ids, 1));
			g.setIndex(ix);
			for (const [start, count, mat] of groups) if (count) g.addGroup(start, count, mat);
			const uniforms = {
				uHidden: { value: -1 },
				uOnly: { value: -1 },
				uProgress: shared.uImpactProgress,
				uSurface: shared.uImpactSurface,
				uNormal: shared.uImpactPlaneNormal,
				uSize: shared.uSize,
				uOrigin: shared.uLifeOrigin
			};
			let vertexShader = `attribute float aKind,aId;uniform float uProgress,uSize,uOrigin;uniform vec3 uNormal;varying vec2 vUv;varying float vKind,vId,vFade,vSurface;const float PI=3.14159265;
 void main(){float t=uProgress*2.0,h=uv.x,a=uv.y*PI*2.0,seed=fract(sin(aId*18.31+4.7)*4318.3);vec3 p;float fade=0.0;vUv=uv;vKind=aKind;vId=aId;
 if(aKind<.5){float age=clamp((t-.03)/.25,0.0,1.0),grow=1.0-pow(1.0-age,3.0),angle=h*PI*2.0;
 float radius=.25+grow*${f(1.25 * preset.arc)},width=.075*(1.0-age);float ripple=sin(angle*7.0-age*13.0)*.025;
 p=vec3(.09+age*.5,cos(angle)*(radius+ripple),sin(angle)*(radius+ripple));p+=vec3(sin(a)*width*.55,cos(a)*cos(angle)*width,cos(a)*sin(angle)*width);
 fade=smoothstep(.03,.055,t)*(1.0-smoothstep(.13,.28,t));
 }else if(aKind<2.5){float begin=aKind<1.5?.02:.05+seed*.05,end=aKind<1.5?.22:.50+seed*.15;float age=max(0.0,t-begin);float angle=aId*2.39996+.43;vec3 ray=normalize(vec3(.38+seed*.4,cos(angle),sin(angle))),side=normalize(cross(ray,vec3(1,0,0))),up=cross(ray,side);float width;
 if(aKind<1.5){float grow=1.0-exp(-age*45.0);float reach=(1.25+seed*.8)*${f(preset.burst)}*grow;float travel=.1+age*1.6;p=vec3(travel,0,0)+ray*(h*reach);width=pow(max(0.0,sin(h*PI)),.8)*(.04+seed*.02)*(1.0-smoothstep(.09,.22,t));p+=side*sin(h*PI)*.10*sin(aId+age*12.0);}
 else{float distance=age*(4.0+seed*2.0)/(1.0+age*1.4),tail=.28+age*.5;float along=max(0.0,distance-tail*(1.0-h));p=vec3(.1,0,0)+ray*along+vec3(0,-age*age*.5,0);width=(.008+.021*pow(h,5.0))*smoothstep(0.0,.08,h);}
 p+=(side*cos(a)+up*sin(a))*width;fade=smoothstep(begin,begin+.015,t)*(1.0-smoothstep(end-.13,end,t));
 }else{float angle=aId*2.399963+.7;vec3 ray=normalize(vec3(.45+seed*.5,cos(angle),sin(angle))),side=normalize(cross(ray,vec3(1,0,0))),up=cross(ray,side);
 if(aKind<3.5){float age=max(0.0,t-.08),travel=.4+age*(3.2+seed*2.5)/(1.0+age);vec3 center=vec3(.12,0,0)+ray*travel;float radius=pow(max(0.0,sin(h*PI)),.7)*(.12+seed*.09)*(1.0+.25*sin(a*3.0+h*12.0+t*18.0));p=center+ray*((h-.3)*(.50+seed*.35))+side*sin(h*PI)*.18*sin(aId+t*10.0)+(side*cos(a)+up*sin(a))*radius;fade=smoothstep(.08,.12,t)*(1.0-smoothstep(.27+seed*.10,.55,t));}
 else if(aKind<4.5){float age=max(0.0,t-.13);vec3 center=vec3(.22,0,0)+ray*(.35+age*(1.0+seed*.7))+vec3(0,age*.85,0);float size=.55+age*1.4+seed*.25;vec4 mv=modelViewMatrix*vec4(center*uSize,1.0);mv.xy+=(uv*2.0-1.0)*size*uSize;vSurface=dot(center,uNormal);vFade=smoothstep(.13,.23,t)*(1.0-smoothstep(.58+seed*.1,1.05,t));gl_Position=projectionMatrix*mv;return;}
 else{float age=max(0.0,t-.06);vec3 center=vec3(.15,0,0)+ray*(.3+age*(2.2+seed*2.0))+vec3(0,-age*age*3.2,0);float spin=a+age*(7.0+seed*5.0),r=sin(h*PI)*(.14+seed*.09);p=center+ray*((h-.5)*(.35+seed*.3))+(side*cos(spin)+up*sin(spin))*r;fade=smoothstep(.06,.08,t)*(1.0-smoothstep(.55+seed*.10,.95,t));}
 }
 vFade=fade;vSurface=dot(p,uNormal);gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize*(.35+.65*uOrigin),1.0);}`;
			let fragmentShader = `uniform float uProgress,uSurface,uOnly,uHidden;varying vec2 vUv;varying float vKind,vId,vFade,vSurface;
 float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
 void main(){if(uHidden>=0.0&&abs(vKind-uHidden)<.1)discard;if(uOnly>=0.0&&abs(vKind-uOnly)>.1)discard;if(vFade<.002||(uSurface>.5&&vSurface<-.012))discard;float t=uProgress*2.0;float hot=pow(abs(sin(vUv.y*6.283185)),2.0);vec3 c=mix(vec3(1.0,.12,.015),vec3(1.0,.68,.13),hot);float alpha=vFade;
 if(vKind<.5){float tear=.5+.5*sin(vUv.x*62.83185+sin(vUv.x*25.13)*1.4);alpha*=1.0-smoothstep(.65,1.0,(t-.06)*5.0+tear*.55);}
 else if(vKind<1.5){c=mix(vec3(1.0,.24,.025),vec3(1.0,.95,.70),pow(1.0-vUv.x,1.5));alpha*=1.0-smoothstep(.8,1.0,vUv.x);}
 else if(vKind<2.5){c=mix(vec3(1.0,.18,.01),vec3(1.0,.98,.82),pow(vUv.x,5.0));alpha*=pow(vUv.x,1.4);}
 else if(vKind<3.5){float flow=noise(vec2(vUv.x*7.0-t*8.0,vUv.y*10.0+vId));float heat=sin(vUv.x*3.14159)*(.4+.6*hot)+flow*.25;c=mix(vec3(.95,.075,.005),vec3(1.0,.89,.42),smoothstep(.3,.9,heat));if(flow<.2+(1.0-vFade)*.5)discard;}
 else if(vKind<4.5){vec2 q=vUv*2.0-1.0;float n=noise(q*3.5+vec2(vId*4.0,-t*1.5)),n2=noise(q*7.0+vec2(t*.8,vId));float edge=length(q)+(n-.5)*.36;alpha*= (1.0-smoothstep(.42,.98,edge))*(.25+n*.35+n2*.15);c=mix(vec3(.065,.045,.035),vec3(.29,.23,.18),n*.65+(.5+.5*q.y)*.35);}
 else{float face=.3+.7*abs(sin(vUv.y*6.283185+vId));c=mix(vec3(.018,.014,.010),vec3(.11,.085,.060),face);c+=vec3(.3,.035,.002)*smoothstep(.82,.98,vUv.x)*pow(face,5.0)*(1.0-smoothstep(.12,.45,t));}
 if(alpha<.002)discard;gl_FragColor=vec4(c,alpha);
 #include <colorspace_fragment>
 }`;
			if (level >= 6) {
				const replace = (source, a, b) => {
					if (source.split(a).length !== 2) throw Error("Non-unique staging patch: " + a);
					return source.replace(a, b);
				};
				for (const [a, b] of [
					["(t-.03)/.25", "(t-.095)/.305"],
					["smoothstep(.03,.055,t)*(1.0-smoothstep(.13,.28,t))", "smoothstep(.095,.135,t)*(1.0-smoothstep(.24,.40,t))"],
					["aKind<1.5?.02:.05+seed*.05,end=aKind<1.5?.22:.50+seed*.15", "aKind<1.5?.075:.16+seed*.06,end=aKind<1.5?.28:.72+seed*.16"],
					["smoothstep(.09,.22,t)", "smoothstep(.16,.28,t)"],
					["tail=.28+age*.5", "tail=.52+age*.65"],
					["float angle=aId*2.39996+.43", "float angle=aId*2.39996+.43+(aKind>1.5?1.1:0.0)"],
					["distance=age*(4.0+seed*2.0)/(1.0+age*1.4)", "distance=.3+age*(9.0+seed*5.0)/(1.0+age*1.4)"],
					["(.008+.021*pow(h,5.0))", "(.012+.033*pow(h,5.0))"],
					["float age=max(0.0,t-.08),travel=.4+age*(3.2+seed*2.5)/(1.0+age)", "float begin=.20+seed*.07,age=max(0.0,t-begin),travel=1.45+age*(4.0+seed*2.5)/(1.0+age)"],
					["(.12+seed*.09)", "(.22+seed*.10)"],
					["(.50+seed*.35)", "(.70+seed*.40)"],
					["smoothstep(.08,.12,t)*(1.0-smoothstep(.27+seed*.10,.55,t))", "smoothstep(begin,begin+.065,t)*(1.0-smoothstep(.42+seed*.08,.78,t))"],
					["float age=max(0.0,t-.13);vec3 center=vec3(.22,0,0)+ray*(.35+age*(1.0+seed*.7))+vec3(0,age*.85,0);float size=.55+age*1.4+seed*.25", "float begin=.38+seed*.09,age=max(0.0,t-begin);vec3 center=vec3(.45,0,0)+ray*(1.45+age*(.8+seed*.6))+vec3(0,.55+age*1.2,0);float size=.42+age*.65+seed*.22"],
					["smoothstep(.13,.23,t)*(1.0-smoothstep(.58+seed*.1,1.05,t))", "smoothstep(begin,begin+.13,t)*(1.0-smoothstep(.96+seed*.08,1.4,t))"],
					["float age=max(0.0,t-.06);vec3 center=vec3(.15,0,0)+ray*(.3+age*(2.2+seed*2.0))+vec3(0,-age*age*3.2,0)", "float begin=.13+seed*.045,age=max(0.0,t-begin);vec3 center=vec3(.15,0,0)+ray*(.9+age*(3.5+seed*2.0))+vec3(0,.35+age*.9-age*age*3.2,0)"],
					["(.14+seed*.09)", "(.34+seed*.16)"],
					["(.35+seed*.3)", "(.55+seed*.35)"],
					["smoothstep(.06,.08,t)*(1.0-smoothstep(.55+seed*.10,.95,t))", "smoothstep(begin,begin+.035,t)*(1.0-smoothstep(.88+seed*.10,1.25,t))"]
				]) vertexShader = replace(vertexShader, a, b);
				for (const [a, b] of [
					["(t-.06)*5.0", "(t-.14)*3.8"],
					["vec3(1.0,.89,.42)", "vec3(1.0,.55,.11)"],
					["(.25+n*.35+n2*.15)", "(.40+n*.40+n2*.15)"],
					["vec3(.065,.045,.035),vec3(.29,.23,.18)", "vec3(.12,.075,.045),vec3(.45,.33,.22)"],
					["vec3(.018,.014,.010),vec3(.11,.085,.060)", "vec3(.055,.040,.028),vec3(.46,.33,.21)"],
					["vec3(.3,.035,.002)*smoothstep(.82,.98,vUv.x)", "vec3(.65,.14,.015)*smoothstep(.74,.98,vUv.x)"],
					["smoothstep(.12,.45,t)", "smoothstep(.28,.78,t)"]
				]) fragmentShader = replace(fragmentShader, a, b);
			}
			if (level >= 6) {
				const change = (a, b) => {
					if (vertexShader.split(a).length !== 2) throw Error("Non-unique impulse patch: " + a);
					vertexShader = vertexShader.replace(a, b);
				};
				change("aKind<1.5?.075:.16+seed*.06", "aKind<1.5?0.0:.16+seed*.06");
				const begin = vertexShader.indexOf("if(aKind<1.5){float grow="), end = vertexShader.indexOf("else{float distance=", begin);
				if (begin < 0 || end < 0) throw Error("Missing ray branch");
				vertexShader = vertexShader.slice(0, begin) + `if(aKind<1.5){float reach=(1.25+seed*.8)*${f(preset.burst)}*.70;float travel=.1+age*(9.0+seed*5.0);p=vec3(.1,0,0)+ray*(travel+h*reach);width=(.035+seed*.030)*sin(h*PI);}
 ` + vertexShader.slice(end);
				change("fade=smoothstep(begin,begin+.015,t)*(1.0-smoothstep(end-.13,end,t))", "fade=aKind<1.5?(1.0-smoothstep(.02,.10,t)):smoothstep(begin,begin+.015,t)*(1.0-smoothstep(end-.13,end,t))");
				const fragmentStart = vertexShader.indexOf("if(aKind<3.5){"), fragmentEnd = vertexShader.indexOf("else if(aKind<4.5)", fragmentStart);
				if (fragmentStart < 0 || fragmentEnd < 0) throw Error("Missing fragment branch");
				vertexShader = vertexShader.slice(0, fragmentStart) + `if(aKind<3.5){float begin=.20+seed*.07,age=max(0.0,t-begin),travel=1.45+age*(7.0+seed*4.0)/(1.0+age);float tail=.8+seed*.65+age*.6;float along=max(0.0,travel-tail*(1.0-h));float width=(.010+.035*pow(h,6.0))*smoothstep(0.0,.12,h);p=vec3(.12,0,0)+ray*along+(side*cos(a)+up*sin(a))*width;fade=smoothstep(begin,begin+.025,t)*(1.0-smoothstep(.42+seed*.08,.78,t));}
 ` + vertexShader.slice(fragmentEnd);
				uniforms.uDebrisSlope = { value: 0 };
				uniforms.uDebrisForward = { value: new T.Vector3(1, 0, 0) };
				uniforms.uDebrisSide = { value: new T.Vector3(0, 0, -1) };
				uniforms.uDebrisUp = { value: new T.Vector3(0, 1, 0) };
				vertexShader = "uniform float uDebrisSlope;uniform vec3 uDebrisForward,uDebrisSide,uDebrisUp;\n" + vertexShader;
				change("vec3 center=vec3(.15,0,0)+ray*(.9+age*(3.5+seed*2.0))+vec3(0,.35+age*.9-age*age*3.2,0)", "float spread=(seed-.5)*1.1,drop=.05+seed*.06;float unitLength=sqrt(1.0+spread*spread+drop*drop-2.0*drop*uDebrisSlope);vec3 launch=(uDebrisForward+uDebrisSide*spread-uDebrisUp*drop)/unitLength;float speed=(4.4+seed*2.0)*2.5;vec3 center=uDebrisForward*.9+uDebrisSide*((seed-.5)*.45)-uDebrisUp*.08+launch*(age*speed)-uDebrisUp*(age*age*3.2)");
			}
			if (level >= 6) {
				const change = (a, b) => {
					if (vertexShader.split(a).length !== 2) throw Error("Non-unique spark timing patch: " + a);
					vertexShader = vertexShader.replace(a, b);
				};
				change("aKind<1.5?0.0:.16+seed*.06,end=aKind<1.5?.28:.72+seed*.16;float age=max(0.0,t-begin);", "aKind<1.5?.05:(aId<.5?0.0:seed*.035),end=aKind<1.5?.35:.85+seed*.25;float age=aKind<1.5?max(t-.11,0.0)*(.10/.24):max(0.0,t-begin)*(.56+seed*.10)/(end-begin);");
				change("distance=.3+age*(9.0+seed*5.0)/(1.0+age*1.4)", "distance=.3+1.25*age*(9.0+seed*5.0)/(1.0+age*1.4)");
				change("1.0-smoothstep(.02,.10,t)", "step(.05,t)*(1.0-smoothstep(.11,.22,t))");
				change("1.0-smoothstep(end-.13,end,t)", "1.0-smoothstep(.43+seed*.10,.56+seed*.10,age)");
				change(":smoothstep(begin,begin+.015,t)*(1.0-smoothstep(.43+seed*.10,.56+seed*.10,age))", ":(aId<.5?step(begin,t):smoothstep(begin,begin+.015,t))*(1.0-smoothstep(.43+seed*.10,.56+seed*.10,age))");
				change("float begin=.20+seed*.07,age=max(0.0,t-begin),travel=1.45+age*(7.0+seed*4.0)/(1.0+age)", "float begin=seed*.035,end=.85+seed*.25,age=max(0.0,t-begin)*(.58-seed*.07)/(end-begin),travel=1.45+1.25*age*(7.0+seed*4.0)/(1.0+age)");
				change("smoothstep(begin,begin+.025,t)*(1.0-smoothstep(.42+seed*.08,.78,t))", "smoothstep(begin,begin+.015,t)*(1.0-smoothstep(.22+seed*.01,.58-seed*.07,age))");
			}
			if (level === 6) {
				const previous = "r=sin(h*PI)*(.34+seed*.16);p=center+ray*((h-.5)*(.55+seed*.35))+(side*cos(spin)+up*sin(spin))*r;";
				const smaller = "r=sin(h*PI)*0.4171958472;float sizeSeed=fract(sin(aId*47.17+19.73)*15731.743),rockScale=.1+.2*sizeSeed;p=center+(ray*((h-.5)*0.7188659157)+(side*cos(spin)+up*sin(spin))*r)*rockScale;";
				if (vertexShader.split(previous).length !== 2) throw Error("Non-unique level7 debris size patch");
				vertexShader = vertexShader.replace(previous, smaller);
				const oldFan = "float spread=(seed-.5)*1.1,drop=.05+seed*.06;";
				const newFan = "float yawSeed=fract(sin(aId*31.71+8.13)*21731.17),pitchSeed=fract(sin(aId*63.19+2.47)*9371.63);float scatterBand=mod(aId,5.0);float spread=(yawSeed-.5)*(scatterBand<3.0?.90:1.75);float drop=scatterBand<3.0?(.035+.24*pitchSeed):(.24+.32*pitchSeed);";
				if (vertexShader.split(oldFan).length !== 2) throw Error("Non-unique level7 debris fan patch");
				vertexShader = vertexShader.replace(oldFan, newFan);
				const oldLife = "smoothstep(begin,begin+.035,t)*(1.0-smoothstep(.88+seed*.10,1.25,t))";
				if (vertexShader.split(oldLife).length !== 2) throw Error("Non-unique level7 debris lifetime patch");
				vertexShader = vertexShader.replace(oldLife, "smoothstep(0.0,.035,age)*(1.0-smoothstep(.35,.65,age))");
			}
			const materials = [
				T.AdditiveBlending,
				T.NormalBlending,
				T.NormalBlending
			].map((blending) => new T.ShaderMaterial({
				uniforms,
				vertexShader,
				fragmentShader,
				transparent: true,
				depthWrite: false,
				side: T.DoubleSide,
				forceSinglePass: true,
				blending
			}));
			if (level >= 6) for (const m of materials.slice(1)) m.userData.previewNonEmissive = true;
			const mesh = new T.Mesh(g, materials);
			mesh.name = "preview-added-impact-layers";
			mesh.frustumCulled = false;
			mesh.renderOrder = 6;
			return mesh;
		}
		return upgrade();
	}
	function attachFireballGlow(T, fx) {
		fx.group.userData.fireballGlow = true;
		const pipelines = /* @__PURE__ */ new Map();
		let dead = false;
		function create(renderer) {
			let W = 1, H = 1;
			const resources = [];
			const packedGlow = renderer.extensions.has("EXT_color_buffer_float");
			function target(w, h, depthBuffer = false, packed = packedGlow) {
				const r = new T.WebGLRenderTarget(w, h, {
					type: packed ? T.UnsignedInt101111Type : T.HalfFloatType,
					format: packed ? T.RGBFormat : T.RGBAFormat,
					depthBuffer
				});
				r.texture.colorSpace = T.LinearSRGBColorSpace;
				resources.push(r);
				return r;
			}
			const base = target(1, 1, true, false), emission = target(1, 1, true), blurs = [
				0,
				1,
				2
			].map(() => [target(1, 1), target(1, 1)]);
			const screenScene = new T.Scene(), screenCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), quad = new T.Mesh(new T.PlaneGeometry(2, 2));
			quad.frustumCulled = false;
			screenScene.add(quad);
			resources.push(quad.geometry);
			const vertex = "varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0,1);}";
			function material(fragment, uniforms) {
				const m = new T.ShaderMaterial({
					vertexShader: vertex,
					fragmentShader: fragment,
					uniforms,
					depthTest: false,
					depthWrite: false
				});
				resources.push(m);
				return m;
			}
			const blurMaterial = material(`uniform sampler2D source;uniform vec2 stepSize,prefilter;uniform float extractLight;varying vec2 vUv;
vec3 lightAt(vec2 uv){vec3 c=texture2D(source,uv).rgb;float l=max(c.r,max(c.g,c.b));return c*mix(1.0,smoothstep(.12,.55,l),extractLight);}
vec3 sampleGlow(vec2 uv){if(prefilter.x==0.0)return lightAt(uv);return (lightAt(uv+prefilter*vec2(-.5,-.5))+lightAt(uv+prefilter*vec2(.5,-.5))+lightAt(uv+prefilter*vec2(-.5,.5))+lightAt(uv+prefilter*vec2(.5,.5)))*.25;}
void main(){vec3 c=sampleGlow(vUv)*.227027;c+=(sampleGlow(vUv+stepSize*1.384615)+sampleGlow(vUv-stepSize*1.384615))*.316216;c+=(sampleGlow(vUv+stepSize*3.230769)+sampleGlow(vUv-stepSize*3.230769))*.070270;gl_FragColor=vec4(c,1.0);}`, {
				extractLight: { value: 0 },
				source: { value: null },
				stepSize: { value: new T.Vector2() },
				prefilter: { value: new T.Vector2() }
			});
			const composite = material(`uniform sampler2D baseImage,tightGlow,mediumGlow,wideGlow;uniform vec3 weights;varying vec2 vUv;
void main(){vec3 c=texture2D(baseImage,vUv).rgb+texture2D(tightGlow,vUv).rgb*weights.x+texture2D(mediumGlow,vUv).rgb*weights.y+texture2D(wideGlow,vUv).rgb*weights.z;gl_FragColor=vec4(max(c,vec3(0.0)),1.0);
#include <colorspace_fragment>
}`, {
				baseImage: { value: base.texture },
				tightGlow: { value: blurs[0][1].texture },
				mediumGlow: { value: blurs[1][1].texture },
				wideGlow: { value: blurs[2][1].texture },
				weights: { value: new T.Vector3() }
			});
			composite.uniforms.weights.value.set(.6, .24, .06);
			const black = new T.MeshBasicMaterial({
				color: 0,
				side: T.DoubleSide
			});
			resources.push(black);
			const size = new T.Vector2(), viewport = new T.Vector4(), scissor = new T.Vector4(), clear = new T.Color();
			const originals = [], hidden = [], bloom = [];
			function pass(m, rt) {
				quad.material = m;
				renderer.setRenderTarget(rt);
				renderer.render(screenScene, screenCamera);
			}
			function resize(w, h) {
				if (w === W && h === H) return;
				W = w;
				H = h;
				base.setSize(w, h);
				emission.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
				for (let i = 0; i < 3; i++) {
					const bw = Math.max(1, Math.round(w / (3 * 2 ** i))), bh = Math.max(1, Math.round(h / (3 * 2 ** i)));
					for (const t of blurs[i]) t.setSize(bw, bh);
				}
			}
			return {
				render(scene, camera) {
					const output = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
					renderer.getDrawingBufferSize(size);
					resize(output?.width ?? size.x, output?.height ?? size.y);
					renderer.getViewport(viewport);
					renderer.getScissor(scissor);
					renderer.getClearColor(clear);
					const alpha = renderer.getClearAlpha(), scissorTest = renderer.getScissorTest(), auto = renderer.autoClear, xr = renderer.xr.enabled, tone = renderer.toneMapping, colorSpace = renderer.outputColorSpace, bg = scene.background;
					originals.length = hidden.length = bloom.length = 0;
					const restoreMaterials = () => {
						for (const [o, m] of originals) o.material = m;
						for (let i = hidden.length - 1; i >= 0; i--) {
							const [o, v] = hidden[i];
							o.visible = v;
						}
						for (let i = bloom.length - 1; i >= 0; i--) {
							const [u, v] = bloom[i];
							u.value = v;
						}
						scene.background = bg;
					};
					try {
						renderer.xr.enabled = false;
						renderer.autoClear = true;
						renderer.setScissorTest(false);
						renderer.toneMapping = T.NoToneMapping;
						renderer.outputColorSpace = T.SRGBColorSpace;
						renderer.setRenderTarget(base);
						renderer.render(scene, camera);
						scene.traverse((o) => {
							let owned = false;
							for (let parent = o; parent; parent = parent.parent) if (parent.userData.fireballGlow) {
								owned = true;
								break;
							}
							if (owned) for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
								if (m.userData?.previewNonEmissive) {
									hidden.push([m, m.visible]);
									m.visible = false;
								}
								const u = m.uniforms?.uPreviewBloomPass;
								if (u) {
									bloom.push([u, u.value]);
									u.value = 1;
								}
							}
							else if (o.isMesh) {
								originals.push([o, o.material]);
								o.material = black;
							} else if (o.isLine || o.isPoints || o.isSprite) {
								hidden.push([o, o.visible]);
								o.visible = false;
							}
						});
						scene.background = null;
						renderer.setClearColor(0, 1);
						renderer.setRenderTarget(emission);
						renderer.render(scene, camera);
						restoreMaterials();
						let source = emission.texture, sw = emission.width, sh = emission.height;
						for (const [h, v] of blurs) {
							blurMaterial.uniforms.extractLight.value = source === emission.texture ? 1 : 0;
							blurMaterial.uniforms.source.value = source;
							blurMaterial.uniforms.prefilter.value.set(1 / sw, 1 / sh);
							blurMaterial.uniforms.stepSize.value.set(1 / h.width, 0);
							pass(blurMaterial, h);
							blurMaterial.uniforms.extractLight.value = 0;
							blurMaterial.uniforms.source.value = h.texture;
							blurMaterial.uniforms.prefilter.value.set(0, 0);
							blurMaterial.uniforms.stepSize.value.set(0, 1 / v.height);
							pass(blurMaterial, v);
							source = v.texture;
							sw = v.width;
							sh = v.height;
						}
						renderer.setRenderTarget(output, face, mip);
						renderer.setViewport(output ? output.viewport : viewport);
						renderer.setScissor(output ? output.scissor : scissor);
						renderer.setScissorTest(output ? output.scissorTest : scissorTest);
						quad.material = composite;
						renderer.render(screenScene, screenCamera);
					} finally {
						restoreMaterials();
						renderer.setRenderTarget(null);
						renderer.setViewport(viewport);
						renderer.setScissor(scissor);
						renderer.setScissorTest(scissorTest);
						renderer.setClearColor(clear, alpha);
						renderer.autoClear = auto;
						renderer.xr.enabled = xr;
						renderer.toneMapping = tone;
						renderer.outputColorSpace = colorSpace;
						renderer.setRenderTarget(output, face, mip);
					}
				},
				dispose() {
					for (const resource of resources) resource.dispose();
				}
			};
		}
		fx.render = (renderer, scene, camera) => {
			if (dead) return;
			let p = pipelines.get(renderer);
			if (!p) {
				p = create(renderer);
				pipelines.set(renderer, p);
			}
			p.render(scene, camera);
		};
		const dispose = fx.dispose.bind(fx);
		fx.dispose = () => {
			if (dead) return;
			dead = true;
			for (const p of pipelines.values()) p.dispose();
			pipelines.clear();
			dispose();
		};
	}
	function applyFireballPalette(fx) {
		const hit = fx.group.getObjectByName("lifecycle-impact"), extra = fx.group.getObjectByName("preview-added-impact-layers");
		const colors = [
			"1.0,.68,.16",
			"1.0,.96,.76",
			"1.0,.48,.12",
			"1.0,.68,.18",
			".40,.10,.03",
			"1.0,.56,.10",
			"1.0,.86,.40",
			"1.0,.90,.55",
			".32,.008,.001",
			"1.0,.19,.015",
			"1.0,.63,.12",
			"1.0,.94,.73",
			"1.0,.12,.015",
			"1.0,.68,.13",
			"1.0,.24,.025",
			"1.0,.95,.70",
			"1.0,.18,.01",
			"1.0,.98,.82",
			".95,.075,.005",
			"1.0,.55,.11",
			".65,.14,.015"
		];
		const Color = hit.material.uniforms.uColor.value.constructor, reference = new Color("#ff823e").getHSL({}), current = {};
		const palette = colors.map((rgb) => {
			const source = new Color().setRGB(...rgb.split(",").map(Number));
			return {
				source,
				hsl: source.getHSL({}),
				uniform: { value: source.clone() }
			};
		});
		function sync() {
			hit.material.uniforms.uColor.value.getHSL(current);
			const delta = current.h - reference.h, saturation = reference.s > 0 ? current.s / reference.s : 0;
			for (const p of palette) if (Math.abs(delta) < 1e-9 && Math.abs(saturation - 1) < 1e-9) p.uniform.value.copy(p.source);
			else p.uniform.value.setHSL(p.hsl.h + delta, Math.min(1, p.hsl.s * saturation), p.hsl.l);
		}
		for (const object of [
			hit,
			fx.group.getObjectByName("lifecycle-impact-wisps"),
			fx.group.getObjectByName("lifecycle-contact-glow"),
			extra
		]) for (const m of Array.isArray(object.material) ? object.material : [object.material]) {
			m.uniforms.uColor = hit.material.uniforms.uColor;
			let shader = m.fragmentShader;
			for (let i = 0; i < colors.length; i++) {
				const token = "vec3(" + colors[i] + ")";
				if (shader.includes(token)) {
					const name = "uFirePalette" + i;
					m.uniforms[name] = palette[i].uniform;
					shader = "uniform vec3 " + name + ";\n" + shader.split(token).join(name);
				}
			}
			m.fragmentShader = shader;
			m.needsUpdate = true;
		}
		const setOptions = fx.setOptions.bind(fx);
		fx.setOptions = (...args) => {
			const result = setOptions(...args);
			sync();
			return result;
		};
		sync();
	}

return upgradeFireball;
}
