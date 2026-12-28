// Vendored from 00vchannel/00GameDevs-VFX-Library @ c3aaa68745cd712c7aee22b79733e6100cc2407a, runtime/legacy.js (base-runtime)
// MIT, see LICENSE. Changed: the module wrapper is a function that takes three and the
// builders of the effects that use this one, so a game ships only the builders it calls.
const none = () => false;
export default function load(three, { buildBillowingAirburstEffect = none, buildInkExplosionEffect = none, buildDarkchainEffect = none, buildGoldenChainEffect = none, buildArcaneArrowRainEffect = none, buildSpatialSweepEffect = none, buildAzureSweepEffect = none, buildBlackHoleEffect = none, buildGrassEffect = none, buildUtilityEffect = none, upgradeFireball } = {}) {
	function createBaseEffect(spec, options = {}) {
		const kind = spec.kind;
		const variant = spec.variant;
		const quantityDefault = {
			"0:3": 3,
			"1:1": 4,
			"1:3": 6,
			"3:1": 12,
			"3:3": 9,
			"3:4": 5,
			"2:4": 9,
			"2:5": 3,
			"2:6": 4,
			"2:7": 3,
			"3:7": 10,
			"2:8": 7,
			"3:8": 13,
			"7:0": 7,
			"7:1": 4,
			"1:5": 9,
			"3:9": 14,
			"3:10": 9,
			"1:6": 8
		}[`${kind}:${variant}`] ?? 1;
		const toon = spec.renderStyle === "toon" && (kind === 3 || kind === 4);
		const cap = spec.id === "golden-chain-rain" ? 512 : Math.min(kind === 5 ? 128 : 1024, Math.max(1, spec.maxParticles));
		const group = new three.Group();
		group.name = spec.id;
		let settings = {
			...spec.id === "golden-chain-rain" ? { spriteChains: true } : {},
			color: spec.color,
			size: spec.sizeRange?.default ?? 1,
			density: spec.defaultDensity ?? .5,
			speed: 1,
			detail: spec.detailRange?.default ?? 1,
			...spec.quantity ? { quantity: spec.quantity.default } : {},
			...spec.spread ? { spread: spec.spread.default } : {},
			...spec.crackBloomSpread ? { crackBloomSpread: spec.crackBloomSpread.default } : {},
			...spec.crackBloom ? { crackBloom: spec.crackBloom.default } : {},
			...spec.textureDensity ? { textureDensity: spec.textureDensity.default } : {},
			...spec.panelCount ? { panelCount: spec.panelCount.default } : {},
			...options
		};
		let time = 0, disposed = false, travelSpeed = 0, endpoints = null, count = 0;
		const direction = new three.Vector3(1, 0, 0);
		const axis = new three.Vector3(1, 0, 0);
		const scratch = new three.Vector3();
		const geometries = /* @__PURE__ */ new Set();
		const materials = /* @__PURE__ */ new Set();
		const allocations = [];
		const animated = [];
		const variation = spec.id === "billowing-airburst" ? {
			seed: three.random() * 4294967296 >>> 0,
			reset: null
		} : null;
		const coreParts = [];
		const stagePlanes = [];
		const stageOpaque = [];
		function corePart(object, axes = "xyz", pivot = 0) {
			coreParts.push({
				object,
				axes,
				pivot,
				scale: object.scale.clone(),
				position: object.position.clone()
			});
			return object;
		}
		const uniforms = {
			uTime: { value: 0 },
			uColor: { value: new three.Color() },
			uCrackBloomSpread: { value: spec.crackBloomSpread?.default ?? 1 },
			uCrackBloom: { value: spec.crackBloom?.default ?? .15 },
			uSpriteChains: { value: 0 },
			uTextureDensity: { value: spec.textureDensity?.default ?? 1 },
			uPanelCount: { value: spec.panelCount?.default ?? 0 },
			uQuantity: { value: quantityDefault },
			uSpread: { value: 1 },
			uStretch: { value: 1 },
			uSize: { value: 1 },
			uDetail: { value: 1 },
			uDensity: { value: .5 }
		};
		const durations = {
			0: [.35, .8],
			1: [variant === 2 ? 1.6 : .4, .6],
			2: [.7, 1],
			4: [1.1, 1.4],
			5: [.5, 1.2]
		};
		const fallback = spec.burst ? [spec.duration * .1, spec.duration * .45] : durations[kind] ?? [.3, .8];
		const lifecycle = {
			start: Math.max(.001, Number(spec.lifecycle?.start) || fallback[0]),
			end: Math.max(.001, Number(spec.lifecycle?.end) || fallback[1])
		};
		if (Number.isFinite(spec.lifecycle?.hitEnd) && spec.lifecycle.hitEnd > 0) lifecycle.hitEnd = spec.lifecycle.hitEnd;
		let phase = "starting", endTime = 0, stopTime = -1, endStart = 1, impact = false;
		const lifeUniforms = {
			uLifeStage: { value: 0 },
			uLifeStart: { value: 0 },
			uLifeEnd: { value: 0 },
			uLifeOrigin: { value: 1 },
			uStopTime: { value: -1 },
			uEndDuration: { value: lifecycle.end },
			uImpact: { value: 0 },
			uImpactAge: { value: 0 },
			uImpactProgress: { value: 0 },
			uEmitterTime: { value: 0 }
		};
		const clipToGroup = new three.Matrix4(), groupToClip = new three.Matrix4();
		let lastRenderFrame = -1, lastCamera = null;
		const lifeVertex = `
    uniform float uLifeStage,uLifeStart,uLifeEnd,uLifeOrigin;
    uniform mat4 uClipToGroup,uGroupToClip;
    varying vec3 vStagePosition;varying float vStagePart;
    vec3 stageShape(vec3 p,float s,float e,float part){
      float grow=s*s*(3.0-2.0*s),curl=(1.0-grow);
      #if KIND == 0
        float tail=1.0-smoothstep(-1.4,.25,p.x);
        #if VARIANT == 0
          p.yz*=mix(.22,1.0,grow);p.x=mix(p.x*.38-.16,p.x,grow);
          p.y+=sin(p.x*4.5+s*7.0)*curl*.15;
        #elif VARIANT == 1
          p.x*=mix(1.3,1.0,grow);p.yz*=mix(.08,1.0,grow);
        #elif VARIANT == 2 || VARIANT == 4
          float assemble=ceil((atan(p.z,p.y)+3.14159)*3.0)*.028;
          p.yz*=1.0+curl*(.8+assemble);p.x-=curl*(.2+assemble);
        #elif VARIANT == 3
          p.yz*=1.0+curl*.8;p.x+=sin(p.y*7.0)*curl*.4;
        #elif VARIANT == 5
          p.z+=sin(p.x*4.0)*curl*.75;p.x-=curl*.5;
        #else
          p.yz*=1.0+curl*.85;float turn=curl*2.4;
          p.yz=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*p.yz;
        #endif
        p.x-=e*tail*1.6;p.yz*=1.0-e*.75;
      #elif KIND == 1
        // Range is revealed in fragments; endpoints never change coordinates.
        p.yz*=mix(.35,1.0,grow)*(1.0-e*.7);
      #elif KIND == 2
        float r=length(p.xz),a=atan(p.z,p.x);
        float cell=floor((a+3.14159)*3.0);float stagger=smoothstep(.04+fract(part*.37+cell*.13)*.2,.9,e);
        #if VARIANT == 0
          p.y+=curl*(.15+sin(a*5.0)*.08);float returnTime=smoothstep(.0,.72,e);float turn=returnTime*.8;p.xz=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*p.xz;p.xz*=1.0-returnTime*.95;p.y=mix(p.y,.06,returnTime)+sin(returnTime*3.14159)*.32;
        #elif VARIANT == 1
          p.y*=grow*(1.0-stagger*.8);p.y+=sin(stagger*3.14159)*.16;p.xz*=1.0+stagger*.1;
        #elif VARIANT == 2
          vec2 cellCenter=(floor(p.xz*2.5)+.5)/2.5;vec2 local=p.xz-cellCenter;float tumble=stagger*(1.0+fract(cell*.71)*2.0);p.xz=cellCenter*(1.0+stagger*.65)+local*cos(tumble);p.y+=local.x*sin(tumble)+sin(stagger*3.14159)*(.25+fract(cell*.71)*.45)-stagger*stagger*.35;p.xz*=mix(.7,1.0,grow);
        #elif VARIANT == 3
          p.y*=grow;float release=smoothstep(fract(cell*.37)*.2,.72,e);p*=1.0+release*.4;p.y+=release*(.12+max(0.0,p.y)*.4);
        #elif VARIANT == 4
          p.y*=grow;p.xz*=1.0+stagger*.32;p.y-=stagger*stagger*max(0.0,p.y)*.9;p.x+=sin(part*3.1)*stagger*.18;
        #elif VARIANT == 5
          p.y*=grow;float release=smoothstep(.02+fract(part*.31)*.2,.72,e);float loosen=release*(.4+max(0.0,p.y)*.7);p.xz+=vec2(cos(part*2.4),sin(part*2.4))*loosen;p.y+=sin(release*3.14159)*.28-release*release*.55;
        #elif VARIANT == 6
          float height=max(0.0,p.y);float retract=smoothstep(.0,.9,e);float bend=retract*height*2.1;float turn=curl*2.7+retract*.4;
          p.xz=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*p.xz;p.xz*=1.0-retract*.3;p.xz+=vec2(cos(a),sin(a))*(cos(bend)-1.0)*height*.45;
          p.y=grow*(height*cos(bend)*(1.0-retract*.5)+min(p.y,0.0));
        #elif VARIANT == 7
          float slide=smoothstep(.04+(.5+.5*sin(a*3.0))*.25,.9,e);p.y*=grow*(1.0-slide);p.y+=sin(slide*3.14159)*(.08+.06*sin(a*2.0));p.xz*=1.0-slide*.83;
        #else
          float pop=smoothstep(.08+fract(part*.41)*.25,.65+fract(part*.41)*.25,e);p.y*=grow*(1.0-pop*.85);p.xz*=mix(.55,1.0,grow)*(1.0+sin(pop*3.14159)*.65);
        #endif
      #elif KIND == 3
        float radius=length(p.xz),angle=atan(p.z,p.x);
        #if VARIANT == 2
          float crest=sin(radius*5.0-e*5.0+sin(angle*5.0));p.y+=crest*sin(e*3.14159)*.18;p.xz*=1.0+e*.12;
        #elif VARIANT == 4
          float h=max(0.0,p.y+1.3);p.z+=sin(h*4.0-e*6.0)*e*.4;p.y+=cos(h*3.5-e*5.0)*e*.24;p.x*=1.0+e*.2;
        #elif VARIANT == 5
          p.x+=sin(p.y*25.0+floor(e*17.0))*e*.07;p.z+=sin(p.y*18.0-floor(e*13.0))*e*.06;
        #elif VARIANT == 6
          float h=max(0.0,p.y+1.3);float roll=e*3.8+radius*2.0;p.y+=sin(roll)*h*.7;p.xz*=1.0+sin(roll)*h*.15;
        #elif VARIANT == 7
          float ray=length(p);p*=1.0-e*.22;p.y+=sin(ray*7.0+e*8.0)*e*.04;
        #endif
      #elif KIND == 4
        float h=clamp((p.y+1.4)/3.4,0.0,1.0);
        // 大範圍捲流向內聚攏；正常持續及收尾（s=1）保持原來的變形。
        float gather=curl*(1.0-smoothstep(0.0,.6,e));
        p.y=-1.4+(p.y+1.4)*(1.0+gather*.10);
        float turn=gather*(1.0-h)*.55-e*.45;p.xz=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*p.xz;p.xz*=1.0+gather*.45+e*.18;
        #if VARIANT == 1
          p.y=max(-1.38,p.y-e*e*h*.7);
        #endif
      #elif KIND == 5
        #if VARIANT == 1
          p.xz*=mix(.18,1.0,grow)*(1.0+e*.18);
        #else
          p.y=-1.4+(p.y+1.4)*mix(.2,1.0,grow);
        #endif
      #endif
      return p;
    }
  `;
		const lifeFragment = `
    uniform float uLifeStage,uLifeStart,uLifeEnd,uLifeOrigin,uImpact;
    varying vec3 vStagePosition;varying float vStagePart;
    float phaseCoverage(vec3 p){
      float s=uLifeStart,e=uLifeEnd;
      float a=atan(p.z,p.x),r=length(p.xz);
      float start=1.0,end=1.0;
      #if KIND == 0
        #if VARIANT == 0
          float curl=sin(p.x*6.0+p.y*5.0+s*9.0)*.06;
          start=smoothstep(0.0,.18,s)*smoothstep(-.12,.12,s-(.15+clamp(-p.x,0.0,3.0)*.2+curl));
        #elif VARIANT == 1
          start=smoothstep(.0,.12,s)*smoothstep(-.1,.1,s-abs(p.x)*.24);
        #elif VARIANT == 2 || VARIANT == 4
          start=smoothstep(-.08,.08,s-(.12+fract(atan(p.z,p.y)*1.7)*.56));
        #elif VARIANT == 3
          start=smoothstep(-.12,.12,s-(.1+fract(p.x*.8+p.y)*.55));
        #elif VARIANT == 5
          start=smoothstep(-.13,.13,s-(.15+clamp(-p.x,0.0,2.0)*.25));
        #else
          start=smoothstep(-.13,.13,s-(.1+fract(atan(p.z,p.y)*.5-p.x*.3)*.6));
        #endif
        end=1.0-smoothstep(0.0,uImpact>.5?.28:.9,e);
      #elif KIND == 1
        float x=clamp((p.x+2.4)/4.8,0.0,1.0);
        start=smoothstep(-.08,.08,s*1.16-.08-x);
        end=smoothstep(-.14,.05,x-e*1.22+.12)*(1.0-smoothstep(.78,1.0,e));
      #elif KIND == 2
        float pattern=0.0;
        #if VARIANT == 0
          pattern=.1+r*.25+sin(a*5.0)*.08;
        #elif VARIANT == 1
          pattern=.12+fract(a/6.28318*5.0)*.22+r*.2;
        #elif VARIANT == 2
          pattern=.1+r*.25+abs(sin(a*3.0))*.1;
        #elif VARIANT == 3
          pattern=.12+max(abs(p.x),abs(p.z))*.27+max(0.0,p.y)*.18;
        #elif VARIANT == 4
          pattern=.1+fract(floor(p.x*3.0)+floor(p.z*3.0)*.38)*.35+max(0.0,p.y)*.2;
        #elif VARIANT == 5
          pattern=.14+fract(a/6.28318*3.0)*.3+max(0.0,p.y)*.2;
        #elif VARIANT == 6
          pattern=.08+r*.18+max(0.0,p.y)*.25;
        #elif VARIANT == 7
          pattern=.1+(1.7-r)*.25+abs(sin(a*1.5))*.12;
        #else
          pattern=.12+r*.2+sin(a*3.0)*.1;
        #endif
        pattern=clamp(pattern,.08,.75);
        start=smoothstep(-.08,.08,s-pattern);
        end=1.0-smoothstep(-.12,.12,e-(.18+pattern*.75));
        #if VARIANT == 0
          end=1.0-smoothstep(.64,.98,e);
        #elif VARIANT == 5 || VARIANT == 6 || VARIANT == 7
          end=1.0-smoothstep(.55,.98,e);
        #endif
        if(e>0.0){
          #if VARIANT == 1
            float ash=.5+.5*sin(p.x*31.0+p.z*23.0+sin(p.x*17.0)*3.0);end*=smoothstep(e*.7-.1,e*.7+.12,ash);
          #elif VARIANT == 3
            float sector=fract(a*1.4324);float gap=smoothstep(.03,.38,e)*.22;end*=smoothstep(gap,gap+.025,sector)*(1.0-smoothstep(1.0-gap-.025,1.0-gap,sector));
          #elif VARIANT == 2 || VARIANT == 4
            vec2 tile=abs(fract(p.xz*2.5)-.5);float crack=max(tile.x,tile.y);end*=1.0-smoothstep(.5-e*.25,.51-e*.25,crack);
          #elif VARIANT == 7
            float grain=.5+.5*sin(p.x*19.0+sin(p.z*15.0)*2.0);end*=mix(1.0,smoothstep(e*.65-.12,e*.65+.15,grain),smoothstep(.5,.9,e));
          #elif VARIANT == 8
            float pop=smoothstep(.08+fract(vStagePart*.41)*.25,.65+fract(vStagePart*.41)*.25,e);end*=1.0-smoothstep(.015,.08,max(0.0,p.y)-(.9-pop*1.5));
          #endif
        }
      #elif KIND == 3
        if(e>0.0){
          #if VARIANT == 2
            float breakUp=.5+.5*sin(a*7.0+sin(a*3.0)+p.y*5.0);end=smoothstep(e*.6-.1,e*.6+.12,breakUp);
          #elif VARIANT == 4
            float flame=.5+.5*sin(p.x*7.0+sin(p.y*5.0-e*9.0)*2.0+p.z*3.0);end=smoothstep(e*.82-.08,e*.82+.09,flame);
          #elif VARIANT == 5
            float segment=floor(p.y*3.0);float discharge=.5+.5*sin(segment*4.7+floor(e*13.0)*2.9);end=mix(smoothstep(.32,.55,discharge)*(1.0-smoothstep(.1,.55,e)),1.0,1.0-smoothstep(-.9,-.3,p.y));
          #elif VARIANT == 6
            float foam=.5+.5*sin(a*11.0+sin(p.y*9.0+e*8.0)+r*4.0);end=smoothstep(e*.88-.08,e*.88+.12,foam);
          #elif VARIANT == 7
            float ray=length(p);float streak=.5+.5*sin(a*9.0+floor(e*9.0)*2.4);end=1.0-smoothstep((1.0-e)*3.0+.2,(1.0-e)*3.0+.5,ray);end*=mix(.2,1.0,streak);
          #endif
        }
      #elif KIND == 4
        float h=clamp((p.y+1.4)/3.4,0.0,1.0);
        start=smoothstep(0.0,.13,s);
        end=1.0-smoothstep(.45,1.0,e);
      #elif KIND == 5
        start=smoothstep(.0,.25,s);
        end=1.0-smoothstep(.35,1.0,e);
      #endif
      return start*end;
    }
  `;
		function installLifecycle() {
			if (spec.burst && !(kind === 3 && variant === 2)) return;
			for (const material of materials) {
				if (material.userData.ownLifecycle) continue;
				if (kind === 0 && !material.transparent) stageOpaque.push(material);
				const part = material.vertexShader.includes("attribute float aPhase") ? "aPhase" : material.vertexShader.includes("attribute vec4 seed") ? "seed.x*37.0" : "0.0";
				if (kind === 2 && [
					0,
					2,
					3,
					5,
					6,
					7,
					8
				].includes(variant)) {
					material.vertexShader = material.vertexShader.replace(/\buTime\b/g, "uEmitterTime");
					material.fragmentShader = material.fragmentShader.replace(/\buTime\b/g, "uEmitterTime");
				}
				const vertex = material.vertexShader.replace(/void\s+main\s*\(\s*\)/, "void steadyMain()");
				const fragment = material.fragmentShader.replace(/void\s+main\s*\(\s*\)/, "void steadyMain()");
				material.uniforms = {
					...material.uniforms,
					...lifeUniforms,
					uClipToGroup: { value: clipToGroup },
					uGroupToClip: { value: groupToClip }
				};
				material.vertexShader = lifeVertex + vertex + `
        void main(){steadyMain();vStagePosition=vec3(0.0);vStagePart=${part};if(uLifeStage==1.0)return;
          vec4 p=uClipToGroup*gl_Position;p/=p.w;vStagePosition=p.xyz;
          gl_Position=uGroupToClip*vec4(stageShape(p.xyz,uLifeStart,uLifeEnd,vStagePart),1.0);
        }`;
				material.fragmentShader = lifeFragment + fragment + `
        void main(){steadyMain();if(uLifeStage==1.0)return;
          float coverage=phaseCoverage(vStagePosition);
          if(coverage<.004)discard;gl_FragColor.a*=coverage;
          #if KIND == 1 && VARIANT == 4
            float radius=length(vStagePosition.yz);float core=1.0-smoothstep(.04,.22,radius);float atEnd=smoothstep(1.65,2.05,abs(vStagePosition.x));
            float petal=floor((atan(vStagePosition.z,vStagePosition.y)+3.14159)*.955);float release=smoothstep(.15+fract(petal*.381)*.3,.85,uLifeEnd);
            gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(1.0,.97,.81),core*.75);
            gl_FragColor.a*=mix(.55+.45*core,1.0-release,atEnd);
            gl_FragColor.a*=1.0-atEnd*smoothstep(.35,.9,uLifeEnd)*smoothstep(.05,.55,radius);
          #elif KIND == 2 && VARIANT == 1
            gl_FragColor.rgb*=1.0-uLifeEnd*.75;
          #elif KIND == 4 && VARIANT == 2
            gl_FragColor.rgb*=1.0-uLifeEnd*.6;
          #elif KIND == 3 && VARIANT == 6
            gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(.8,.94,1.0),uLifeEnd*.65);
          #endif
        }`;
			}
			if (kind === 2) {
				for (const object of group.children) if (object.geometry.type === "PlaneGeometry") {
					const old = object.geometry, p = old.parameters, split = new three.PlaneGeometry(p.width, p.height, 24, 24), combined = new three.BufferGeometry();
					const offset = old.attributes.position.count;
					for (const key of [
						"position",
						"normal",
						"uv"
					]) combined.setAttribute(key, new three.Float32BufferAttribute([...old.attributes[key].array, ...split.attributes[key].array], old.attributes[key].itemSize));
					combined.setIndex([...old.index.array, ...Array.from(split.index.array, (x) => x + offset)]);
					stagePlanes.push({
						geometry: combined,
						steady: old.index.count,
						transition: split.index.count
					});
					object.geometry = combined;
					geometries.delete(old);
					old.dispose();
					split.dispose();
					geometries.add(combined);
				}
			}
			for (const object of group.children) object.onBeforeRender = (renderer, scene, camera) => {
				if (phase === "active") return;
				if (lastRenderFrame !== renderer.info.render.frame || lastCamera !== camera) {
					groupToClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(group.matrixWorld);
					clipToGroup.copy(groupToClip).invert();
					lastRenderFrame = renderer.info.render.frame;
					lastCamera = camera;
				}
				object.material.uniformsNeedUpdate = true;
			};
		}
		const noise = `
    float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
    float noise2(vec2 p) {
      vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
    }
    float fbm(vec2 p) { return noise2(p)*0.57+noise2(p*2.07+3.1)*0.29+noise2(p*4.13-1.7)*0.14; }
    float band(float x,float width) { return 1.0-smoothstep(width,width+0.004,abs(x)); }
    #define PI 3.14159265359
  `;
		const projectileToon = `
    float toonStep(float edge,float x){float aa=max(fwidth(x),.008);return smoothstep(edge-aa,edge+aa,x);}
    vec3 toonShade(vec3 tint,float light){
      vec3 c=mix(tint*.28,tint*1.08,toonStep(.40,light));
      return mix(c,mix(tint,vec3(1.0),.53)*1.15,toonStep(.69,light));
    }
  `;
		const flow = `
    vec3 noiseGradient(vec2 p){
      vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f),du=6.0*f*(1.0-f);
      float a=hash(i),b=hash(i+vec2(1,0)),c=hash(i+vec2(0,1)),d=hash(i+vec2(1,1));
      return vec3(mix(mix(a,b,u.x),mix(c,d,u.x),u.y),du.x*mix(b-a,d-c,u.y),du.y*mix(c-a,d-b,u.x));
    }
    vec3 curlFlow(vec3 p,float t){
      // A=(N(y,z),N(z,x),N(x,y)) 的解析 curl；所有元件取樣同一空間。
      vec3 ax=noiseGradient(p.yz+vec2(7.3-t*0.22,1.7+t*0.11));
      vec3 ay=noiseGradient(p.zx+vec2(13.1+t*0.13,5.4-t*0.19));
      vec3 az=noiseGradient(p.xy+vec2(2.9-t*0.16,17.2+t*0.14));
      return vec3(az.z-ay.y,ax.z-az.y,ay.z-ax.y)*0.65;
    }
  `;
		const flame = `
    vec3 flameErosion(vec2 uv,float t,float seed){
      vec2 p=vec2(uv.x+uv.y*0.65,uv.y);
      float warp=noise2(p*vec2(3.1,2.7)+vec2(seed,t*-0.31));
      p.x+=(warp-0.5)*0.6;
      float broad=noise2(p*vec2(4.0,2.2)+vec2(seed*3.7,-t*0.85));
      float fine=noise2(p*vec2(10.5,5.0)+vec2(seed*7.1,-t*1.35));
      float erosion=broad*0.72+fine*0.28;
      float interior=1.0-abs(uv.x*2.0-1.0);
      float shape=interior-(1.0-erosion)*0.67;
      float aa=max(fwidth(shape)*0.8,0.018);
      float mask=smoothstep(-aa,aa+0.07,shape);
      float heat=clamp(shape*0.9+broad*0.25,0.0,1.0);
      float edge=exp(-abs(shape)*24.0)*smoothstep(0.28,0.58,erosion);
      return vec3(mask,heat,edge);
    }
    vec3 flameColor(vec3 tint,float heat){
      vec3 c=mix(tint*0.065,tint*1.35,smoothstep(0.06,0.48,heat));
      return mix(c,tint*1.6+vec3(1.0,0.85,0.50),smoothstep(0.48,0.84,heat));
    }
  `;
		const smokeLight = `
    vec2 smokeOptics(vec2 q,vec2 densityGradient,float density,vec3 lightDir){
      float dome=sqrt(max(0.015,1.0-dot(q,q)));
      vec3 n=normalize(vec3(q-densityGradient*0.13,dome));
      float wrap=clamp(dot(n,lightDir)*0.7+0.3,0.0,1.0);
      float thickness=dome*(0.3+density*1.1);
      float transmission=exp(-thickness*1.7);
      float rim=pow(1.0-dome,2.0)*wrap*0.20;
      return vec2((0.16+wrap*0.70)*mix(0.55,1.0,transmission)+rim,1.0-exp(-thickness*1.8));
    }
  `;
		const output = `
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  `;
		const surfaceVertex = `
    varying vec2 vUv;
    void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}
  `;
		const styleToon = `
    float styleStep(float edge,float value){float aa=max(fwidth(value),.012);return smoothstep(edge-aa,edge+aa,value);}
    vec3 styleColor(vec3 tint,float light){
      vec3 c=mix(tint*.22,tint*.72,styleStep(.38,light));
      return mix(c,mix(tint,vec3(1.0),.38)*1.04,styleStep(.70,light));
    }
    vec3 styleHeat(vec3 tint,float heat){
      vec3 c=mix(tint*.24,tint*1.05,styleStep(.38,heat));
      return mix(c,mix(tint,vec3(1.0,.88,.51),.62),styleStep(.70,heat));
    }
  `;
		function shader(fragmentShader, vertexShader = surfaceVertex, extra = {}, additive = true, defines = {}) {
			const material = new three.ShaderMaterial({
				uniforms: {
					...uniforms,
					...lifeUniforms,
					...extra
				},
				defines: {
					KIND: kind,
					VARIANT: variant,
					TOON: toon ? 1 : 0,
					...defines
				},
				vertexShader: "uniform float uSize;\n" + vertexShader,
				fragmentShader: "uniform float uDetail;\n" + (toon ? styleToon : "") + fragmentShader,
				transparent: true,
				depthWrite: false,
				side: three.DoubleSide,
				blending: additive && !toon ? three.AdditiveBlending : three.NormalBlending
			});
			materials.add(material);
			return material;
		}
		function mesh(geometry, material, order = 1) {
			geometries.add(geometry);
			const object = new three.Mesh(geometry, material);
			object.frustumCulled = false;
			object.renderOrder = order;
			group.add(object);
			return object;
		}
		function electricBlend(material) {
			material.blending = three.CustomBlending;
			material.blendSrc = three.OneFactor;
			material.blendDst = three.OneMinusSrcAlphaFactor;
			return material;
		}
		function instanced(base, maximum, weight, material, order = 1) {
			const geometry = new three.InstancedBufferGeometry();
			if (base.index) geometry.setIndex(base.index.clone());
			for (const key of Object.keys(base.attributes)) geometry.setAttribute(key, base.attributes[key].clone());
			base.dispose();
			const seeds = new Float32Array(maximum * 4);
			let state = (spec.seed ?? ((spec.index ?? 0) + 1) * 9187) + allocations.length * 311;
			for (let i = 0; i < seeds.length; i++) {
				state = state * 1664525 + 1013904223 >>> 0;
				seeds[i] = state / 4294967296;
			}
			geometry.setAttribute("seed", new three.InstancedBufferAttribute(seeds, 4));
			allocations.push({
				geometry,
				weight,
				maximum
			});
			return mesh(geometry, material, order);
		}
		const particleVertex = `
    attribute vec4 seed;
    uniform float uStopTime,uEndDuration,uQuantity,uSpread;
    uniform float uTime;
    uniform float uStretch;
    varying vec2 vUv;
    varying float vAlpha;
    varying float vSeed;
    varying float vLife;
    varying float vLight;
    ${noise}
    ${flow}
    varying vec3 vKeyLight;
    void main(){
      vKeyLight=normalize(mat3(viewMatrix)*vec3(-0.45,0.8,0.55));
      vUv=uv;vSeed=seed.w;vLight=1.0;
      float t=uTime,a=seed.x*PI*2.0,r=sqrt(seed.z);
      float life=fract(seed.y+t*0.35);
      vec3 p=vec3(0.0);vec2 shape=vec2(1.0);
      float size=0.05+seed.w*0.06;
      vAlpha=0.8;vLife=life;
      #if CLOUD == 1
        #if KIND == 3
          float age=clamp(t/2.8,0.0,1.0);
          float rise=1.0-exp(-t*4.0);
          float crown=step(0.35,seed.y);
          float expansion=(0.25+rise*1.2)*(0.25+seed.z*0.75);
          p=vec3(cos(a)*expansion*crown,-1.36+rise*(0.5+seed.y*2.45)+age*0.3,sin(a)*expansion*crown);
          p.xz+=vec2(sin(t*1.5+a),cos(t*1.7+a))*age*0.25;
          size=(0.3+rise*0.85)*(0.6+seed.w*0.7);
          vAlpha=smoothstep(0.02,0.18,t)*pow(1.0-age,1.2)*0.72;
          vLife=age;vLight=max(0.0,1.0-t*0.65)*(1.0-crown*seed.y*0.5);
          #if VARIANT == 1
            p=vec3(cos(a)*r*(0.3+age*1.5),-1.3+rise*(seed.y*0.6)+age*0.4,sin(a)*r*(0.3+age*1.5));size*=0.6;vAlpha*=0.28;
            #if TOON == 1
              float expand=smoothstep(.02,.34,t);p=vec3(cos(a)*r*expand*2.2,-1.24+seed.y*.35*expand,sin(a)*r*expand*2.2);p.y=-1.2+(p.y+1.2)*uSize;p.xz*=uSize;
              size=.6+seed.w*.8;shape=vec2(1.4,.65);vAlpha=smoothstep(.01,.13,t)*(1.0-smoothstep(.3,.85,t))*.12;
            #endif
          #elif VARIANT == 2
            float front=(1.0-exp(-t*2.3))*2.55;float scatter=front*(0.35+seed.z*0.7);p=vec3(cos(a)*scatter,-1.35+sin(age*PI)*(0.12+seed.y*0.40),sin(a)*scatter);size*=0.65;shape=vec2(1.7,0.65);vAlpha*=0.42;
          #elif VARIANT == 3
            p.xz*=1.5;p.y=-1.3+age*0.6+seed.y*0.35;size*=0.75;vAlpha*=0.55;
          #endif
        #else
          float h=uStopTime<0.0?fract(seed.y+t*0.15):min(1.0,fract(seed.y+uStopTime*0.15)+(t-uStopTime)/uEndDuration);
          float spread=0.18+pow(h,0.8)*0.7;
          p=vec3(cos(a+h*4.0)*r*spread+sin(h*5.0+t*0.4)*0.25,h*3.5-1.4,sin(a+h*4.0)*r*spread);
          size=(0.48+h*0.95)*(0.75+seed.w*0.45);
          vAlpha=sin(h*PI)*0.5;vLife=h;
          #if VARIANT == 1
            p=vec3(cos(a+t*0.08)*r*2.0,-1.12+seed.y*0.45,sin(a+t*0.08)*r*1.6);
            size=0.9+seed.w*1.0;shape=vec2(1.5,0.6);vAlpha=0.23;vLife=seed.y;
          #elif VARIANT == 2
            h=uStopTime<0.0?fract(seed.y+t*0.48):min(1.0,fract(seed.y+uStopTime*0.48)+(t-uStopTime)/uEndDuration);
            p=vec3(cos(a+h*7.0)*h*h*0.85,h*3.6-1.4,sin(a+h*7.0)*h*h*0.65);
            size=0.18+h*0.9;shape=vec2(1.0,1.25);vAlpha=sin(h*PI)*0.34;vLife=h;
          #elif VARIANT == 3
            float age=clamp(t/3.5,0.0,1.0),expand=1.0-exp(-t*3.2);
            p=vec3(cos(a)*r*expand*1.55,-0.8+seed.y*expand*1.6+age*0.6,sin(a)*r*expand*1.55);
            size=(0.3+expand*0.85)*(0.6+seed.w*0.6);
            vAlpha=smoothstep(0.0,0.15,t)*pow(1.0-age,1.5)*0.6;vLife=age;
          #endif
        #endif
      #else
        #if KIND == 0
          life=fract(seed.y+t*0.65);
          p=vec3(0.85-life*3.6,sin(a)*r*(0.05+life*0.38),cos(a)*r*(0.05+life*0.38));
          size=0.04+seed.w*0.1;vAlpha=pow(1.0-life,1.5);shape=vec2(2.6,0.6);
          #if VARIANT == 0
            p=vec3(0.65-life*(2.8+seed.z*0.7),sin(a)*r*(0.16+life*0.50),cos(a)*r*(0.16+life*0.50));p.y+=sin(life*9.0-t*5.0+a)*life*0.24;size=0.018+seed.w*0.052;vAlpha=sin(life*PI)*pow(1.0-life,1.2)*0.65;shape=vec2(2.3,0.45);
          #elif VARIANT == 1
            p.yz*=0.9;shape=vec2(4.8,0.3);p.yz+=vec2(cos(a),sin(a))*sin(life*PI)*0.14;vAlpha*=0.2+0.8*step(0.45,sin(life*24.0+t*12.0+seed.z*9.0));
          #elif VARIANT == 2
            shape=vec2(2.2,0.6);p.yz*=1.25;p.y-=life*life*0.4;size*=0.42;vAlpha*=0.35+0.35*pow(max(0.0,sin(t*4.0+seed.z*31.0)),6.0);
          #else
            float spiral=life*12.0-t*3.0+(uQuantity==3.0?floor(seed.x*3.0)*2.094:floor(seed.x*uQuantity)*6.283185307/uQuantity);
            p.yz=vec2(cos(spiral),sin(spiral))*((0.26*mix(uSize,1.0,smoothstep(0.0,0.35,life))+life*0.16)*uSpread)+p.yz*0.07;
            shape=vec2(2.0,0.6);
          #endif
        #elif KIND == 1
          float phase=fract(seed.y+t*1.7);
          if(seed.x<0.26){
            p=vec3(-2.4+phase*0.45/uStretch,cos(a)*phase*0.4,sin(a)*phase*0.4);
            vAlpha=1.0-phase;size=0.04;shape=vec2(2.0,0.65);
          }else if(seed.x>0.58){
            float spread=phase*(0.3+seed.z*0.8);
            p=vec3(2.4-phase*(0.2+seed.w*0.65)/uStretch,cos(a)*spread,sin(a)*spread);
            vAlpha=pow(1.0-phase,1.3);shape=vec2(1.0,3.0);size=0.025+seed.w*0.045;
          }else{
            p=vec3((phase-0.5)*4.8,cos(a+t*4.0)*0.12*r,sin(a+t*4.0)*0.12*r);
            vAlpha=0.6;shape=vec2(2.7,0.5);
          }
          #if VARIANT == 2
            float cycle=t,charge=min(cycle/1.52,1.0),release=smoothstep(1.52,1.60,cycle);
            if(seed.x<0.58){float incoming=fract(seed.y+t*(0.45+charge*0.6));float radius=(1.0-incoming)*(0.35+seed.z*0.75);float angle=a-t*2.0;p=vec3(-2.4-(1.0-incoming)*0.7/uStretch,cos(angle)*radius*uSize,sin(angle)*radius*uSize);vAlpha=sin(incoming*PI)*(0.25+charge*0.75)*(1.0-release*0.4);shape=vec2(2.2,0.5);}
            else{vAlpha*=release;size*=0.7+release*0.6;p.yz*=1.0+release*0.35;}
          #elif VARIANT == 3
            // Short, staggered needles leave the electrodes; density never removes the main current.
            float end=seed.x<.32?-1.0:1.0;
            phase=fract(seed.y+t*(1.1+seed.w*.8));
            float travel=phase*(.45+seed.z*.75)*uSize;
            p=vec3(end*2.4-end*travel*.28/uStretch,cos(a)*travel,sin(a)*travel);
            size=(.025+seed.z*.045)*uSize;shape=vec2(.38,4.2);
            vAlpha=pow(1.0-phase,2.0)*smoothstep(.0,.055,phase)*(1.0-step(.10,seed.w));
          #endif
      #elif KIND == 2
          float spin=a+t*0.15;
          p=vec3(cos(spin)*r*1.85,life*1.4,sin(spin)*r*1.85);
          vAlpha=sin(life*PI)*0.55;size=0.04+seed.w*0.055;
          #if VARIANT == 1
            p.y=life*(0.3+r*0.7);p.xz+=vec2(sin(t*2.0+a),cos(t*2.3+a))*life*0.12;shape=vec2(0.8,3.6);size=0.07+seed.w*0.10;
          #elif VARIANT == 2
            p.y=0.08+life*0.4;p.xz*=0.88+0.12*sin(life*PI);shape=vec2(1.0);vAlpha*=0.5+0.5*pow(max(0.0,sin(t*2.0+seed.z*29.0)),4.0);
          #elif VARIANT == 3
            p=vec3(cos(spin)*sin(seed.y*PI*0.5),cos(seed.y*PI*0.5),sin(spin)*sin(seed.y*PI*0.5))*1.85;
            vAlpha=0.25+0.2*sin(t*2.0+seed.z*6.0);
          #endif
        #elif KIND == 3
          float age=clamp(t/2.8,0.0,1.0);
          float dt=max(0.0,t-seed.w*0.1);
          float speed=0.4+seed.z*1.6;
          p=vec3(cos(a)*speed*dt,-1.35+(2.5+seed.y*3.3)*dt-2.5*dt*dt,sin(a)*speed*dt);
          p.y=max(-1.36,p.y);vAlpha=pow(1.0-age,1.7)*0.65;size=0.018+seed.w*0.045;shape=vec2(0.6,2.5);
          #if VARIANT == 1
            float ray=floor(seed.x*8.0)/8.0*PI*2.0;p=vec3(cos(ray)*dt*speed*0.8,-1.35+dt*(3.0+seed.y*3.5),sin(ray)*dt*speed*0.8);shape=vec2(0.3,6.0);vAlpha*=1.0-smoothstep(0.35,1.25,t);
            #if TOON == 1
              vec3 discharge=normalize(vec3(cos(a),.6+seed.y*1.8,sin(a)));
              p=discharge*(.15+(1.0-exp(-dt*4.0))*(.8+seed.z*2.4))*uSize;p.y-=1.2;vAlpha*=1.0-step(.16,seed.w);
              shape=vec2(3.2,.3);size*=uSize;vAlpha*=smoothstep(.06,.13,t);
            #endif
          #elif VARIANT == 2
            p.xz*=1.7;p.y=-1.35+(1.2+seed.y*2.2)*dt-2.5*dt*dt;p.y=max(-1.36,p.y);size*=0.8;shape=vec2(1.0);vAlpha*=0.4;
          #elif VARIANT == 3
            size*=0.85;shape=vec2(0.7,1.8);
          #endif
        #elif KIND == 4
          float h=uStopTime<0.0?fract(seed.y+t*.3):min(1.0,fract(seed.y+uStopTime*.3)+(t-uStopTime)*.55),spin=h*9.6-t*5.28+a;
          float radius=0.09+pow(h,1.45)*1.05+pow(h,4.0)*0.65;
          #if TOON == 1
            radius+=.22*(1.0-smoothstep(.08,.55,h));
          #endif
          p=vec3(cos(spin)*radius,h*3.6-1.4,sin(spin)*radius);
          p.x+=sin(h*2.6+t*0.5)*h*0.35;
          size=0.025+seed.w*0.04;shape=vec2(4.0,0.45);vAlpha=sin(h*PI)*0.5;
          #if VARIANT == 0
            shape=vec2(7.0,0.23);size*=0.8;vAlpha*=0.65;
          #elif VARIANT == 1
            radius+=seed.z*0.4;p.xz=vec2(cos(spin),sin(spin))*radius;size=0.012+seed.w*0.035;shape=vec2(1.0,0.8);vAlpha*=0.75;
          #elif VARIANT == 2
            spin=a-t*2.4;float drift=pow(h,3.0)*(0.3+seed.z*0.8);p=vec3(cos(spin)*(radius+drift),h*3.8-1.4,sin(spin)*(radius+drift));size=0.016+seed.w*0.04;shape=vec2(0.8,2.7);vAlpha=sin(h*PI)*(0.45+0.45*sin(t*13.0+seed.z*19.0));
          #else
            h=floor(seed.y*6.0)/6.0+0.08;spin=a-t*2.4;radius=0.15+pow(h,1.2)*1.8;p=vec3(cos(spin)*radius,h*3.5-1.4+sin(spin*3.0)*0.07,sin(spin)*radius);size=0.018+seed.w*0.03;shape=vec2(1.0);vAlpha=0.25+pow(max(0.0,sin(seed.z*20.0+t*3.0)),4.0)*0.6;
          #endif
        #endif
      #endif
      #if KIND == 4 || KIND == 5
        vec3 field=curlFlow(vec3(p.x,p.y+1.4,p.z)*1.1,t);
        p+=field*(KIND==4?0.12:0.16)*smoothstep(0.0,0.25,p.y+1.4);
      #endif
      #if CLOUD == 1
        size*=uSize;
      #endif
      #if KIND == 4
        p.xz*=uSize;p.y=(p.y+1.4)*uSize-1.4;
      #endif
      vLife=clamp(vLife,0.0,1.0);
      vec4 mv=modelViewMatrix*vec4(p,1.0);
      float scale=length(modelMatrix[1].xyz);
      #if KIND == 0 && VARIANT == 2
        float spin=t*(1.0+seed.z*3.0)+a;vec3 shard=position*vec3(2.0,.55,.65)*size;
        shard.xy=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*shard.xy;
        mv=modelViewMatrix*vec4(p+shard,1.0);
      #elif TOON == 1 && KIND == 3 && VARIANT == 1 && CLOUD == 0
        vec3 direction=normalize(vec3(cos(a),.6+seed.y*1.8,sin(a)));
        vec2 along=normalize((modelViewMatrix*vec4(direction,0.0)).xy+vec2(.0001));
        mv.xy+=(along*position.x*shape.x+vec2(-along.y,along.x)*position.y*shape.y)*size*scale;
      #elif KIND == 4
        vec2 tangent=normalize((modelViewMatrix*vec4(-sin(spin),0.1,cos(spin),0.0)).xy);vec2 crossFlow=vec2(-tangent.y,tangent.x);
        mv.xy+=(tangent*position.x*shape.x+crossFlow*position.y*shape.y)*size*scale;
      #else
        mv.xy+=position.xy*size*shape*scale;
      #endif
      gl_Position=projectionMatrix*mv;
    }
  `;
		const particleFragment = `
    uniform vec3 uColor;uniform float uTime;
    varying vec2 vUv;varying float vAlpha;varying float vSeed;varying float vLife;varying float vLight;
    ${noise}${flow}${smokeLight}${flame}
    ${kind === 0 ? projectileToon : ""}
    varying vec3 vKeyLight;
    void main(){
      vec2 q=vUv*2.0-1.0;float d=length(q);
      #if !(KIND == 0 && VARIANT == 2)
        if(d>1.0)discard;
      #endif
      float alpha=exp(-d*d*5.0)*(1.0-smoothstep(0.65,1.0,d));
      vec3 color=mix(uColor,vec3(1.0),pow(1.0-d,8.0)*0.35);
      #if CLOUD == 1
        vec2 original=q;
        float angle=vSeed*6.28+uTime*0.18;
        mat2 rotation=mat2(cos(angle),-sin(angle),sin(angle),cos(angle));q=rotation*q;
        vec3 coarse=noiseGradient(q*2.8+vec2(vSeed*17.0,-uTime*0.18));
        #if TOON == 1
          vec3 fine=coarse;
        #else
          vec3 fine=noiseGradient(q*5.7+vec2(vSeed*31.0,-uTime*0.31));
        #endif
        float n=coarse.x*0.72+fine.x*0.28;
        vec2 gradient=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*(coarse.yz*2.8*0.72+fine.yz*5.7*0.28);
        float puff=1.0-smoothstep(0.43,1.0,d+(n-0.5)*0.43);
        float body=smoothstep(0.14,0.76,n+(1.0-d)*0.55);
        vec2 optics=smokeOptics(original,gradient,n,vKeyLight);
        float light=optics.x;
        color=uColor*light*1.15;
        alpha=puff*body*optics.y*1.35;
        #if KIND == 3
          float hot=vLight*(0.4+body*0.6);
          #if VARIANT == 0
            color=mix(uColor*(0.06+light*0.13),uColor*(1.8+hot*2.4)+vec3(pow(hot,3.0)*0.8),smoothstep(0.10,0.65,hot));
          #elif VARIANT == 1
            color=mix(uColor*0.35,uColor*1.7,hot);
          #elif VARIANT == 2
            color=uColor*(0.10+light*0.85);
          #else
            color=uColor*(0.18+light*0.95);
          #endif
        #else
          #if VARIANT == 2
            color=uColor*(0.40+light*0.65);
          #endif
        #endif
        #if TOON == 1
          color=styleColor(uColor,.20+light*.65+n*.18);
          alpha=(1.0-smoothstep(.68,.98,d+(n-.5)*.35))*smoothstep(.18,.42,n+(1.0-d)*.35)*.82;
          #if VARIANT == 0
            color=mix(styleColor(uColor*.28,light),styleHeat(uColor,hot*.65+n*.3),smoothstep(.10,.65,hot));
            #if KIND == 3
              color=mix(vec3(.04,.05,.065),vec3(.20,.22,.25),clamp(light,0.0,1.0));
            #endif
          #elif VARIANT == 1
            alpha=exp(-d*d*5.0)*(1.0-smoothstep(.7,1.0,d));color=uColor*(.6+body*.4);
          #endif
        #endif
      #elif KIND == 2
        #if VARIANT == 0
          float crossShape=min(max(abs(q.x)-0.20,abs(q.y)-0.66),max(abs(q.x)-0.66,abs(q.y)-0.20));
          alpha=1.0-smoothstep(-0.02,0.08,crossShape);color=uColor*1.2;
        #elif VARIANT == 1
          vec3 burn=flameErosion(vec2(vUv.x,vUv.y*1.3),uTime*1.8,vSeed*9.0);
          alpha=burn.x*pow(max(0.0,1.0-vUv.y),0.7)*smoothstep(0.0,0.2,vUv.y);color=flameColor(uColor,burn.y*0.7+(1.0-vUv.y)*0.3);
        #elif VARIANT == 2
          float a=atan(q.y,q.x);float spoke=pow(abs(cos(a*3.0)),28.0);
          alpha=(spoke*(1.0-smoothstep(0.4,0.85,d))+exp(-d*d*45.0))*0.85;
        #else
          alpha=band(max(abs(q.x),abs(q.y))-0.52,0.07);color=uColor*1.3;
        #endif
      #elif KIND == 0 && VARIANT == 3
        alpha=band(abs(q.x)+abs(q.y)-0.64,0.05)+exp(-d*d*35.0)*0.4;
      #elif KIND == 0 && VARIANT == 2
        alpha=0.8;color*=0.35+0.65*vUv.y;
      #elif (KIND == 3 && VARIANT == 3) || (KIND == 4 && VARIANT == 3)
        alpha=1.0-smoothstep(0.7,1.0,abs(q.x)+abs(q.y));
        color*=0.7+step(q.x,0.0)*0.5;
      #endif
      #if KIND == 0
        color=toonShade(uColor,.46+(1.0-d)*.4);
      #endif
      #if TOON == 1 && CLOUD == 0
        color=styleColor(uColor,.28+(1.0-d)*.5+vLight*.1);
        #if KIND == 3 && VARIANT == 1
          alpha=exp(-q.y*q.y*35.0)*(1.0-smoothstep(.6,1.0,abs(q.x)));color=uColor*1.3+vec3(pow(1.0-d,3.0)*1.4);
        #elif KIND == 4 && VARIANT == 1
          color=styleColor(uColor*.55,.3+vSeed*.5);
        #elif (KIND == 3 && VARIANT == 0) || (KIND == 4 && VARIANT == 2)
          color=styleHeat(uColor,.50+(1.0-d)*.35);
        #endif
      #endif
      gl_FragColor=vec4(color,alpha*vAlpha*uDetail);
      ${output}
    }
  `;
		function buildSchoolSpell() {
			const spell = {
				"3:4": 0,
				"0:4": 1,
				"2:4": 2,
				"3:5": 3,
				"1:4": 4,
				"2:5": 5,
				"2:6": 6,
				"0:5": 7,
				"3:6": 8,
				"2:7": 9,
				"3:7": 10,
				"0:6": 11,
				"2:8": 12
			}[`${kind}:${variant}`];
			if (spell === void 0) throw new Error(`Unsupported effect variant: ${kind}:${variant}`);
			const pieces = [];
			const TAU = Math.PI * 2;
			function add(g, part = 0, phase = 0, unit = -1) {
				const n = g.attributes.position.count;
				g.setAttribute("aPart", new three.Float32BufferAttribute(new Float32Array(n).fill(part), 1));
				g.setAttribute("aPhase", new three.Float32BufferAttribute(new Float32Array(n).fill(phase), 1));
				g.setAttribute("aUnit", new three.Float32BufferAttribute(new Float32Array(n).fill(unit), 1));
				pieces.push(g);
				return g;
			}
			function surface(fn, us = 32, vs = 8, part = 0, phase = 0, unit = -1) {
				const p = [], uv = [], ix = [];
				for (let i = 0; i <= us; i++) for (let j = 0; j <= vs; j++) {
					p.push(...fn(i / us, j / vs));
					uv.push(i / us, j / vs);
				}
				for (let i = 0; i < us; i++) for (let j = 0; j < vs; j++) {
					const a = i * (vs + 1) + j, b = a + vs + 1;
					ix.push(a, b, a + 1, a + 1, b, b + 1);
				}
				const g = new three.BufferGeometry();
				g.setAttribute("position", new three.Float32BufferAttribute(p, 3));
				g.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
				g.setIndex(ix);
				g.computeVertexNormals();
				return add(g, part, phase, unit);
			}
			function tube(fn, r = .035, steps = 24, sides = 5, part = 0, phase = 0, unit = -1) {
				return surface((u, v) => {
					const c = new three.Vector3(...fn(u)), t = new three.Vector3(...fn(Math.min(1, u + .001))).sub(new three.Vector3(...fn(Math.max(0, u - .001)))).normalize();
					const b = new three.Vector3().crossVectors(t, Math.abs(t.y) > .9 ? new three.Vector3(1, 0, 0) : new three.Vector3(0, 1, 0)).normalize(), n = new three.Vector3().crossVectors(t, b);
					const radius = typeof r === "function" ? r(u) : r;
					c.addScaledVector(b, Math.cos(v * TAU) * radius).addScaledVector(n, Math.sin(v * TAU) * radius);
					return c.toArray();
				}, steps, sides, part, phase, unit);
			}
			function gem(x, y, z, sx, sy, sz, phase = 0, part = 0, unit = -1) {
				const g = new three.OctahedronGeometry(1);
				g.scale(sx, sy, sz);
				g.rotateZ(phase);
				g.translate(x, y, z);
				return add(g, part, phase, unit);
			}
			if (spell === 0) {
				for (let k = 0; k < 10; k++) surface((u, v) => [
					u,
					v,
					k
				], k < 3 ? 28 : 16, k < 3 ? 16 : 10, 0, k, k);
				for (let k = 0; k < 12; k++) surface((u, v) => [
					u,
					v,
					k
				], 1, 1, 2, k, Math.floor(k * 5 / 12));
			} else if (spell === 1) {
				surface((u, v) => {
					const a = u * TAU, b = v * TAU, r = .65 + .16 * Math.cos(b);
					return [
						r * Math.cos(a),
						r * Math.sin(a),
						.13 * Math.sin(b)
					];
				}, 56, 8);
				for (let i = 0; i < 9; i++) {
					const a = i * TAU / 9, r = .8;
					gem(Math.cos(a) * r, Math.sin(a) * r, .02, .12, .19 + i % 3 * .035, .13, a - Math.PI / 2);
				}
			} else if (spell === 2) {
				for (let i = -2; i <= 2; i++) {
					tube((u) => [
						u * 2.6 - 1.3,
						.08,
						i * .65
					], .018, 2, 4);
					tube((u) => [
						i * .65,
						.08,
						u * 2.6 - 1.3
					], .018, 2, 4);
				}
				for (let i = 0; i < 18; i++) {
					const [x, z] = i < 9 ? [(i % 3 - 1) * .85, (Math.floor(i / 3) - 1) * .85] : [
						[.425, .425],
						[-.425, .425],
						[.425, -.425],
						[-.425, -.425],
						[0, .425],
						[0, -.425],
						[.425, 0],
						[-.425, 0],
						[.425, .85]
					][i - 9];
					gem(x, .45 + i % 3 * .22, z, .09, .15, .09, i * .6, 1, i);
					tube((u) => [
						x + Math.cos(u * TAU) * .24,
						.42 + i % 3 * .22,
						z + Math.sin(u * TAU) * .24
					], .018, 4, 4, 1, i * .6, i);
				}
			} else if (spell === 3) {
				for (let id = 34; id >= 0; id--) {
					const steps = id < 3 ? 96 : id < 11 ? 40 : id < 23 ? 48 : 20, p = [], uv = [], ix = [];
					for (let j = 0; j < steps; j++) {
						const base = p.length / 3;
						for (const [u, v] of [
							[0, 0],
							[1, 0],
							[0, 1],
							[1, 1]
						]) {
							p.push(j / steps, (j + 1) / steps, id);
							uv.push(u, v);
						}
						ix.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
					}
					const g = new three.BufferGeometry();
					g.setAttribute("position", new three.Float32BufferAttribute(p, 3));
					g.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
					g.setIndex(ix);
					g.computeVertexNormals();
					add(g, id < 3 ? 0 : id < 11 ? 1 : 2, id);
				}
				for (let id = 0; id < 2; id++) surface((u, v) => [
					u - .5,
					v - .5,
					0
				], 1, 1, 3, id);
				surface((u, v) => [
					u - .5,
					0,
					v - .5
				], 1, 1, 4, 0);
				surface((u, v) => [
					u - .5,
					0,
					v - .5
				], 1, 1, 5, 0);
			} else if (spell === 4) {
				for (const [radius, part] of [[.042, 0], [.11, 2]]) surface((u, v) => {
					const a = v * TAU;
					return [
						u * 4.8 - 2.4,
						Math.cos(a) * radius,
						Math.sin(a) * radius
					];
				}, 32, 10, part);
				for (const end of [-1, 1]) {
					tube((u) => [
						end * 2.4,
						Math.cos(u * TAU) * .42,
						Math.sin(u * TAU) * .42
					], .012, 48, 4, 1, end);
					for (let k = 0; k < 7; k++) surface((u, v) => {
						const a = k * TAU / 7, rr = .08 + u * (end < 0 ? .58 : .85), w = Math.sin(u * Math.PI) * .12 * Math.sin(v * Math.PI);
						const side = Math.cos(v * Math.PI);
						return [
							end * 2.4 + Math.sin(u * Math.PI) * .22,
							Math.cos(a) * rr - Math.sin(a) * w * side,
							Math.sin(a) * rr + Math.cos(a) * w * side
						];
					}, 18, 6, 1, k + end * .1);
				}
			} else if (spell === 5) for (let i = 0; i < 6; i++) {
				const a = i * TAU / (i < 3 ? 3 : 6);
				tube((u) => {
					const b = a + u * 2.7, r = .4 + Math.sin(u * Math.PI) * .8;
					return [
						Math.cos(b) * r,
						.12 + Math.sin(u * Math.PI) * 1.65,
						Math.sin(b) * r
					];
				}, (u) => .045 + .035 * Math.sin(u * Math.PI), 36, 6, 1, i * 2.1, i);
			}
			else if (spell === 6) {
				for (let k = 0; k < 8; k++) {
					const a = k * TAU / (k < 4 ? 4 : 8);
					tube((u) => {
						const r = .8 + Math.sin(u * 3.8) * .3, b = a + u * 1.7;
						return [
							Math.cos(b) * r,
							u * 1.65,
							Math.sin(b) * r
						];
					}, (u) => .065 * (1 - u * .6), 30, 6, 1, k, k);
					for (let j = 0; j < 3; j++) {
						const h = .35 + j * .43, b = a + h, r = 1.05;
						surface((u, v) => {
							const w = Math.sin(u * Math.PI) * .18 * (v * 2 - 1), l = u * .55;
							return [
								Math.cos(b) * (r + l) - Math.sin(b) * w,
								h + Math.sin(u * 2.5) * .25 + Math.abs(w) * .3,
								Math.sin(b) * (r + l) + Math.cos(b) * w
							];
						}, 10, 4, 2, k, k);
						gem(Math.cos(b) * .94, h, Math.sin(b) * .94, .08, .2, .08, k, 2, k);
					}
				}
				for (let k = 0; k < 7; k++) {
					const a = k * TAU / 7;
					surface((u, v) => {
						const r = .12 + u * .55, w = Math.sin(u * Math.PI) * .18 * (v * 2 - 1);
						return [
							Math.cos(a) * r - Math.sin(a) * w,
							.65 + u * .3 + v * (1 - v) * .15,
							Math.sin(a) * r + Math.cos(a) * w
						];
					}, 10, 4, 3, k);
				}
			} else if (spell === 7) for (let k = 0; k < 4; k++) surface((u, v) => {
				const a = (u - .5) * 4.9, b = v * TAU, r = .72 + Math.cos(b) * Math.sin(u * Math.PI) * .18;
				return [
					Math.sin(a) * r,
					Math.cos(a) * r - .2,
					Math.sin(b) * .16 * Math.sin(u * Math.PI)
				];
			}, 40, 6, k, k * .5);
			else if (spell === 8) {
				surface((u, v) => [
					u,
					v,
					0
				], 64, 20, 0, 0);
				surface((u, v) => [
					u,
					.37 + v * .26,
					0
				], 64, 4, 1, 0);
				for (let k = 0; k < 12; k++) surface((u, v) => [
					u,
					v,
					k
				], 1, 1, 2, k);
			} else if (spell === 9) {
				for (let k = 0; k < 6; k++) surface((u, v) => [
					u,
					v,
					k
				], 24, 10, 1, k, k % 3);
				for (let k = 3; k < 6; k++) {
					surface((u, v) => [
						u,
						v,
						k
					], 24, 10, 1, k, k);
					surface((u, v) => [
						u,
						v,
						k + 6
					], 24, 10, 1, k + 6, k);
				}
			} else if (spell === 10) {
				for (let k = 0; k < 3; k++) {
					const tilt = k * TAU / 3;
					tube((u) => {
						const a = u * TAU, x = Math.cos(a) * 1.4, y = Math.sin(a) * .8;
						return [
							x * Math.cos(tilt),
							y,
							x * Math.sin(tilt)
						];
					}, .022, 64, 4, 0, k);
				}
				const stars = [];
				for (let i = 0; i < 12; i++) {
					const a = i * 2.4, r = .75 + i % 3 * .25, p = [
						Math.cos(a) * r,
						Math.sin(i * 1.8) * .8,
						Math.sin(a) * r
					];
					stars.push(p);
					gem(...p, .07, .13, .07, a, 1);
					if (i) tube((u) => stars[i - 1].map((v, k) => v + (p[k] - v) * u), .012, 2, 3, 1, i);
				}
				for (let i = 0; i < 20; i++) {
					const a = i * 2.4;
					tube((u) => [
						Math.cos(a) * u * 2.1,
						Math.sin(i * 2) * u * 1.7,
						Math.sin(a) * u * 2.1
					], (u) => .055 * Math.sin(u * Math.PI), 12, 4, 2, i * .5, i);
				}
			} else if (spell === 11) for (let k = 0; k < 7; k++) surface((u, v) => {
				const a = u * (3.2 + k % 3 * .45) + k * 2.39996, b = v * TAU, r = .025 + .46 * Math.pow(Math.sin(u * Math.PI * .85), 1.2), w = Math.sin(u * Math.PI) * (.026 + k % 3 * .013);
				return [
					.98 - u * (1.6 + k % 3 * .35),
					Math.cos(a) * (r + Math.cos(b) * w),
					Math.sin(a) * (r + Math.cos(b) * w) + Math.sin(b) * w
				];
			}, 24, 6, 0, k);
			else if (spell === 12) for (let i = 0; i < 14; i++) {
				const a = i * 2.4, r = i ? .55 + i % 2 * .35 : 0;
				const g = new three.SphereGeometry(.24 + i % 3 * .07, 16, 10, 0, TAU, 0, Math.PI * .5);
				g.translate(Math.cos(a) * r, .04, Math.sin(a) * r);
				add(g, 1, i * 1.4, i);
			}
			function merged() {
				const attrs = {
					position: [],
					normal: [],
					uv: [],
					aPart: [],
					aPhase: [],
					aUnit: []
				}, indices = [];
				let offset = 0;
				for (const g of pieces) {
					for (const key of Object.keys(attrs)) attrs[key].push(...g.attributes[key].array);
					if (g.index) for (const i of g.index.array) indices.push(i + offset);
					else for (let i = 0; i < g.attributes.position.count; i++) indices.push(i + offset);
					offset += g.attributes.position.count;
					g.dispose();
				}
				pieces.length = 0;
				const g = new three.BufferGeometry();
				for (const [key, data] of Object.entries(attrs)) g.setAttribute(key, new three.Float32BufferAttribute(data, key === "position" || key === "normal" ? 3 : key === "uv" ? 2 : 1));
				g.setIndex(indices);
				return g;
			}
			const lifeGLSL = spec.burst ? `float life=clamp(uTime/${spec.duration.toFixed(1)},0.0,1.0);float alive=smoothstep(0.0,.025,life)*(1.0-smoothstep(.70,1.0,life));` : "float life=0.0;float alive=1.0;";
			const mainVertex = `uniform float uRetire,uOpening,uStopTime,uQuantity;varying float vPart;attribute float aPart;attribute float aPhase;attribute float aUnit;uniform float uTime;uniform float uStretch;varying vec2 vUv;varying vec3 vN;varying vec3 vP;varying float vFade;varying float vPhase;varying float vSandMass;${noise}
      mat2 rot(float a){return mat2(cos(a),-sin(a),sin(a),cos(a));}
      #if SPELL == 3
        varying vec2 vStroke;varying float vHalfLength;
        float lightningNoise(float h,float cells,float seed){float f=h*cells,i=floor(f);return mix(hash(vec2(i,seed)),hash(vec2(i+1.0,seed)),fract(f))*2.0-1.0;}
        vec3 thunderMain(float h){float f=floor(uTime*18.0);vec2 bend=vec2(lightningNoise(h,7.0,f),lightningNoise(h,6.0,f+17.0))*.42+vec2(lightningNoise(h,83.0,f+31.0),lightningNoise(h,79.0,f+49.0))*.045;return vec3(bend.x*sin(h*PI),4.05-h*5.4,bend.y*sin(h*PI));}
        vec3 thunderGround(float h,float id){float a=id*2.39996,f=floor(uTime*(13.0+mod(id,3.0)))+id*17.0,j=lightningNoise(h,27.0,f)*sin(h*PI),reach=2.15+hash(vec2(id,7.0))*1.2;return vec3(cos(a)*h*reach,-1.30+sin(h*PI)*(.16+hash(vec2(id,11.0))*.8),sin(a)*h*reach)+vec3(-sin(a),.3,cos(a))*j*.14;}
        vec3 thunderPoint(float h,float id){
          if(id<.5)return thunderMain(h);
          float a=id*2.39996,f=floor(uTime*16.0)+id*17.0,j=lightningNoise(h,31.0,f)*sin(h*PI);
          if(id<2.5)return thunderMain(h)+vec3(cos(a),.12,sin(a))*sin(h*PI)*(.22+.25*sin(h*8.0+id))+vec3(j*.10,0,-j*.08);
          if(id<10.5){float root=(18.0+(id-3.0)*7.0)/96.0,reach=1.2+hash(vec2(id,2.0))*1.5;return thunderMain(root)+vec3(cos(a)*h*reach,-h*(.7+reach*.4),sin(a)*h*reach)+vec3(-sin(a),.3,cos(a))*j*.18;}
          if(id<22.5)return thunderGround(h,id);
          return thunderGround(.5,id-12.0)+vec3(cos(a+.8)*h*.8,sin(h*PI)*.25,sin(a+.8)*h*.8)+vec3(-sin(a),.4,cos(a))*j*.11;
        }
        float lightningPulse(float t,float begin,float end){return smoothstep(begin,begin+.025,t)*(1.0-smoothstep(end-.065,end,t));}
      #endif
      void main(){vUv=uv;vPhase=aPhase;vPart=aPart;vSandMass=1.0;vec3 p=position;vec3 n=normal;${lifeGLSL}vFade=alive;
        // Early clipping also covers branches that replace vFade or return early.
        if(aUnit>=uQuantity){vFade=0.0;vP=vec3(0);vN=vec3(0,1,0);gl_Position=vec4(2,2,2,1);return;}
        #if SPELL == 0
          if(aPart>1.5){
            float seed=fract(aPhase*.618034),age=max(0.0,life-seed*.10),grow=smoothstep(.0,.20,age);
            float lane=mod(aPhase,4.0)-1.5,h=.25+floor(aPhase/4.0)*.22;
            if(abs(uQuantity-5.0)>.1)lane=uQuantity<1.5?0.0:(aUnit/(uQuantity-1.0)*2.0-1.0)*1.5;
            float turn=h*(1.5+age*1.0)+age*.12;
            p=vec3(lane*(.18+h*.64)*grow,-1.25+sin(turn)*1.35*grow+h*.3*grow,(1.0-cos(turn))*.95*grow+age*.65);
            p.y+=smoothstep(.55,.98,age)*.48;p.y=-1.3+(p.y+1.3)*uSize;p.xz*=uSize;
            vec4 mv=modelViewMatrix*vec4(p,1.0);float width=(.15+grow*.66)*(1.0-smoothstep(.62,.99,age)*.55);
            mv.xy+=(uv-.5)*width*uSize*vec2(1.15,1.25)*length(modelMatrix[1].xyz);
            vFade=smoothstep(.0,.07,age)*(1.0-smoothstep(.82,1.0,age));vP=p;vN=normalize(mat3(viewMatrix)*vec3(-.45,.8,.55));gl_Position=projectionMatrix*mv;return;
          }
          float seed=fract(aPhase*.618034),lane=aPhase<3.0?aPhase-1.0:(aPhase-3.5)*1.5;
          if(abs(uQuantity-5.0)>.1)lane=uQuantity<1.5?0.0:aUnit/(uQuantity-1.0)*2.0-1.0;
          float age=max(0.0,life-seed*.10),grow=smoothstep(.0,.20,age),h=uv.x;
          float curl=h*(1.5+age*1.0)+age*.12,bulk=(aPhase<3.0?1.0:.66)*grow;
          float height=bulk*(1.30+seed*.25),width=pow(max(0.0,sin(h*PI)),.65)*(.36+seed*.12)*bulk;
          width*=1.0-smoothstep(.55,.96,age)*.7;
          float around=uv.y*PI*2.0,wrinkle=1.0+sin(h*13.0-age*8.0+around*3.0+aPhase)*.12;
          vec3 center=vec3(lane*(.38+h*.78)*grow,-1.26+sin(curl)*height+h*.3*grow,(1.0-cos(curl))*height*.70+age*.65);
          p=center+vec3(cos(around)*width*wrinkle,-sin(around)*sin(curl)*width*.55,sin(around)*cos(curl)*width*.55);
          p.y+=smoothstep(.60,.95,age)*h*.45;vFade=smoothstep(.0,.04,age)*(1.0-smoothstep(.90,1.0,age));
        #elif SPELL == 1
          p.xy=rot(uTime*4.0)*p.xy;n.xy=rot(uTime*4.0)*n.xy;p.yz=rot(.15*sin(uTime*2.0))*p.yz;
        #elif SPELL == 2
          if(aPart>.5){
            if(abs(uQuantity-9.0)>.1){
              vec2 from=vec2(mod(aUnit,3.0)-1.0,floor(aUnit/3.0)-1.0)*.85;
              if(aUnit>8.5){float e=aUnit-9.0;from=e<.5?vec2(.425,.425):e<1.5?vec2(-.425,.425):e<2.5?vec2(.425,-.425):e<3.5?vec2(-.425,-.425):e<4.5?vec2(0,.425):e<5.5?vec2(0,-.425):e<6.5?vec2(.425,0):e<7.5?vec2(-.425,0):vec2(.425,.85);}
              float columns=ceil(sqrt(uQuantity)),rows=ceil(uQuantity/columns),row=floor(aUnit/columns),inRow=min(columns,uQuantity-row*columns);
              vec2 to=vec2(inRow<1.5?0.0:(mod(aUnit,columns)/(inRow-1.0)*2.0-1.0)*.85,rows<1.5?0.0:(row/(rows-1.0)*2.0-1.0)*.85);p.xz+=to-from;
            }
            p.y+=.18*sin(uTime*1.4+aPhase);float turn=uTime*.18;float angle=(floor(turn)+smoothstep(.25,.75,fract(turn)))*PI*.5;p.xz=rot(angle)*p.xz;if(abs(uQuantity-9.0)>.1)n.xz=rot(angle)*n.xz;
          }
        #elif SPELL == 3
          float h=mix(position.x,position.y,uv.x),id=aPhase,head=clamp((uTime-.08)/.16,0.0,1.0),primary=1.0-smoothstep(.64,.86,uTime);
          if(aPart>3.5){
            float sky=1.0-step(4.5,aPart),growth=smoothstep(0.0,.17,uTime);
            p=position*(sky>0.5?6.2:7.0)*(sky>0.5?.35+growth*.65:.6+smoothstep(.22,.55,uTime)*.4);p.y=sky>0.5?4.05+p.z*.42:-1.32;
            p.y=-1.35+(p.y+1.35)*uSize;p.xz*=uSize;
            vFade=sky>0.5?smoothstep(0.0,.06,uTime)*(1.0-smoothstep(.46,.88,uTime)):lightningPulse(uTime,.22,.85);
            vP=p;vN=vec3(0,1,0);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1);return;
          }
          if(aPart>2.5){
            vFade=id<.5?lightningPulse(uTime,.22,.72)+lightningPulse(uTime,1.02,1.22)*.3+lightningPulse(uTime,1.65,1.83)*.18:lightningPulse(uTime,.015,.65);
            p=vec3(0,-1.35+(id<.5?.13:5.4)*uSize,0);vec4 mv=modelViewMatrix*vec4(p,1);
            mv.xy+=position.xy*(id<.5?4.4:4.8)*uSize*length(modelMatrix[1].xyz);vP=p;vN=vec3(0,0,1);gl_Position=projectionMatrix*mv;return;
          }
          float root=(18.0+(id-3.0)*7.0)/96.0,reveal=step(aPart<.5?h:root,head)*step(.081,uTime);
          vFade=primary*reveal*(id<.5?1.0:id<2.5?.7:.48+.3*hash(vec2(id,floor(uTime*17.0))));
          if(aPart>1.5){float delay=hash(vec2(id,3.0));float growth=clamp((uTime-.17-delay*.025)*8.0,0.0,1.0);
            vFade=lightningPulse(uTime,.23+delay*.035,.72+delay*.15);
            vFade+=lightningPulse(uTime,.96+delay*.18,1.16+delay*.18)*.67+lightningPulse(uTime,1.58+delay*.2,1.78+delay*.2)*.45;
            vFade*=step(h,growth)*(1.0-smoothstep(.7,1.0,h));
          }
          vec3 p0=thunderPoint(position.x,id),p1=thunderPoint(position.y,id);p0.y=-1.35+(p0.y+1.35)*uSize;p1.y=-1.35+(p1.y+1.35)*uSize;p0.xz*=uSize;p1.xz*=uSize;
          vec4 m0=modelViewMatrix*vec4(p0,1),m1=modelViewMatrix*vec4(p1,1);vec2 delta=m1.xy-m0.xy;float len=length(delta);vec2 along=len<.0001?vec2(1,0):delta/len;
          float mid=(position.x+position.y)*.5,width=id<.5?.40:id<2.5?.16:id<10.5?.12:id<22.5?.19:.065;width*=aPart<.5?.5+.5*sin(mid*PI):1.0-mid*.82;width*=uSize*length(modelMatrix[1].xyz);
          vec4 mv=mix(m0,m1,uv.x);mv.xy+=(along*(uv.x*2.0-1.0)+vec2(-along.y,along.x)*(uv.y*2.0-1.0))*width;
          vHalfLength=len/max(width,.00001)*.5;vStroke=vec2((uv.x*2.0-1.0)*(vHalfLength+1.0),uv.y*2.0-1.0);vP=mix(p0,p1,uv.x);vN=vec3(0,0,1);gl_Position=projectionMatrix*mv;return;
        #elif SPELL == 4
          if(aPart<.5||aPart>1.5){p.yz*=.92+.08*sin(uTime*3.0+position.x*4.0);p.yz*=uSize;}else{p.yz=rot(uTime*.35)*p.yz*uSize;p.x=sign(p.x)*2.4+(p.x-sign(p.x)*2.4)*uSize/max(uStretch,.001);}vFade*=smoothstep(0.0,.25,uTime);
        #elif SPELL == 5
          float cycle=fract(uTime*.52+aPhase*.15915),tight=smoothstep(.05,.15,cycle)*(1.0-smoothstep(.38,.83,cycle));
          float release=smoothstep(.0,.66,uRetire),h=uv.x,a=aPhase/2.1*2.094395;
          if(abs(uQuantity-3.0)>.1)a=aUnit*PI*2.0/uQuantity;
          float hook=smoothstep(.70,1.0,h),b=a+h*1.1+hook*(2.7-release*2.1);
          float r=(.28+sin(h*PI)*1.04)*(1.0-tight*.63)+release*h*.85;
          float width=(.062+.045*sin(h*PI))*(1.0-smoothstep(.86,1.0,h)*.7),side=uv.y*PI*2.0;
          p=vec3(cos(b)*(r+cos(side)*width),.06+sin(h*PI)*1.55+hook*.25+sin(side)*width*.35,sin(b)*(r+cos(side)*width));
          p.y*=smoothstep(.0,.85,uOpening);p.y-=release*release*h*.45;
          vFade*=1.0-smoothstep(.62,.98,uRetire);
        #elif SPELL == 6
          float delay=fract(aPhase*.37)*.18;float retract=smoothstep(delay,.95,uRetire);float h=max(0.0,position.y);float root=aPhase*PI*.5;
          if(aUnit>=0.0&&abs(uQuantity-4.0)>.1){float original=aUnit*PI*2.0/(aUnit<3.5?4.0:8.0);root=aUnit*PI*2.0/uQuantity;p.xz=rot(original-root)*p.xz;n.xz=rot(original-root)*n.xz;}
          vec2 leafRadial=normalize(p.xz+vec2(.0001)),base=vec2(cos(root),sin(root))*.8;
          float bend=retract*(1.3+h*1.3),arc=h*max(.12,1.0-retract*.65);p.xz=base+(p.xz-base)*(1.0-retract*.55);
          p.xz+=vec2(cos(root),sin(root))*(1.0-cos(bend))*arc*.45;p.y=max(.025,arc*sin(bend+.001)/(bend+.001));
          if(aPart>1.5){float fold=smoothstep(.0,.7,retract);float attach=.35+floor(max(0.0,h-.35)/.43)*.43;float blade=uv.x*.55;vec2 radial=leafRadial;p.xz-=radial*blade*fold;p.y+=blade*sin(fold*PI*.8)*.35;}
          p.y*=smoothstep(.0,.85,uOpening);vFade*=1.0-smoothstep(.78,1.0,uRetire);
        #elif SPELL == 7
          p.yz=rot(uTime*2.7-aPhase)*p.yz;n.yz=rot(uTime*2.7-aPhase)*n.yz;if(aPart>.5){p.x-=aPart*.45;p.y+=sin(uTime*3.0-aPart)*.12;vFade*=.23*(1.0-aPart*.18);}
        #elif SPELL == 8
          float across=uv.x*2.0-1.0,a=across*1.6;
          float age=max(0.0,life-abs(across)*.12),grow=smoothstep(.0,.15,age),crash=smoothstep(.27,.58,age);
          float height=(.5+pow(max(0.0,1.0-across*across),.6)*.8)*grow;
          height*=1.0+sin(across*12.0-age*7.0)*.14+sin(across*23.0+age*4.0)*.07;
          float theta=position.y*PI*2.0,radial=.85+life*2.2;
          float roll=crash*1.35,yy=(1.0-cos(theta))*height*.5,rr=sin(theta)*(.25+height*.22);
          float y=yy*cos(roll)-rr*sin(roll),r=radial+yy*sin(roll)+rr*cos(roll);
          float breaking=smoothstep(.27+.04*sin(across*9.0),.61+.035*sin(across*13.0),age);
          float crown=pow(max(0.0,sin(position.y*PI)),2.0);y-=breaking*height*.95*crown;r+=breaking*crown*.35;vSandMass=max(0.0,y)/max(.01,height);
          p=vec3(sin(a)*r,-1.3+max(.025,y),cos(a)*r-.5);if(aPart>.5)p.y+=.016;
          n=normalize(vec3(sin(a)*sin(theta+roll),-cos(theta+roll),cos(a)*sin(theta+roll)));
          vFade*=1.0-smoothstep(.42,.67,age);
          if(aPart>1.5){
            float side=(aPhase/11.0)*2.0-1.0,born=.27+abs(side)*.12+sin(aPhase*2.4)*.025,local=max(0.0,life-born),on=smoothstep(.0,.055,local);
            float angle=side*1.6,rr=.85+life*2.2+local*.75;
            p=vec3(sin(angle)*rr,-1.3+max(.035,.82+local*.6-local*local*8.0),cos(angle)*rr-.5);
            p.y=-1.3+(p.y+1.3)*uSize;p.xz*=uSize;
            vec4 mv=modelViewMatrix*vec4(p,1.0);float width=(.42+local*.90)*on;
            mv.xy+=(uv-.5)*width*uSize*length(modelMatrix[1].xyz);vP=p;vN=normalize(mat3(viewMatrix)*vec3(-.45,.8,.55));vFade=on*(1.0-smoothstep(.32,.60,local));gl_Position=projectionMatrix*mv;return;
          }
        #elif SPELL == 9
          float bank=aUnit,origin=uStopTime<0.0?uTime:uStopTime;
          float cycle=fract(origin*.24+bank*.31);if(uRetire>0.0)cycle=min(.999,cycle+uRetire*.9);
          float packet=aUnit<2.5?step(2.5,aPhase):step(5.5,aPhase),side=pow(sin(uv.x*PI),.65);
          float local=clamp((cycle-.10-uv.x*.25)*2.4,0.0,1.0);
          float slide=smoothstep(.02,.88,local),build=smoothstep(.0,.16,cycle);
          float angle=bank*PI*2.0/uQuantity+.32+(uv.x-.5)*1.55;
          if(uQuantity>3.5)angle=bank*PI*2.0/uQuantity+.32+(uv.x-.5)*1.55*3.0/uQuantity;
          float crest=.82-slide*.52,radial=.12+uv.y*1.25;
          float profile=max(0.0,min(uv.y/max(.08,crest),(1.0-uv.y)/(1.0-crest)));
          float scar=exp(-pow((uv.y-crest)*6.0,2.0))*sin(slide*PI);
          float height=profile*side*(.17+build*.25)*(1.0-scar*.85)*(1.0-slide*.55);
          height+=sin(uv.x*19.0+bank)*.025*profile;
          if(packet>.5){radial=.18+(1.0-slide)*.66+(uv.y-.5)*.28;
            height=sin(uv.y*PI)*side*.20*sin(slide*PI);vFade*=sin(slide*PI);}
          p=vec3(cos(angle)*radial,.025+height*smoothstep(.0,.75,uOpening),sin(angle)*radial);
          float sink=smoothstep(.04+uv.y*.30,.86,uRetire);p.xz*=.72*(1.0-sink*(1.0-uv.y)*.85);vSandMass=height*(1.0-sink);p.y=.025+vSandMass;
          n=normalize(vec3(cos(angle)*(uv.y<crest?-1.3:1.0),1.0,sin(angle)*(uv.y<crest?-1.3:1.0)));
          vFade*=1.0-smoothstep(.74,.99,uRetire);
        #elif SPELL == 10
          if(aPart<1.5){float gather=1.0-smoothstep(0.0,.36,life)*.82;p*=gather;p.xz=rot(uTime*(1.0+life*3.0))*p.xz;vFade*=1.0-smoothstep(.35,.50,life);}else{float start=.31+fract(aPhase*.37)*.065;float age=max(0.0,life-start);float release=smoothstep(.0,.08,age);float a=aPhase*4.8;vec3 direction=normalize(vec3(cos(a),sin(aPhase*4.0)*.8,sin(a)));
          if(abs(uQuantity-10.0)>.1){float y=uQuantity<1.5?0.0:((aUnit+.5)/uQuantity*2.0-1.0)*.8;float azimuth=aUnit*2.399963;float radial=sqrt(1.0-y*y);direction=vec3(cos(azimuth)*radial,y,sin(azimuth)*radial);}
          vec3 side=normalize(cross(direction,vec3(0,1,0))),up=cross(direction,side);if(abs(uQuantity-10.0)>.1)n=side*cos(uv.y*PI*2.0)+up*sin(uv.y*PI*2.0);
          float head=exp(-pow((uv.x-.86)*13.0,2.0));float radius=(head*.052+uv.x*.006)*(1.0-smoothstep(.12,.30,age));p=direction*(age*8.0+uv.x*(1.30-age*2.8))+(side*cos(uv.y*PI*2.0)+up*sin(uv.y*PI*2.0))*radius;vFade*=release*(1.0-smoothstep(.15,.34,age));}
        #elif SPELL == 11
          float turn=-uTime*2.4+aPhase*.1;p.yz=rot(turn)*p.yz;n.yz=rot(turn)*n.yz;p.yz*=1.0+.08*sin(uv.x*12.0-uTime*5.0+aPhase);
        #elif SPELL == 12
          if(abs(uQuantity-7.0)>.1){float r=aUnit<.5?0.0:.55+mod(aUnit,2.0)*.35;float angle=(aUnit-1.0)*PI*2.0/max(1.0,uQuantity-1.0);p.xz+=(vec2(cos(angle),sin(angle))-vec2(cos(aUnit*2.4),sin(aUnit*2.4)))*r;}
          float pop=uRetire>0.0?clamp(uRetire*1.55-fract(aPhase*.23)*.3,0.0,1.0):fract(uTime*.24+aPhase*.17);p.y*=.8+sin(pop*PI)*.5;p.y*=smoothstep(.0,.6,uOpening);vFade*=1.0-smoothstep(.91,1.0,pop);
        #endif
        #if SPELL != 4
          #if KIND == 3
            p.y=-1.3+(p.y+1.3)*uSize;p.xz*=uSize;
          #else
            p*=uSize;
          #endif
        #endif
        vP=p;vN=normalize(normalMatrix*n);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
      }`;
			const mainFragment = `uniform float uRetire;varying float vPart;uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying vec3 vN;varying vec3 vP;varying float vFade;varying float vPhase;varying float vSandMass;${noise}${flow}${smokeLight}${projectileToon}
      #if SPELL == 3
        varying vec2 vStroke;varying float vHalfLength;
      #endif
      void main(){
        #if SPELL == 3
          vec3 cyan=pow(uColor,vec3(.55))*vec3(.65,1.4,1.0);
          if(vPart>3.5){
            vec2 q=vUv*2.0-1.0;float r=length(q),a=atan(q.y,q.x),t=uTime,n=noise2(vec2(cos(a),sin(a))*5.0+t*.8);
            float energy=0.0;
            if(vPart<4.5){
              float warped=r+(n-.5)*.10+(noise2(vec2(cos(a),sin(a))*17.0-t*2.0)-.5)*.025;
              float flicker=.25+.75*smoothstep(.24,.72,noise2(vec2(cos(a),sin(a))*4.0+floor(t*16.0)));
              float rim=(exp(-pow((warped-.68)*80.0,2.0))+exp(-pow((warped-.59)*110.0,2.0))*.65)*flicker;
              float swirl=pow(max(0.0,sin(a*3.0+log(max(.08,r))*13.0-t*11.0)),30.0)*(1.0-smoothstep(.12,.7,r));
              energy=rim*.8+swirl*.4+exp(-pow((warped-.63)*8.0,2.0))*(.08+n*.19)+exp(-r*r*12.0)*.16;
            }else{
              float front=.2+min(t,.75)*.75;
              float ripple=exp(-pow((r-front-(n-.5)*.04)*70.0,2.0));
              energy=exp(-r*r*9.0)*.25+ripple*.16+exp(-pow((r-front)*12.0,2.0))*.08;
            }
            gl_FragColor=vec4(cyan+vec3(pow(energy,3.0)),energy*vFade*(1.0-smoothstep(.82,1.0,r)));${output}gl_FragColor.rgb*=min(1.0,gl_FragColor.a);gl_FragColor.a=min(1.0,gl_FragColor.a)*.6;return;
          }
          if(vPart>2.5){vec2 q=vUv*2.0-1.0;float r=length(q),hot=exp(-r*r*145.0),inner=exp(-r*r*35.0),halo=exp(-r*r*4.5),streak=exp(-q.y*q.y*1400.0-abs(q.x)*4.0);
            gl_FragColor=vec4(mix(uColor,cyan,inner)+vec3(hot*2.0),(hot+inner*.6+halo*.22+streak*.42)*vFade*(1.0-smoothstep(.8,1.0,r)));${output}gl_FragColor.rgb*=min(1.0,gl_FragColor.a);gl_FragColor.a=min(1.0,gl_FragColor.a)*.6;return;}
          float edge=length(vec2(max(0.0,abs(vStroke.x)-vHalfLength),vStroke.y)),core=exp(-edge*edge*180.0),sheath=exp(-edge*edge*40.0),halo=exp(-edge*edge*6.0);
          gl_FragColor=vec4(mix(uColor,cyan,sheath)+vec3(core*1.5),(core+sheath*.65+halo*.18)*(1.0-smoothstep(.8,1.0,edge))*vFade);${output}gl_FragColor.rgb*=min(1.0,gl_FragColor.a);gl_FragColor.a=min(1.0,gl_FragColor.a)*.6;return;
        #endif
        #if SPELL == 0
          if(vPart>1.5){
            float age=max(0.0,uTime/3.0-fract(vPhase*.618034)*.10);vec2 q=vUv*2.0-1.0;
            float spin=age*3.0+vPhase;q=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*q;
            vec3 n=noiseGradient(q*2.5+vec2(vPhase*7.0,-age*2.0));float d=length(q)+(n.x-.5)*.30;
            vec2 lit=smokeOptics(q,n.yz*2.5,n.x,vN);float burn=smoothstep(.45,.96,age);
            float alpha=(1.0-smoothstep(.76,.98,d))*smoothstep(.05+burn*.65,.20+burn*.65,n.x+(1.0-d)*.5)*vFade;
            float heat=.12+n.x*.39+(1.0-d)*.30+lit.x*.16;
            vec3 c=mix(uColor*.23,uColor*1.08,toonStep(.4,heat));c=mix(c,vec3(1,.91,.53),toonStep(.67,heat));
            if(alpha<.005)discard;gl_FragColor=vec4(c,alpha);${output}return;
          }
        #endif
        #if SPELL == 8
          if(vPart>1.5){vec2 q=vUv*2.0-1.0;vec3 nn=noiseGradient(q*2.7+vec2(vPhase*6.0,-uTime*.8));float d=length(q)+(nn.x-.5)*.32;
            float alpha=(1.0-smoothstep(.62,.98,d))*smoothstep(.05,.23,nn.x+(1.0-d)*.25)*vFade;
            vec2 optic=smokeOptics(q,nn.yz*2.7,nn.x,vN);vec3 c=mix(uColor*.7,vec3(.83,.96,1),toonStep(.42,optic.x*.5+nn.x*.3+.2));
            if(alpha<.004)discard;gl_FragColor=vec4(c,alpha);${output}return;}
        #endif
        vec3 shadingNormal=normalize(vN);
        #if SPELL == 0 || SPELL == 5 || SPELL == 6 || SPELL == 11
          shadingNormal=normalize(cross(dFdx(vP),dFdy(vP)));
        #endif
        float shade=.25+.65*abs(dot(shadingNormal,normalize(vec3(-.4,.8,.5))));float alpha=vFade;float ink=0.0;
        #if SPELL == 0
          float age=max(0.0,uTime/3.0-fract(vPhase*.618034)*.10);
          float n=noise2(vec2(vUv.x*6.0-age*4.0,vUv.y*3.0+vPhase*1.7));
          float curl=noise2(vec2(vUv.x*12.0-age*6.0,vUv.y*5.0+vPhase));
          float burn=smoothstep(.43,.93,age)*(1.0-vUv.x*.4);
          float tear=n*.65+curl*.20+sin(vUv.x*PI)*.25-burn*1.35;
          alpha*=smoothstep(.01,.09,tear)*(1.0-smoothstep(.64,.86,age));
          shade=.13+n*.27+shade*.20+pow(max(0.0,sin(vUv.y*PI*2.0+vUv.x*4.0-age*3.0)),3.0)*.35;
        #elif SPELL == 3
          shade=.52+.35*pow(abs(cos(vUv.y*6.283)),3.0);
        #elif SPELL == 4
          float axial=pow(max(0.0,cos(vP.x*7.0-uTime*8.0)),10.0);shade=vPart<.5?.93:.6+axial*.3;
          alpha*=vPart>1.5?.16+.12*axial:vPart>.5?sin(vUv.x*3.14159)*(.55+.3*axial):.94;
        #elif SPELL == 5 || SPELL == 7
          #if SPELL == 5
            alpha*=1.0-smoothstep(.87,1.0,uRetire);
            float curse=fract(vUv.x*8.0-uTime*.9+vPhase*.17);
            float etch=1.0-smoothstep(.04,.13,abs(curse-.5));
            float stain=noise2(vec2(vUv.x*5.0-uTime*1.1,vUv.y*2.0+vPhase));
            shade=mix(.14,.47,smoothstep(.51,.67,stain));shade=max(shade,etch*.77*pow(abs(sin(vUv.y*PI*2.0)),7.0));
            alpha*=smoothstep(uRetire*.8-.12,uRetire*.8+.08,stain+vUv.x*.18);
            alpha*=smoothstep(.0,.06,vUv.x);
          #endif
          #if SPELL == 7
            shade*=.64;
          #endif
          #if SPELL == 7
            shade+=.22*pow(max(0.0,sin(vUv.x*14.0-uTime*3.0)),8.0);
          #endif
        #elif SPELL == 8
          float foam=noise2(vec2(vUv.x*23.0,vUv.y*5.0-uTime*1.8));float age=max(.0,uTime/3.2-abs(vUv.x*2.0-1.0)*.17);
          float crest=pow(vUv.y,5.0),breakup=smoothstep(.29,.62,age);
          alpha*=smoothstep(.0,.08,sin(vUv.x*PI))*smoothstep(.015,.10,vSandMass);
          shade=.16+.42*max(0.0,dot(shadingNormal,normalize(vec3(-.4,.8,.5))))+foam*.17;
          if(vPart>1.5){shade=.18+shade*.65;float top=sin(vUv.y*PI*2.0);shade=max(shade,smoothstep(.52,.8,top)*.93);alpha*=smoothstep(.0,.12,sin(vUv.x*PI));}
          else if(vPart>.5){shade=.94;alpha*=smoothstep(.35,.64,foam)*.88;}
          else{float torn=foam+(1.0-vUv.y)*.20;alpha*=smoothstep(breakup*.52-.08,breakup*.52+.08,torn);}
        #elif SPELL == 9
          float grain=noise2(vec2(vUv.x*34.0,vUv.y*13.0+uTime*4.0));float slide=pow(.5+.5*sin(vUv.y*39.0+uTime*13.0+sin(vUv.x*28.0)*2.0),16.0);
          shade=.18+max(.0,dot(shadingNormal,normalize(vec3(-.65,.65,.35))))*.28+noise2(vec2(vUv.x*10.0,vUv.y*14.0+uTime*4.0))*.20;alpha*=smoothstep(.015,.065,vSandMass);alpha*=smoothstep(.0,.12,sin(vUv.x*PI))*smoothstep(.0,.10,sin(vUv.y*PI));alpha*=1.0-smoothstep(.61+vUv.y*.15,.80+vUv.y*.15,uRetire);
        #elif SPELL == 10
          shade=vPart>1.5?mix(.44,.98,smoothstep(.72,.84,vUv.x)):.75;alpha*=vPart>1.5?pow(vUv.x,1.4)*.95:1.0;
        #elif SPELL == 11
          float flow=noise2(vec2(vUv.x*8.0+uTime*1.6,vPhase*3.4+vUv.y*2.0));alpha*=smoothstep(.0,.06,vUv.x)*(1.0-smoothstep(.8,1.0,vUv.x))*smoothstep(.05,.20,flow)*.85;shade=.19+shade*.30+pow(max(0.0,sin(vUv.y*PI*2.0)),4.0)*.27+pow(max(0.0,sin(vUv.x*12.0+uTime*6.0+vPhase)),8.0)*.16;
        #endif
        #if SPELL == 12
          float pop=uRetire>0.0?clamp(uRetire*1.55-fract(vPhase*.23)*.3,0.0,1.0):fract(uTime*.24+vPhase*.17);float hole=smoothstep(.62,.81,pop);float edge=1.0-hole-vUv.y+sin(vUv.x*31.4+vPhase)*hole*.045;alpha*=smoothstep(-.015,.03,edge);float rim=1.0-smoothstep(.0,.07,abs(edge));float membrane=pow(1.0-abs(dot(shadingNormal,vec3(0,0,1))),2.0);shade=.10+shade*.30+max(rim,membrane)*.55;alpha*=.22+max(rim,membrane)*.65;
        #elif SPELL == 6
          if(vPart>1.5)alpha*=1.0-smoothstep(.48-uRetire*.42,.52-uRetire*.42,abs(vUv.y-.5));
        #endif
        #if SPELL != 0 && SPELL != 3 && SPELL != 4 && SPELL != 8 && SPELL != 9 && SPELL != 10 && SPELL != 11 && SPELL != 12
          float edge=abs(dot(normalize(vN),vec3(0,0,1)));ink=1.0-smoothstep(.04,.13+fwidth(edge),edge);
        #endif
        vec3 c=mix(toonShade(uColor,shade),uColor*.09,ink*.8);
        #if SPELL == 0
          c=mix(uColor*.25,uColor*1.08,toonStep(.36,shade));c=mix(c,vec3(1.0,.92,.58),toonStep(.65,shade));
        #elif SPELL == 8
          if(vPart>.5&&vPart<1.5)c=vec3(.83,.96,1.0);
          if(vPart>1.5)c=mix(c,vec3(.83,.96,1.0),smoothstep(.55,.85,sin(vUv.y*PI*2.0)));
        #endif
        if(alpha<.003)discard;gl_FragColor=vec4(c,alpha);${output}
      }`;
			const body = mesh(merged(), shader(mainFragment, mainVertex, {
				uRetire: lifeUniforms.uLifeEnd,
				uOpening: lifeUniforms.uLifeStart
			}, false, { SPELL: spell }), 2);
			body.name = "school-body";
			body.material.depthWrite = spell !== 0 && spell !== 3 && spell !== 4 && spell !== 10 && spell !== 11 && spell !== 12;
			if (spell === 12) body.material.side = three.FrontSide;
			if (spell === 3) electricBlend(body.material);
			if ([
				0,
				3,
				5,
				6,
				8,
				9,
				10,
				12
			].includes(spell)) body.material.userData.ownLifecycle = true;
			if (kind === 2) {
				const sigil = shader(`uniform vec3 uColor;uniform float uTime;
        #if SPELL == 9
          uniform float uLifeStart,uLifeEnd;
        #endif
        varying vec2 vUv;${noise}${projectileToon}
        float line(vec2 p,vec2 a,vec2 b,float w){vec2 v=b-a;return 1.0-smoothstep(w,w+.006,length(p-a-v*clamp(dot(p-a,v)/dot(v,v),0.0,1.0)));}
        void main(){vec2 p=(vUv-.5)*3.5;float r=length(p),a=atan(p.y,p.x),m=0.0;float inner=0.0;
          #if SPELL == 2
            float box=max(abs(p.x),abs(p.y));m=band(box-1.3,.018)+band(box-1.43,.012);vec2 cell=abs(fract((p+.325)/.65)-.5);m+=max(band(cell.x-.45,.015),band(cell.y-.45,.015))*step(box,1.3)*.35;
          #elif SPELL == 5
            for(int i=0;i<3;i++){float t=float(i)*2.094;vec2 q=mat2(cos(t),-sin(t),sin(t),cos(t))*p;m+=line(q,vec2(.18,-.08),vec2(1.2,.28),.055)+line(q,vec2(1.2,.28),vec2(.93,.58),.055)+line(q,vec2(.93,.58),vec2(.76,.3),.055);}m+=band(r-.6,.024)*(.5+.5*cos(a*9.0));m*=1.2+.5*sin(uTime*2.5-a*3.0);inner=(1.0-smoothstep(0.0,1.4,r))*.08;
          #elif SPELL == 6
            float leaf=.9+.27*cos(a*6.0);m=band(r-leaf,.025)+band(r-1.42,.014);m+=band(sin(a*3.0)*r,.018)*step(r,1.15);inner=step(r,leaf)*.07;
          #elif SPELL == 9
            for(int i=0;i<3;i++){float t=float(i)*2.094;vec2 b=vec2(cos(t),sin(t))*1.68,c=vec2(cos(t+2.094),sin(t+2.094))*1.68;m+=line(p,b,c,.026)+line(p,b*.74,c*.74,.012);}m+=band(r-.38,.018);inner=exp(-r*r*2.0)*.15;
          #elif SPELL == 12
            float lobes=1.04+.21*cos(a*3.0);m=band(r-lobes,.032)+band(r-lobes*.76,.015);float ripple=fract(r*2.5-uTime*.45);m+=band(ripple-.5,.035)*step(r,lobes)*.25;inner=step(r,lobes)*.14;
          #endif
          float sweep=.45+.55*pow(.5+.5*sin(a*2.0-uTime*1.5+r*3.0),3.0);float alpha=clamp(m*sweep+inner,0.0,.92);
          #if SPELL == 9
            alpha*=smoothstep(.0,.75,uLifeStart)*(1.0-smoothstep(.76,1.0,uLifeEnd));
          #endif
          if(alpha<.003)discard;gl_FragColor=vec4(toonShade(uColor,.35+sweep*.5),alpha);${output}}`, surfaceVertex, {}, false, { SPELL: spell });
				if (spell === 9) sigil.userData.ownLifecycle = true;
				const disk = mesh(new three.PlaneGeometry(3.5, 3.5), sigil, 0);
				disk.rotation.x = -Math.PI / 2;
				disk.position.y = .018;
				corePart(disk);
			}
			if (kind === 0) {
				for (let k = 0; k < (spell === 7 ? 3 : 4); k++) surface((u, v) => {
					const a = k * TAU / 4 + u * 3, r = (1 - u) * .3, w = Math.sin(u * Math.PI) * .065 * (v * 2 - 1);
					return [
						-u * 2.8,
						Math.cos(a) * r + w,
						Math.sin(a) * r + w * .3
					];
				}, 24, 2, 0, k);
				const trail = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vPhase;${projectileToon}
        void main(){float broken=smoothstep(.1,.3,.5+.5*sin(vUv.x*29.0+uTime*5.0+vPhase));float a=pow(1.0-vUv.x,1.6)*sin(vUv.y*3.14159)*broken*uDetail;gl_FragColor=vec4(toonShade(uColor,.62),a*.75);${output}}`, `attribute float aPhase;uniform float uTime;varying vec2 vUv;varying float vPhase;
        void main(){vUv=uv;vPhase=aPhase;vec3 p=position;p.x-=.38*uSize;float a=uTime*1.4+aPhase;p.yz=mat2(cos(a),-sin(a),sin(a),cos(a))*p.yz;p.yz+=sin(uv.x*12.0-uTime*4.0+aPhase)*uv.x*.06;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`, {}, false);
				mesh(merged(), trail, 1).name = "school-trail";
			}
			const particle = shader(`uniform vec3 uColor;varying vec2 vUv;varying float vFade;varying float vLight;${projectileToon}
      void main(){vec2 q=vUv*2.0-1.0;float a=1.0-smoothstep(.45,1.0,length(q));
        #if SPELL == 1 || SPELL == 2 || SPELL == 10
          a=1.0-smoothstep(.5,.9,abs(q.x)+abs(q.y));
        #elif SPELL == 3
          a=exp(-q.y*q.y*35.0)*(1.0-smoothstep(.4,1.0,abs(q.x)));
        #elif SPELL == 7 || SPELL == 11
          a=(1.0-smoothstep(.1,.7,abs(q.y)))*(1.0-smoothstep(.65,1.0,abs(q.x)));
        #endif
        vec3 color=toonShade(uColor,vLight);
        #if SPELL == 3
          color=uColor*1.3+vec3(exp(-dot(q,q)*14.0)*1.8);
        #endif
        if(a*vFade<.003)discard;gl_FragColor=vec4(color,a*vFade*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime,uStopTime,uQuantity;
#if SPELL == 12 || SPELL == 9
uniform float uLifeEnd,uLifeStart;
#endif
uniform float uStretch;varying vec2 vUv;varying float vFade;varying float vLight;${noise}
      void main(){vUv=uv;${lifeGLSL}float f=fract(seed.x+uTime*(.25+seed.w*.3)),a=seed.y*6.283;vec3 p=vec3(0);float scale=.035+seed.w*.055;vFade=sin(f*PI)*alive*.7;vLight=.45+seed.w*.4;
        #if SPELL == 0
          float t=max(0.0,uTime-seed.x*.6);p=vec3((seed.y-.5)*(1.0+t),-1.25+t*(1.4+seed.z)-t*t*.2,(seed.z-.5)*(.4+t*.5));scale*=.6;vFade*=1.0-smoothstep(.55,1.0,life);
        #elif SPELL == 1 || SPELL == 7 || SPELL == 11
          p=vec3(-.38*uSize-f*2.8,cos(a)*(f*.4+.1),sin(a)*(f*.4+.1));scale*=1.0-f*.5;
          #if SPELL == 11
            p.yz*=uSize;scale*=.23*uSize;
          #endif
        #elif SPELL == 2
          p=vec3((floor(seed.y*5.0)-2.0)*.65,f*1.2,(floor(seed.z*5.0)-2.0)*.65);scale*=.6;
        #elif SPELL == 3
          float t=max(0.0,uTime-.23-seed.x*.1),r=(1.0-exp(-t*4.0))*(.8+seed.z*2.8);p=vec3(cos(a)*r,-1.3+sin(min(t,1.0)*PI)*seed.z*1.35,sin(a)*r);vFade*=smoothstep(.0,.04,t)*(1.0-smoothstep(.35,.95,t))*(1.0-step(.13,seed.w));scale*=uSize*1.4;
        #elif SPELL == 4
          float end=seed.x<.5?-1.0:1.0;p=vec3(end*2.4+end*f*.2/max(uStretch,.001),cos(a)*(.3+f*.7)*uSize,sin(a)*(.3+f*.7)*uSize);vFade*=smoothstep(0.0,.25,uTime);
        #elif SPELL == 5
          p=vec3(cos(a+uTime*.3)*(.3+f),f*1.3,sin(a+uTime*.3)*(.3+f))*uSize;scale*=.42*uSize;vLight=.35;
        #elif SPELL == 6
          p=vec3(cos(a)*(.3+seed.z),f*1.8,sin(a)*(.3+seed.z));scale*=.7;
        #elif SPELL == 8
          float across=seed.y*2.0-1.0,delay=abs(across)*.17+sin(across*7.0)*.025;
          float born=(.34+delay)*3.2+seed.x*.26,t=max(0.0,uTime-born),r=.7+born/3.2*2.1+.4+t*1.2;
          p=vec3(sin(across*1.6)*r,max(-1.27,-.55+t*(.35+seed.z*.7)-t*t*2.4),cos(across*1.6)*r-.5);
          vLight=.8+seed.w*.18;vFade=smoothstep(.0,.06,t)*(1.0-smoothstep(.40,1.0,t))*.88;
          scale=seed.x<.18?.08+seed.w*.08:.035+seed.w*.045;scale*=1.0+step(p.y,-1.26)*.55;
        #elif SPELL == 9
          float bank=floor(seed.y*uQuantity),angle=bank*PI*2.0/uQuantity+.32+(seed.z-.5)*1.55;
          if(uQuantity>3.5)angle=bank*PI*2.0/uQuantity+.32+(seed.z-.5)*1.55*3.0/uQuantity;
          float cycle=fract((uStopTime<0.0?uTime:uStopTime)*.24+bank*.31);if(uStopTime>=0.0)cycle=min(.999,cycle+uLifeEnd*.90);
          float local=clamp((cycle-.10-seed.z*.25)*2.4,0.0,1.0),fall=smoothstep(.02,.88,local),crest=.82-.52*fall;
          float v=crest*(1.0-f),r=.10+v*1.23,bankHeight=pow(sin(seed.z*PI),.65)*(.17+smoothstep(.0,.16,cycle)*.25);
          p=vec3(cos(angle)*r*.72,.035+bankHeight*(1.0-f)*(1.0-fall*.85),sin(angle)*r*.72);
          scale=.025+seed.w*.025;vLight=.45+seed.w*.35;vFade*=smoothstep(.27,.4,cycle)*(1.0-smoothstep(.82,.99,cycle))*smoothstep(.0,.7,uLifeStart)*(1.0-smoothstep(.7,1.0,uLifeEnd));
        #elif SPELL == 10
          float outAge=max(.0,life-.36),r=life<.36?(1.0-life/.36)*1.6:outAge*(2.8+seed.w*2.1);
          float sy=seed.z*2.0-1.0,radial=sqrt(max(.0,1.0-sy*sy));a+=outAge*(.6+seed.w);
          p=vec3(cos(a)*radial*r,sy*r,sin(a)*radial*r);vLight=.72+seed.w*.25;vFade*=1.0-smoothstep(.64+seed.x*.13,.83+seed.x*.15,life);
        #elif SPELL == 12
          float bubble=floor(seed.y*uQuantity),ba=bubble*2.4,br=bubble<.5?0.0:.55+mod(bubble,2.0)*.35;
          if(abs(uQuantity-7.0)>.1)ba=(bubble-1.0)*PI*2.0/max(1.0,uQuantity-1.0);
          float flight=uStopTime<0.0?fract(uTime*.24+bubble*.238-.65):max(0.0,uLifeEnd*1.55-fract(bubble*1.4*.23)*.3-.62);
          float splash=flight*4.0,angle=seed.x*PI*2.0;p=vec3(cos(ba)*br+cos(angle)*splash*.3,max(.04,.16+splash*.5-splash*splash*.7),sin(ba)*br+sin(angle)*splash*.3);
          scale*=.6;vLight=.6+seed.w*.3;vFade=smoothstep(.0,.025,flight)*(1.0-smoothstep(.15,.28,flight))*smoothstep(.0,.3,uLifeStart)*(1.0-smoothstep(.85,1.0,uLifeEnd));
        #endif
        #if SPELL == 0 || SPELL == 3 || SPELL == 8 || SPELL == 10
          p.y=-1.3+(p.y+1.3)*uSize;p.xz*=uSize;
        #elif SPELL == 9
          p*=uSize;
        #endif
        vec4 mv=modelViewMatrix*vec4(p,1.0);vec2 card=position.xy*scale;
        #if SPELL == 3
          vec2 along=(modelViewMatrix*vec4(cos(a),.5,sin(a),0)).xy;along=length(along)<.0001?vec2(1,0):normalize(along);card=along*card.x*4.0+vec2(-along.y,along.x)*card.y*.8;
        #endif
        #if SPELL == 7 || SPELL == 11
          card.x*=2.5;
        #endif
        mv.xy+=card;gl_Position=projectionMatrix*mv;
      }`, {}, false, { SPELL: spell });
			instanced(new three.PlaneGeometry(1, 1), cap, 1, particle, 3).name = "school-particles";
			if (spell === 12 || spell === 9) particle.userData.ownLifecycle = true;
			if (spell === 12) {
				const mist = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vFade;${noise}${projectileToon}
        void main(){vec2 q=vUv*2.0-1.0;float cloud=(1.0-smoothstep(.35,1.0,length(q)))*smoothstep(.2,.7,noise2(q*2.0+uTime*.3));gl_FragColor=vec4(toonShade(uColor,.28),cloud*vFade*.65*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime,uStopTime,uLifeStart,uLifeEnd;varying vec2 vUv;varying float vFade;
        void main(){vUv=uv;float f=uStopTime<0.0?fract(seed.x+uTime*.16):min(1.0,fract(seed.x+uStopTime*.16)+uLifeEnd*.65),a=seed.y*6.283+uTime*.25;vec3 p=vec3(cos(a)*(.3+seed.z),.12+f*.35,sin(a)*(.3+seed.z));vec4 mv=modelViewMatrix*vec4(p,1.0);mv.xy+=position.xy*vec2(.65,.28);vFade=sin(f*3.14159)*smoothstep(.0,.5,uLifeStart)*(1.0-smoothstep(.65,1.0,uLifeEnd));gl_Position=projectionMatrix*mv;}`, {}, false);
				instanced(new three.PlaneGeometry(1, 1), 32, .0625, mist, 4).name = "school-mist";
				mist.userData.ownLifecycle = true;
			}
		}
		if (buildBillowingAirburstEffect({
			THREE: three,
			spec,
			cap,
			uniforms,
			animated,
			mesh,
			instanced,
			shader,
			output,
			variation
		}) || buildInkExplosionEffect({
			THREE: three,
			spec,
			cap,
			uniforms,
			animated,
			mesh,
			instanced,
			shader,
			noise,
			output
		}) || buildDarkchainEffect({
			THREE: three,
			spec,
			cap,
			uniforms,
			materials,
			animated,
			mesh,
			instanced,
			shader,
			output
		}) || buildGoldenChainEffect({
			THREE: three,
			spec,
			cap,
			uniforms,
			geometries,
			materials,
			animated,
			mesh,
			instanced,
			shader,
			output
		}) || buildArcaneArrowRainEffect({
			THREE: three,
			spec,
			cap,
			uniforms,
			geometries,
			animated,
			mesh,
			instanced,
			shader,
			output
		}) || buildSpatialSweepEffect({
			THREE: three,
			spec,
			cap,
			uniforms,
			lifeUniforms,
			materials,
			mesh,
			instanced,
			shader,
			output
		}) || buildAzureSweepEffect({
			THREE: three,
			spec,
			cap,
			mesh,
			instanced,
			shader,
			output
		}) || buildBlackHoleEffect({
			THREE: three,
			kind,
			variant,
			cap,
			uniforms,
			lifeUniforms,
			materials,
			mesh,
			instanced,
			shader,
			output
		}) || buildGrassEffect({
			THREE: three,
			kind,
			variant,
			instanced,
			shader,
			output
		}) || buildUtilityEffect({
			THREE: three,
			spec,
			kind,
			variant,
			cap,
			group,
			uniforms,
			lifeUniforms,
			geometries,
			materials,
			allocations,
			animated,
			mesh,
			instanced,
			corePart,
			shader,
			noise,
			output
		})) {} else if (variant >= 4) buildSchoolSpell();
		else {
			if (kind === 5) instanced(new three.PlaneGeometry(1, 1), cap, 1, shader(particleFragment, particleVertex, {}, false, { CLOUD: 1 }), 0);
			else {
				instanced(kind === 0 && variant === 2 ? new three.OctahedronGeometry(.7) : new three.PlaneGeometry(1, 1), cap, kind === 3 ? .86 : 1, shader(particleFragment, particleVertex, {}, true, { CLOUD: 0 }), 3);
				if (kind === 3) instanced(new three.PlaneGeometry(1, 1), Math.min(variant === 0 ? 116 : 128, Math.ceil(cap * .14)), .14, shader(particleFragment, particleVertex, {}, false, { CLOUD: 1 }), 0);
			}
			const billboardVertex = `varying vec2 vUv;void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(0.0,0.0,0.0,1.0);mv.xy+=position.xy*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`;
			function flare(x, width, role) {
				const material = shader(`
      uniform vec3 uColor;uniform float uTime;uniform float uRole;
      varying vec2 vUv;${noise}
      void main(){
        vec2 p=vUv*2.0-1.0;float r=length(p),a=atan(p.y,p.x);
        float rays=pow(abs(sin(a*(uRole<0.5?6.0:9.0)+uTime*2.0)),20.0);
        float halo=exp(-r*r*7.5)*0.5;
        float core=exp(-r*r*75.0);
        float crown=band(r-(0.38+sin(uTime*9.0)*0.025),0.012)*(0.4+0.6*pow(abs(sin(a*8.0-uTime*3.0)),4.0));
        float alpha=(halo+core*0.8+rays*exp(-r*5.0)*0.7+crown*0.4)*(1.0-smoothstep(0.8,1.0,r));
        #if KIND == 1
          #if VARIANT == 0
            float aperture=band(r-0.34,0.022)*(0.45+0.55*pow(abs(cos(a*3.0-uTime*1.4)),8.0));
            float splash=pow(max(0.0,cos(a*7.0+sin(a*11.0+uTime*6.0))),14.0)*exp(-r*4.2);
            alpha=core+halo*0.65+(uRole<0.5?aperture:splash)*0.7;
          #elif VARIANT == 1
            float cycle=fract(uTime*1.2-uRole*0.38);
            alpha=core*0.6+halo*0.35+band(r-cycle*0.85,0.026)*(1.0-cycle)*0.85;
            alpha+=pow(max(0.0,cos(a*4.0-uTime)),18.0)*exp(-r*5.0)*0.35;
          #elif VARIANT == 2
            float phase=uTime,release=smoothstep(1.52,1.60,phase),impact=smoothstep(1.61,1.65,phase);
            if(uRole<0.5){
              float intake=fract(r*2.5+phase*1.1);
              float iris=pow(max(0.0,cos(a*5.0-r*9.0+phase*2.5)),12.0);
              alpha=(core*1.2+halo*0.65+iris*exp(-r*3.5)*0.65+band(intake-0.5,0.055)*(1.0-r)*0.25)*(0.1+min(phase/1.52,1.0));
            }else{
              float turbulence=noise2(p*7.0+vec2(phase*2.0,-phase*3.0));
              float corona=exp(-pow((r-0.28-(turbulence-0.5)*0.14)*12.0,2.0));
              float shock=fract(max(0.0,phase-1.62)*1.7);
              alpha=(core*1.5+halo*0.5+corona*0.5+band(r-shock*0.88,0.026)*sin(shock*PI)*0.65)*impact;
            }
          #else
            float jitter=noise2(vec2(cos(a),sin(a))*7.0+floor(uTime*18.0));
            float forks=pow(max(0.0,cos(a*(uRole<0.5?5.0:11.0)+jitter*4.0)),24.0);
            core=exp(-r*r*100.0);
            halo=exp(-r*r*5.5);
            float streak=exp(-p.y*p.y*1100.0)*exp(-abs(p.x)*5.0);
            alpha=core+halo*.42+forks*exp(-r*9.0)*.55+streak*.18;
          #endif
          alpha*=1.0-smoothstep(0.85,1.0,r);
        #endif
        vec3 color=uColor*(1.1+core)+vec3(core*0.45);
        #if KIND == 1 && VARIANT == 3
          color=uColor*(.9+core)+vec3(core*1.7);
        #endif
        gl_FragColor=vec4(color,alpha*(0.88+sin(uTime*17.0)*0.12)*uDetail);${output}
      }`, billboardVertex, { uRole: { value: role } });
				const object = mesh(new three.PlaneGeometry(width, width), material, 4);
				object.position.x = x;
				return object;
			}
			if (kind === 0) {
				if (variant === 0) {
					const points = [], uvs = [], indices = [], rings = 48, sides = 20;
					for (let j = 0; j <= rings; j++) for (let k = 0; k <= sides; k++) {
						const h = j / rings, a = k / sides * Math.PI * 2, r = Math.pow(Math.sin(h * Math.PI), .6) * (.12 + .5 * h);
						points.push(-2.65 + h * 4.05, Math.cos(a) * r, Math.sin(a) * r);
						uvs.push(h, k / sides);
					}
					for (let j = 0; j < rings; j++) for (let k = 0; k < sides; k++) {
						const n = j * 21 + k;
						indices.push(n, n + 1, n + sides + 1, n + 1, n + sides + 2, n + sides + 1);
					}
					const g = new three.BufferGeometry();
					g.setAttribute("position", new three.Float32BufferAttribute(points, 3));
					g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
					g.setIndex(indices);
					const material = shader(`uniform float uTime;uniform vec3 uColor;varying vec2 vUv;varying vec3 vN;varying vec3 vView;${noise}${projectileToon}
        void main(){float h=vUv.x,a=vUv.y*PI*2.0,t=uTime;
          vec2 flowUV=vec2(h*8.0+t*2.7,cos(a)*1.6+sin(a)*2.1);
          float roll=noise2(flowUV),curl=noise2(flowUV*1.71+vec2(t*.9,3.7));
          // 只在前緣和尾端做大塊侵蝕，中央保持連續；不靠碎片堆出主體。
          float tear=roll*.68+curl*.32;
          float front=smoothstep(.78,1.0,h),back=1.0-smoothstep(.04,.40,h);
          if(tear<.16+front*.29+back*.34+sin(a*3.0+h*9.0+t*4.0)*back*.10)discard;
          vec3 n=normalize(vN),eye=normalize(vView);float roundness=abs(dot(n,eye));
          float turn=.5+.5*dot(n,normalize(vec3(-.3,.75,.6)));
          float heat=.10+roundness*.20+turn*.26+roll*.34+sin(h*10.0+a*2.0+t*6.0)*.10;
          // Keep the existing shape and three Toon bands; concentrate heat at the head.
          float headHeat=smoothstep(.40,.86,h);
          heat+=mix(-.04,.04,headHeat);
          vec3 c=mix(uColor*.38,uColor*mix(.90,1.12,headHeat),toonStep(.40,heat));
          c=mix(c,mix(uColor,vec3(1.0,.88,.46),.6)*1.2,toonStep(.64+.12*(1.0-headHeat),heat));
          gl_FragColor=vec4(c,1.0);${output}}`, `${noise}
        uniform float uTime;varying vec2 vUv;varying vec3 vN;varying vec3 vView;
        vec3 flamePoint(float h,float a){
          float t=uTime,body=smoothstep(.28,.68,h),scale=mix(1.0,uSize,body);
          float wave=sin(h*12.0+a*3.0+t*6.5),eddy=sin(h*8.0-a*2.0+t*4.1);
          float capAngle=clamp((h-.8)/.2,0.0,1.0)*PI*.5;
          float capFade=h>=1.0?0.0:cos(capAngle);
          float r=h>.8?pow(sin(.8*PI),.6)*.52*capFade:pow(max(.00001,sin(h*PI)),.6)*(.12+.5*h);
          r*=1.0+(wave*.28+eddy*.20)*mix(1.0,capFade,smoothstep(.78,.9,h));
          float spin=a+h*2.7+sin(h*6.0+t*3.2)*.30;
          float x=h>.8?.59+.52*sin(capAngle):-2.65+h*4.05;
          x+=(sin(a*3.0+t*5.5)*.07+eddy*.06)*smoothstep(.60,.82,h)*capFade*capFade;
          x+=sin(t*4.1)*.035*smoothstep(.78,1.0,h);
          x+=sin(a*3.0+h*8.0+t*5.0)*.35*(1.0-smoothstep(.05,.48,h));
          // 軸向接合比截面縮放更晚開始，避免最大尺寸把尾部折回自身。
          x+=(x-.65)*(uSize-1.0)*smoothstep(.55,.90,h);
          vec2 bend=vec2(sin(h*5.0+t*3.0),cos(h*7.0+t*2.7))*(.04+(.9-h)*.10);
          vec2 crossSection=vec2(cos(spin),sin(spin))*r+bend;
          return vec3(x,crossSection*scale);
        }
        void main(){vUv=uv;float h=clamp(uv.x,.001,1.0),a=uv.y*PI*2.0;vec3 p=flamePoint(h,a);
          float nh=min(h,.998);
          vec3 dh=flamePoint(min(nh+.001,1.0),a)-flamePoint(max(nh-.001,0.0),a);
          vec3 da=flamePoint(nh,a+.003)-flamePoint(nh,a-.003);
          vN=normalMatrix*normalize(cross(da,dh));vec4 mv=modelViewMatrix*vec4(p,1.0);vView=-mv.xyz;gl_Position=projectionMatrix*mv;}`, {}, false);
					material.side = three.DoubleSide;
					material.transparent = false;
					material.depthWrite = true;
					const fire = mesh(g, material, 2);
					fire.name = "projectile-core";
				} else if (variant === 1) {
					const positions = [], uvs = [], indices = [], rings = 12, sides = 8;
					for (let j = 0; j <= rings; j++) for (let k = 0; k <= sides; k++) {
						const h = j / rings, a = k / sides * Math.PI * 2, r = .16 * Math.pow(Math.sin(h * Math.PI), .8) * (1 + .32 * Math.sin(j * 2.7 + k * 1.9));
						positions.push((h * 2 - 1) * .85, Math.cos(a) * r, Math.sin(a) * r);
						uvs.push(h, k / sides);
					}
					for (let j = 0; j < rings; j++) for (let k = 0; k < sides; k++) {
						const n = j * 9 + k;
						indices.push(n, n + 1, n + sides + 1, n + 1, n + sides + 2, n + sides + 1);
					}
					const geometry = new three.BufferGeometry();
					geometry.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
					geometry.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
					geometry.setIndex(indices);
					const core = mesh(geometry, shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;
        void main(){float charge=.5+.5*sin(vUv.x*17.0+uTime*12.0),streak=pow(.5+.5*cos(vUv.y*18.8496+sin(vUv.x*17.0-uTime*9.0)*1.7),5.0);
          gl_FragColor=vec4(uColor*vec3(.25,.85,1.7)+vec3(streak*1.8),(.04+streak*.36)*(.6+charge*.4));${output}}`, `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`), 2);
					core.name = "projectile-core";
					core.position.x = .85;
					corePart(core);
					function plasmaRibbons(envelope) {
						const p = [], uv = [], roles = [], index = [];
						for (let id = 0; id < (envelope ? 6 : 5); id++) for (let role = 0; role < (envelope ? 2 : 1); role++) {
							const steps = role ? 10 : 32, start = p.length / 3;
							for (let j = 0; j <= steps; j++) for (let side = 0; side < 2; side++) {
								p.push(j / steps, id, side * 2 - 1);
								uv.push(j / steps, side);
								roles.push(role);
							}
							for (let j = 0; j < steps; j++) {
								const n = start + j * 2;
								index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
							}
						}
						const g = new three.BufferGeometry();
						g.setAttribute("position", new three.Float32BufferAttribute(p, 3));
						g.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
						g.setAttribute("aBranch", new three.Float32BufferAttribute(roles, 1));
						g.setIndex(index);
						return g;
					}
					const electricFragment = `uniform vec3 uColor;varying vec2 vUv;varying float vFade;
        void main(){float d=abs(vUv.y*2.0-1.0),core=1.0-smoothstep(.12,.28,d),edge=exp(-d*d*12.0),halo=exp(-d*d*3.5);
          float a=max(core,edge*.65+halo*.38)*(1.0-smoothstep(.75,1.0,d))*vFade;
          vec3 blue=pow(uColor,vec3(2.2))*vec3(.12,.65,2.2);gl_FragColor=vec4(mix(blue,vec3(.75,.95,1.0)*1.5,core),a*uDetail);${output}}`;
					function plasmaElectrical(envelope) {
						const material = shader(electricFragment, `${noise}uniform float uTime;attribute float aBranch;varying vec2 vUv;varying float vFade;
          vec3 mainPoint(float h,float id){float a=id*1.256637+${envelope ? "h*1.8" : "h*.5"},tick=floor(uTime*12.0+id*.7),cell=h*22.0;
            float j=mix(hash(vec2(floor(cell),tick+id)),hash(vec2(floor(cell)+1.0,tick+id)),fract(cell))-.5;
            float coarse=h*6.0,bend=mix(hash(vec2(floor(coarse)+id*11.0,tick)),hash(vec2(floor(coarse)+1.0+id*11.0,tick)),fract(coarse))-.5;
            float r=sin(h*PI)*(${envelope ? ".42" : ".34+id*.095"}+bend*.75+j*.14);
            ${envelope ? "return vec3(.79-h*1.52,cos(a)*r,sin(a)*r);" : "float attach=mix(uSize,1.0,smoothstep(0.0,.65,h));return vec3(.85+.65*uSize-h*(3.0+sin(id*3.1)*.35)-.65*(uSize-1.0)*smoothstep(0.0,1.0,h),cos(a)*r*attach,sin(a)*r*attach);"}
          }
          vec3 pointAt(float h,float id){if(aBranch<.5)return mainPoint(h,id);float root=.36+mod(id,3.0)*.12,a=id*1.256637+root*1.8;return mainPoint(root,id)+vec3(-.65*h,cos(a)*h*.55,sin(a)*h*.55)+vec3(0,sin(h*19.0+floor(uTime*14.0)+id)*.08,sin(h*23.0+id)*.065)*sin(h*PI);}
          void main(){vUv=uv;float h=position.x,id=position.y;vec4 mv=modelViewMatrix*vec4(pointAt(h,id),1);
            vec4 p0=modelViewMatrix*vec4(pointAt(max(0.0,h-.002),id),1),p1=modelViewMatrix*vec4(pointAt(min(1.0,h+.002),id),1);vec2 delta=p1.xy-p0.xy;
            vec2 side=length(delta)<.00001?vec2(0,1):normalize(vec2(-delta.y,delta.x));float width=${envelope ? "id<2.0?.30:.16" : "id<.5?.48:.23"};
            width*=mix(1.0,.12,h)*(.8+.2*sin(h*39.0+id));if(aBranch>.5)width*=.38*(1.0-h*.8);
            mv.xy+=side*position.z*width*${envelope ? "length(modelMatrix[1].xyz)" : "mix(uSize,1.0,smoothstep(0.0,.65,h))*length(modelMatrix[1].xyz)"};
            float pulse=.65+.35*pow(max(0.0,cos(h*24.0-uTime*13.0+id)),8.0);
            vFade=${envelope ? "(id<2.0?.85:.5)*(.6+.4*hash(vec2(id,floor(uTime*15.0+id))))" : "(id<.5?1.0:.55)*pulse"}*(1.0-smoothstep(.65,1.0,h));if(aBranch>.5)vFade*=.3+.7*step(.4,hash(vec2(id,floor(uTime*12.0+id))));
            gl_Position=projectionMatrix*mv;}`);
						material.side = three.DoubleSide;
						return mesh(plasmaRibbons(envelope), material, 3);
					}
					plasmaElectrical(false).name = "projectile-trails";
					const arcs = plasmaElectrical(true);
					arcs.name = "projectile-envelope";
					arcs.position.x = .85;
					corePart(arcs);
					const haloMaterial = shader(`uniform vec3 uColor;varying vec2 vUv;void main(){vec2 q=vUv*2.0-1.0;float a=exp(-q.y*q.y*5.0)*pow(max(0.0,1.0-q.x*q.x),1.8)*.32;gl_FragColor=vec4(uColor*vec3(.06,.25,1.8),a*uDetail);${output}}`, `varying vec2 vUv;void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(position.x,0,0,1);vec2 axis=(modelViewMatrix*vec4(1,0,0,0)).xy;vec2 side=length(axis)<.00001?vec2(0,1):normalize(vec2(-axis.y,axis.x));mv.xy+=side*position.y*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`);
					haloMaterial.side = three.DoubleSide;
					const halo = mesh(new three.PlaneGeometry(2.2, 1.6), haloMaterial, 1);
					halo.name = "plasma-core-halo";
					halo.position.x = .85;
					corePart(halo);
				} else if (variant < 3) {
					function lance(length, radius, sides = 6, steps = 8) {
						const p = [], uv = [], indices = [];
						for (let j = 0; j <= steps; j++) {
							const h = j / steps, profile = Math.pow(Math.sin(h * Math.PI), .9) * (.65 + .35 * h);
							for (let k = 0; k <= sides; k++) {
								const a = k / sides * Math.PI * 2, uneven = 1 + .13 * Math.sin(a * 3 + .8);
								p.push((h * 2 - 1) * length, Math.cos(a) * radius * profile * uneven, Math.sin(a) * radius * profile);
								uv.push(h, k / sides);
							}
						}
						for (let j = 0; j < steps; j++) for (let k = 0; k < sides; k++) {
							const n = j * (sides + 1) + k;
							indices.push(n, n + 1, n + sides + 1, n + 1, n + sides + 2, n + sides + 1);
						}
						const g = new three.BufferGeometry();
						g.setAttribute("position", new three.Float32BufferAttribute(p, 3));
						g.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
						g.setIndex(indices);
						g.computeVertexNormals();
						return g;
					}
					function streams(paths, steps = 28, sides = 5) {
						const p = [], uv = [], data = [], indices = [];
						for (const path of paths) {
							const start = p.length / 3;
							for (let j = 0; j <= steps; j++) for (let k = 0; k <= sides; k++) {
								p.push(j / steps, Math.cos(k / sides * Math.PI * 2), Math.sin(k / sides * Math.PI * 2));
								uv.push(j / steps, k / sides);
								data.push(...path);
							}
							for (let j = 0; j < steps; j++) for (let k = 0; k < sides; k++) {
								const n = start + j * (sides + 1) + k;
								indices.push(n, n + 1, n + sides + 1, n + 1, n + sides + 2, n + sides + 1);
							}
						}
						const g = new three.BufferGeometry();
						g.setAttribute("position", new three.Float32BufferAttribute(p, 3));
						g.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
						g.setAttribute("aStream", new three.Float32BufferAttribute(data, 4));
						g.setIndex(indices);
						return g;
					}
					const body = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying vec3 vN;varying vec3 vV;varying vec3 vP;${noise}${projectileToon}
        void main(){float rim=pow(1.0-abs(dot(normalize(vN),normalize(vV))),2.0);vec3 c;float alpha=0.97;
          #if VARIANT == 1
            float charge=pow(max(0.0,sin(vP.x*13.0+uTime*9.0)),12.0);
            float stripe=pow(abs(cos(vUv.y*18.85+vP.x*2.0)),20.0);
            c=toonShade(uColor,.24+rim*.40+stripe*.31+charge*.21);
          #else
            float lit=max(0.0,dot(normalize(vN),normalize(vec3(-0.35,0.8,0.5))));
            float edge=pow(abs(cos(vUv.y*18.85)),24.0);
            float sweep=pow(max(0.0,sin(vP.x*3.0-uTime*2.4)),24.0);
            float fracture=1.0-smoothstep(0.02,0.065,abs(sin(vP.x*16.0+vP.y*26.0+vP.z*19.0)));
            c=toonShade(uColor,.18+lit*.53+rim*.17+sweep*.24);
          #endif
          gl_FragColor=vec4(c,alpha);${output}}`, `uniform float uTime;varying vec2 vUv;varying vec3 vN;varying vec3 vV;varying vec3 vP;
        void main(){vUv=uv;vec3 p=position;vP=p;
          #if VARIANT == 1
            p.yz*=0.88+0.12*sin(uTime*9.0-p.x*5.0);
          #endif
          vec4 mv=modelViewMatrix*vec4(p,1.0);vN=normalMatrix*normal;vV=-mv.xyz;gl_Position=projectionMatrix*mv;}`, {}, false);
					body.side = three.FrontSide;
					body.depthWrite = true;
					body.transparent = false;
					let bodyGeometry = lance(.85, .22, 6, 2);
					if (variant === 2) {
						bodyGeometry.dispose();
						const p = [], n = [], uv = [];
						for (const [length, radius, x, y, z, tilt, spin] of [
							[
								.85,
								.23,
								.08,
								0,
								0,
								0,
								.2
							],
							[
								.65,
								.15,
								-.3,
								.23,
								.08,
								-.27,
								.8
							],
							[
								.49,
								.13,
								-.46,
								-.17,
								.17,
								.35,
								2
							],
							[
								.58,
								.14,
								-.36,
								-.03,
								-.24,
								.16,
								4.1
							],
							[
								.3,
								.1,
								-.62,
								.2,
								-.16,
								-.5,
								1.6
							]
						]) {
							const indexed = lance(length, radius, 6, 2), g = indexed.toNonIndexed();
							indexed.dispose();
							g.rotateX(spin);
							g.rotateZ(tilt);
							g.translate(x, y, z);
							g.computeVertexNormals();
							p.push(...g.attributes.position.array);
							n.push(...g.attributes.normal.array);
							uv.push(...g.attributes.uv.array);
							g.dispose();
						}
						bodyGeometry = new three.BufferGeometry();
						bodyGeometry.setAttribute("position", new three.Float32BufferAttribute(p, 3));
						bodyGeometry.setAttribute("normal", new three.Float32BufferAttribute(n, 3));
						bodyGeometry.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
					}
					const core = mesh(bodyGeometry, body, 2);
					core.position.x = .85;
					core.name = "projectile-core";
					corePart(core);
					if (variant === 2) animated.push(() => {
						core.rotation.x = Math.sin(time * .7) * .12;
					});
					const streamMaterial = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vPhase;varying float vFace;${noise}${projectileToon}
        void main(){float h=vUv.x,t=uTime,alpha;vec3 c;
          #if VARIANT == 1
            float packet=pow(max(0.0,sin(h*26.0+t*14.0+vPhase)),10.0);
            alpha=(.18+.75*toonStep(.35,packet))*sin(h*PI);c=toonShade(uColor,.50+packet*.35);
          #else
            float frost=noise2(vec2(h*19.0+t*1.8,vUv.y*7.0+vPhase));
            alpha=pow(1.0-h,1.5)*smoothstep(0.0,.14,h)*(.12+.18*toonStep(.5,frost));c=toonShade(uColor,.53);
          #endif
          gl_FragColor=vec4(c,alpha*uDetail);${output}}`, `${noise}uniform float uTime;attribute vec4 aStream;varying vec2 vUv;varying float vPhase;varying float vFace;
        void main(){float h=position.x,t=uTime,phase=aStream.w;vUv=uv;vPhase=phase;
          float a=aStream.x;float radius=aStream.z;float width;vec3 p;
          #if VARIANT == 1
            float tick=floor(t*18.0);a+=h*.65;
            float j=sin(floor(h*13.0)*17.0+tick+phase)*.055*sin(h*PI);
            radius=radius*sin(h*PI)+j;width=.009+sin(h*PI)*.012;
            p=vec3(.85+.65*uSize-h*aStream.y,cos(a)*radius,sin(a)*radius);
          #else
            radius*=sin(h*PI);a+=h*.7+sin(t*.6+phase)*.12;width=.009+sin(h*PI)*.025;
            p=vec3(.85-.3*uSize-h*aStream.y,cos(a)*radius,sin(a)*radius);
          #endif
          float attach=mix(uSize,1.0,smoothstep(0.0,.65,h));p.yz*=attach;
          // 尾端位置固定，只有近彈體的接合範圍隨核心尺寸改變。
          #if VARIANT == 1
            p.x-=.65*(uSize-1.0)*smoothstep(0.0,1.0,h);
          #else
            p.x+=.3*(uSize-1.0)*smoothstep(0.0,1.0,h);
          #endif
          vec3 normal=vec3(0.0,position.y,position.z);p+=normal*width*attach;
          vec4 mv=modelViewMatrix*vec4(p,1.0);vFace=abs(dot(normalize(normalMatrix*normal),normalize(-mv.xyz)));gl_Position=projectionMatrix*mv;}`, {}, false);
					const trails = mesh(streams(variant === 1 ? [
						[
							.1,
							3,
							.26,
							.3
						],
						[
							1.5,
							2.65,
							.38,
							1.7
						],
						[
							2.8,
							3.4,
							.21,
							3.2
						],
						[
							4.2,
							2.8,
							.34,
							4.6
						],
						[
							5.4,
							3.15,
							.25,
							5.8
						]
					] : [
						[
							.5,
							2.6,
							.34,
							.3
						],
						[
							2.7,
							2,
							.4,
							1.7
						],
						[
							4.8,
							2.35,
							.28,
							3.2
						]
					], 24, 5), streamMaterial, 3);
					trails.name = "projectile-trails";
					if (variant === 1) {
						const arcMaterial = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vPhase;${noise}${projectileToon}
          void main(){float cut=noise2(vec2(floor(vUv.x*9.0),floor(uTime*16.0)+vPhase));float flash=.35+.65*step(.36,cut);float a=sin(vUv.x*PI)*flash;gl_FragColor=vec4(toonShade(uColor,.74),a*uDetail);${output}}`, `${noise}uniform float uTime;attribute vec4 aStream;varying vec2 vUv;varying float vPhase;
          void main(){vUv=uv;vPhase=aStream.w;float h=position.x;float tick=floor(uTime*16.0);float a=aStream.x;
            float jitter=sin(floor(h*10.0)*18.0+tick+aStream.w)*.08;float r=sin(h*PI)*(aStream.z+jitter);
            vec3 p=vec3(.72-h*aStream.y,cos(a)*r,sin(a)*r);p.yz+=position.yz*.012;
            gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`, {}, false);
						const arcs = mesh(streams([
							[
								.4,
								1.5,
								.38,
								.1
							],
							[
								1.8,
								1.2,
								.46,
								1.2
							],
							[
								3.2,
								1.6,
								.39,
								2.7
							],
							[
								4.7,
								1.35,
								.42,
								4.1
							],
							[
								.7,
								.8,
								.52,
								5.3
							],
							[
								3.6,
								.9,
								.54,
								6.9
							]
						], 20, 3), arcMaterial, 4);
						arcs.position.x = .85;
						arcs.name = "projectile-envelope";
						corePart(arcs);
					}
				} else {
					const pos = [], norm = [], orbit = [];
					for (let i = 0; i < 6; i++) {
						const g = new three.OctahedronGeometry(.13);
						for (let k = 0; k < g.attributes.position.count; k++) {
							pos.push(...g.attributes.position.array.slice(k * 3, k * 3 + 3));
							norm.push(...g.attributes.normal.array.slice(k * 3, k * 3 + 3));
							orbit.push(i);
						}
						g.dispose();
					}
					const g = new three.BufferGeometry();
					g.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
					g.setAttribute("normal", new three.Float32BufferAttribute(norm, 3));
					g.setAttribute("aOrbit", new three.Float32BufferAttribute(orbit, 1));
					g.setAttribute("aUnit", new three.Float32BufferAttribute(orbit, 1));
					const gems = mesh(g, shader(`uniform vec3 uColor;varying vec3 vN;varying float vQuantityFade;${projectileToon}void main(){if(vQuantityFade<.5)discard;float l=abs(dot(normalize(vN),normalize(vec3(-0.5,0.8,0.4))));gl_FragColor=vec4(toonShade(uColor,.2+l*.75),1.0);${output}}`, `uniform float uTime,uQuantity,uSpread;attribute float aOrbit;varying vec3 vN;varying float vQuantityFade;
        void main(){vQuantityFade=step(aOrbit,uQuantity-.5);float a=aOrbit*(uQuantity==3.0?2.094395:6.283185307/uQuantity)-uTime*3.0;vec3 p=position*vec3(1.4,0.6,0.6);p+=vec3(sin(a*2.0)*0.09,cos(a)*0.26*uSpread,sin(a)*0.26*uSpread);vN=normalMatrix*normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`, {}, false), 3);
					gems.name = "arcane-missile-cores";
					gems.position.x = .85;
					corePart(gems);
					const p = [], uv = [], indices = [];
					for (let arm = 0; arm < 6; arm++) {
						const start = p.length / 3;
						for (let j = 0; j <= 64; j++) for (let side = 0; side < 2; side++) {
							p.push(j / 64, arm, side * 2 - 1);
							uv.push(j / 64, side);
						}
						for (let j = 0; j < 64; j++) {
							const i = start + j * 2;
							indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
						}
					}
					const geo = new three.BufferGeometry();
					geo.setAttribute("position", new three.Float32BufferAttribute(p, 3));
					geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
					geo.setAttribute("aUnit", new three.Float32BufferAttribute(p.filter((_, i) => i % 3 === 1), 1));
					geo.setIndex(indices);
					const spiral = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vQuantityFade;${projectileToon}void main(){if(vQuantityFade<.5)discard;float edge=abs(vUv.y*2.0-1.0);float a=(1.0-toonStep(.78,edge))*pow(1.0-vUv.x,1.2);float rune=pow(max(0.0,cos(vUv.x*44.0+uTime*5.0)),10.0);float packet=0.32+0.55*rune+0.13*sin(vUv.x*32.0+uTime*6.0);gl_FragColor=vec4(toonShade(uColor,.45+packet*.4),a*(.5+.5*toonStep(.55,packet))*uDetail);${output}}`, `uniform float uTime,uQuantity,uSpread;varying vec2 vUv;varying float vQuantityFade;
        void main(){vUv=uv;vQuantityFade=step(position.y,uQuantity-.5);float h=position.x,a=position.y*(uQuantity==3.0?2.094395:6.283185307/uQuantity)-uTime*3.0+h*12.0;float r=(0.26*mix(uSize,1.0,smoothstep(0.0,0.35,h))+h*0.16)*uSpread;vec3 p=vec3(0.85-h*3.5,cos(a)*r,sin(a)*r);vec4 mv=modelViewMatrix*vec4(p,1.0);mv.y+=position.z*(0.02+(1.0-h)*0.045)*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`, {}, false);
					mesh(geo, spiral, 2).name = "arcane-missile-trails";
				}
			}
			if (kind === 1) {
				flare(-2.4, variant === 2 ? 2.1 : variant === 3 ? 1.8 : 1, 0);
				flare(2.4, variant === 2 ? 2.6 : variant === 3 ? 2.5 : 1.4, 1);
				const arcFragment = `varying vec2 vUv;varying float vArcFade;uniform vec3 uColor;
      void main(){float edge=abs(vUv.y*2.0-1.0),core=exp(-edge*edge*130.0),sheath=exp(-edge*edge*26.0),halo=exp(-edge*edge*5.0);
        float alpha=(core+sheath*.5+halo*.23)*(1.0-smoothstep(.75,1.0,edge))*vArcFade;
        gl_FragColor=vec4(uColor*(.9+sheath*.65)+vec3(core*1.8),alpha);${output}}`;
				function arcGeometry(units, segments, forks = 0) {
					const p = [], uv = [], unit = [], role = [], idx = [];
					for (let id = units - 1; id >= 0; id--) for (let branch = forks; branch >= 0; branch--) {
						const first = p.length / 3, steps = branch ? 24 : segments;
						for (let j = 0; j <= steps; j++) for (let side = 0; side < 2; side++) {
							p.push(j / steps, id, side * 2 - 1);
							uv.push(j / steps, side);
							unit.push(id);
							role.push(branch);
						}
						for (let j = 0; j < steps; j++) {
							const n = first + j * 2;
							idx.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
						}
					}
					const g = new three.BufferGeometry();
					g.setAttribute("position", new three.Float32BufferAttribute(p, 3));
					g.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
					g.setAttribute("aUnit", new three.Float32BufferAttribute(unit, 1));
					g.setAttribute("aRole", new three.Float32BufferAttribute(role, 1));
					g.setIndex(idx);
					return g;
				}
				if (variant < 2) {
					const body = shader(`varying vec2 vUv;varying vec3 vN;varying vec3 vV;uniform float uTime,uQuantity;uniform vec3 uColor;${noise}
        void main(){float v=vUv.y,t=uTime;float alpha=0.6;vec3 c=uColor*1.2;
        #if VARIANT == 0
          float filament=pow(max(0.0,cos(vUv.x*PI*8.0-v*31.0+t*8.0)),20.0);
          float facing=abs(dot(normalize(vN),normalize(vV)));alpha=0.48+filament*0.35;c+=vec3(0.35)+uColor*filament*0.6+vec3(pow(facing,6.0)*0.3);
        #elif VARIANT == 1
          float packet=pow(max(0.0,cos(uQuantity==4.0?v*PI*8.0-t*8.0:v*6.283185307*uQuantity-t*8.0*(uQuantity/4.0))),12.0);float fins=pow(abs(cos(vUv.x*PI*4.0)),6.0);alpha=0.035+packet*(0.55+fins*0.45);c+=vec3(packet*0.8);
        #endif
        gl_FragColor=vec4(c,alpha);${output}}`, `varying vec2 vUv;varying vec3 vN;varying vec3 vV;uniform float uTime,uQuantity;
        void main(){vUv=uv;vec3 p=position;
        #if VARIANT == 1
          float packet=pow(max(0.0,cos(uQuantity==4.0?uv.y*25.13274-uTime*8.0:uv.y*6.283185307*uQuantity-uTime*8.0*(uQuantity/4.0))),6.0);p.xz*=0.35+packet*0.9;
        #endif
        p.xz*=uSize;vec4 mv=modelViewMatrix*vec4(p,1.0);vN=normalMatrix*normal;vV=-mv.xyz;gl_Position=projectionMatrix*mv;}`);
					const radius = variant === 1 ? .12 : .045;
					const beam = mesh(new three.CylinderGeometry(radius, radius, 4.8, 12, 48, true), body, 2);
					beam.rotation.z = -Math.PI / 2;
					if (variant === 1) beam.name = "pulse-body";
					if (variant === 0) {
						const sheath = shader(`varying vec2 vUv;uniform vec3 uColor;uniform float uTime;${noise}
          void main(){float filament=pow(max(0.0,cos(vUv.x*PI*6.0-vUv.y*24.0+uTime*3.0)),24.0);gl_FragColor=vec4(uColor,0.08+filament*0.28);${output}}`);
						const tube = mesh(new three.CylinderGeometry(.13, .13, 4.8, 24, 64, true), sheath, 1);
						tube.rotation.z = -Math.PI / 2;
						corePart(tube, "xz");
					} else {
						const ringMaterial = shader(`varying float vFade;uniform vec3 uColor;void main(){gl_FragColor=vec4(uColor*1.7,vFade*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime;uniform float uStretch;varying float vFade;
          void main(){float life=fract(seed.x+uTime*0.38);vec3 p=vec3(position.z,position.y,position.x);float x;
            x=-2.4+life*4.8;p.yz*=uSize*(0.7+sin(life*3.14159)*0.6);vFade=sin(life*3.14159)*0.85;
          p.x/=uStretch;p.x+=x;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`);
						instanced(new three.TorusGeometry(.26, .012, 5, 32), 12, .025, ringMaterial, 3);
					}
				} else if (variant === 3) {
					const lightning = shader(arcFragment, `varying vec2 vUv;varying float vArcFade;attribute float aRole;uniform float uTime,uQuantity,uStretch;${noise}
        float jag(float h,float cells,float seed){float x=h*cells,k=floor(x);return mix(hash(vec2(k,seed)),hash(vec2(k+1.0,seed)),fract(x))*2.0-1.0;}
        vec3 current(float h,float id){float f=floor(uTime*18.0)+id*31.0,env=sin(h*PI);
          vec2 bend=vec2(jag(h,8.0,f),jag(h,7.0,f+23.0))*(id<.5?.40:.48);
          bend+=vec2(jag(h,72.0,f+71.0),jag(h,68.0,f+121.0))*.075;
          return vec3(h*4.8-2.4,bend*env*uSize);}
        vec3 point(float h,float id,float role){if(role<.5)return current(h,id);
          float root=.16+(role-1.0)*.26+hash(vec2(id,role))*.08,angle=id*2.4+role*2.1;
          vec3 p=current(root,id);float f=floor(uTime*15.0)+id*17.0+role*9.0;
          p+=vec3(h*(.45+hash(vec2(id,role+9.0))*.45)/uStretch,cos(angle)*h*.62,sin(angle)*h*.62)*uSize;
          p.yz+=vec2(jag(h,14.0,f),jag(h,17.0,f+7.0))*sin(h*PI)*.10*uSize;return p;}
        void main(){vUv=uv;float h=position.x,id=position.y,role=aRole;
          float gate=step(id,uQuantity-.5),spark=.3+.7*step(.32,hash(vec2(floor(uTime*13.0),id*7.0+role*11.0)));
          vArcFade=gate*(role<.5?(id<.5?1.0:.48):spark*.55)*(role<.5?1.0:1.0-smoothstep(.65,1.0,h));
          float width=(role<.5?(id<.5?.34:.080):.065*(1.0-h*.82))*uSize;
          vec4 mv=modelViewMatrix*vec4(point(h,id,role),1.0);
          vec4 ahead=modelViewMatrix*vec4(point(min(1.0,h+.035),id,role),1.0),behind=modelViewMatrix*vec4(point(max(0.0,h-.035),id,role),1.0);
          vec2 tangent=ahead.xy-behind.xy;float len=length(tangent);vec2 normal=len>.00001?vec2(-tangent.y,tangent.x)/len:vec2(0.0,1.0);
          mv.xy+=normal*position.z*width*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`, {}, false);
					mesh(arcGeometry(12, 96, 3), lightning, 3).name = "arc-ray-branches";
				}
				if (variant === 2) {
					const pos = [], uvs = [], idx = [];
					for (let blade = 0; blade < 5; blade++) {
						const start = pos.length / 3;
						for (let j = 0; j <= 64; j++) for (let side = 0; side < 2; side++) {
							pos.push(j / 64, side * 2 - 1, blade);
							uvs.push(j / 64, side);
						}
						for (let j = 0; j < 64; j++) {
							const i = start + j * 2;
							idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
						}
					}
					const g = new three.BufferGeometry();
					g.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
					g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
					g.setIndex(idx);
					mesh(g, shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vBlade;${noise}
        void main(){float phase=uTime,h=vUv.x,edge=abs(vUv.y*2.0-1.0);float release=smoothstep(1.52,1.60,phase);
          float head=clamp((phase-1.52)*10.0,0.0,1.08);float gate=1.0-smoothstep(head-0.035,head,h);
          float fiber=0.6+0.4*noise2(vec2(h*24.0-uTime*25.0,edge*5.0+vBlade));float core=exp(-edge*edge*24.0);
          float a=(1.0-smoothstep(0.55,1.0,edge))*fiber*release*gate;
          if(vBlade<0.5)a=max(a,exp(-edge*edge*90.0)*0.09);
          gl_FragColor=vec4(uColor*(1.5+core*0.5)+vec3(core*0.65),a*(vBlade<0.5?0.95:0.5));${output}}`, `uniform float uTime;varying vec2 vUv;varying float vBlade;
        void main(){vUv=uv;float h=position.x,id=position.z;vBlade=id;float phase=uTime;float release=smoothstep(1.52,1.60,phase);
          float a=id*1.256637+uTime*0.25;float profile=pow(max(0.0,sin(h*3.14159)),0.55);float diamonds=pow(abs(sin(h*12.56637-phase*3.0)),3.0);
          float width=(id<0.5?0.035:0.05+profile*(0.12+diamonds*0.14))*uSize;
          if(id>0.5)width*=release;float bend=sin(h*15.0-id+uTime*9.0)*0.035*profile*release*uSize;
          vec3 p=vec3(h*4.8-2.4,cos(a)*(position.y*width+bend),sin(a)*(position.y*width+bend));gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`), 3);
					const charge = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vFade;void main(){float edge=abs(vUv.y*2.0-1.0);float core=exp(-edge*edge*16.0);gl_FragColor=vec4(uColor*1.8+vec3(core*0.35),core*vFade*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime;uniform float uStretch;varying vec2 vUv;varying float vFade;
        void main(){vUv=uv;float phase=uTime,h=uv.x;float charge=min(phase/1.52,1.0);float a=seed.x*6.28318-h*2.6-uTime*2.1;
          float r=(1.0-h)*(0.35+charge*0.65);vec3 p=vec3(-2.4-(1.0-h)*(0.3+seed.y*0.55)/uStretch,cos(a)*r*uSize,sin(a)*r*uSize);
          p.yz+=vec2(cos(a),sin(a))*position.y*0.028*uSize;
          vFade=sin(h*3.14159)*(0.15+charge*0.8)*(1.0-smoothstep(1.55,1.75,phase)*0.40);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`);
					instanced(new three.PlaneGeometry(1, 1, 32, 1), 7, .016, charge, 3);
				}
				for (const end of [-1, 1]) {
					if (variant === 3) {
						const corona = shader(arcFragment, `varying vec2 vUv;varying float vArcFade;uniform float uTime,uEnd,uStretch;${noise}
          vec3 point(float h,float id){float frame=floor(uTime*15.0+id*.3),angle=id*2.39996+uEnd*.7;
            float reach=(uEnd<0.0?.62:1.05)*(.55+hash(vec2(id,uEnd))* .6)*uSize;
            float cell=h*18.0,k=floor(cell),j=mix(hash(vec2(k,frame+id*13.0)),hash(vec2(k+1.0,frame+id*13.0)),fract(cell))-.5;
            float r=h*reach;return vec3(uEnd*2.4+(sin(id*4.7)*r*.38+j*.10*uSize*sin(h*PI))/uStretch,cos(angle)*r+j*.16*uSize*sin(h*PI),sin(angle)*r+j*.13*uSize*sin(h*PI));}
          void main(){vUv=uv;float h=position.x,id=position.y;
            float pulse=.2+.8*step(.38,hash(vec2(floor(uTime*12.0+id*.3),id+uEnd*12.0)));
            vArcFade=pulse*(1.0-smoothstep(.55,1.0,h));
            vec4 mv=modelViewMatrix*vec4(point(h,id),1.0),a=modelViewMatrix*vec4(point(min(1.0,h+.04),id),1.0),b=modelViewMatrix*vec4(point(max(0.0,h-.04),id),1.0);
            vec2 d=a.xy-b.xy;float len=length(d);vec2 n=len>.00001?vec2(-d.y,d.x)/len:vec2(0.0,1.0);
            mv.xy+=n*position.z*(.115*(1.0-h*.85))*uSize*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`, { uEnd: { value: end } }, false);
						mesh(arcGeometry(9, 24), corona, 2).name = end < 0 ? "arc-source-corona" : "arc-impact-corona";
						continue;
					}
					const ringMaterial = shader(`uniform vec3 uColor;uniform float uTime;uniform float uEnd;varying vec2 vUv;${noise}
        void main(){vec2 p=vUv*2.0-1.0;float r=length(p),a=atan(p.y,p.x);float alpha;
        #if VARIANT == 0
          alpha=band(r-0.58,0.018)+band(r-0.76,0.008)*step(0.65,sin(a*8.0-uTime));
        #elif VARIANT == 1
          float wave=fract(uTime*1.2);alpha=band(r-wave*0.92,0.024)*(1.0-wave)+band(r-0.3,0.018);
        #elif VARIANT == 2
          float phase=uTime,charge=min(phase/1.52,1.0),release=smoothstep(1.61,1.65,phase);
          if(uEnd<0.0){float iris=pow(max(0.0,cos(a*5.0-r*6.0-uTime*2.5)),10.0);alpha=(band(r-0.48,0.016)+iris*band(r-0.64,0.09))*charge+exp(-r*r*18.0)*(0.1+charge*0.6);}
          else{float pulse=fract(max(0.0,phase-1.62)*1.7);alpha=(band(r-0.48,0.02)*0.65+band(r-pulse*0.94,0.035)*(1.0-pulse)+pow(max(0.0,cos(a*9.0+uTime*5.0)),12.0)*exp(-r*4.0))*release;}
        #else
          float n=noise2(vec2(a*12.0,floor(uTime*16.0)));alpha=band(r-0.55-n*0.18,0.018)+pow(max(0.0,sin(a*11.0+uTime*5.0)),32.0)*exp(-r*2.0)*0.5;
        #endif
        gl_FragColor=vec4(uColor*1.4,alpha*0.8*uDetail);${output}}`, surfaceVertex, { uEnd: { value: end } });
					const disc = mesh(new three.PlaneGeometry(end < 0 ? 1 : 1.3, end < 0 ? 1 : 1.3), ringMaterial, 2);
					disc.rotation.y = Math.PI / 2;
					disc.position.x = end * 2.4;
				}
			}
			if (kind === 2) {
				const sigil = shader(`
      uniform vec3 uColor;uniform float uTime;varying vec2 vUv;${noise}
      float segment(vec2 p,vec2 a,vec2 b){vec2 d=b-a;return length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.0,1.0));}
      float ink(float d,float w){return band(d,w)+exp(-abs(d)*120.0)*0.12;}
      float polygon(vec2 p,float sides,float radius,float rotation){float a=atan(p.y,p.x)+rotation;float sector=2.0*PI/sides;return cos(floor(0.5+a/sector)*sector-a)*length(p)-radius;}
      void main(){
        vec2 p=(vUv-0.5)*2.0;float r=length(p),a=atan(p.y,p.x),t=uTime;
        if(r>0.99)discard;
        float inkSum=ink(r-0.94,0.003)+ink(r-0.9,0.0018)+ink(r-0.74,0.003);
        float spin=a-t*0.09;
        float cells=(spin+PI)/6.28318*36.0;
        vec2 q=vec2((fract(cells)-0.5)*1.8,(r-0.821)*16.0);
        float id=floor(cells);
        float rune=segment(q,vec2(-0.22,-0.42),vec2(-0.22,0.42));
        rune=min(rune,segment(q,vec2(-0.22,0.31),vec2(0.27,0.10+mod(id,3.0)*0.10)));
        rune=min(rune,segment(q,vec2(-0.22,-0.15),vec2(0.28,-0.35)));
        if(mod(id,2.0)<1.0)rune=min(rune,segment(q,vec2(0.25,-0.35),vec2(0.25,0.34)));
        inkSum+=ink(rune,0.035)*step(0.77,r)*(1.0-step(0.875,r));
        float outerTicks=pow(abs(sin(a*48.0+t*0.12)),32.0)*band(r-0.968,0.012);
        inkSum+=outerTicks*0.7;
        #if VARIANT == 0
          // 花瓣與四向治療十字。
          float petals=0.35+0.16*cos(a*8.0+t*0.12);
          inkSum+=ink(r-petals,0.004)+ink(r-0.6,0.002);
          inkSum+=ink(r-0.17,0.004);
          inkSum+=ink(segment(p,vec2(-0.12,0),vec2(0.12,0)),0.022);
          inkSum+=ink(segment(p,vec2(0,-0.12),vec2(0,0.12)),0.022);
          float ang=floor((a+PI/4.0)/(PI/2.0))*PI/2.0;
          vec2 c=vec2(cos(ang),sin(ang))*0.65;
          vec2 d=p-c;
          inkSum+=ink(segment(d,vec2(-0.035,0),vec2(0.035,0)),0.009)+ink(segment(d,vec2(0,-0.035),vec2(0,0.035)),0.009);
        #elif VARIANT == 1
          // 五向炎輪：長短分明的火刃，避免交疊三角形造成雜亂。
          float sector=2.0*PI/5.0;float angle=mod(a-t*0.055+sector*0.5,sector)-sector*0.5;
          vec2 f=vec2(cos(angle),sin(angle))*r;
          float curve=0.12*sin((f.x-0.18)*7.0);
          float blade=ink(f.y-curve,0.008)*smoothstep(0.14,0.24,f.x)*(1.0-smoothstep(0.54,0.65,f.x));
          float echo=ink(f.y+0.055-curve*0.6,0.003)*smoothstep(0.23,0.32,f.x)*(1.0-smoothstep(0.48,0.60,f.x));
          inkSum+=blade+echo;
          inkSum+=ink(r-0.115,0.005)+ink(polygon(p,5.0,0.075,t*0.055),0.007);
          inkSum+=ink(r-0.67,0.003)*step(0.05,cos(a*5.0-t*0.275));
          inkSum+=ink(polygon(p,5.0,0.60,t*0.055),0.0015)*0.6;
        #elif VARIANT == 2
          // 六角冰晶主幹、分枝與雙層六角結界。
          inkSum+=ink(polygon(p,6.0,0.64,0.0),0.004)+ink(polygon(p,6.0,0.53,PI/6.0),0.002);
          float sector=PI/3.0;float local=mod(a+sector*0.5,sector)-sector*0.5;
          vec2 f=vec2(cos(local),sin(local))*r;
          inkSum+=ink(segment(f,vec2(0.08,0),vec2(0.63,0)),0.005);
          inkSum+=ink(segment(f,vec2(0.30,0),vec2(0.42,0.13)),0.004)+ink(segment(f,vec2(0.30,0),vec2(0.42,-0.13)),0.004);
          inkSum+=ink(segment(f,vec2(0.46,0),vec2(0.55,0.09)),0.003)+ink(segment(f,vec2(0.46,0),vec2(0.55,-0.09)),0.003);
          inkSum+=ink(polygon(p,6.0,0.10,0.0),0.008);
        #else
          // 交錯方印、八角邊界與斷續防禦刻度。
          inkSum+=ink(polygon(p,4.0,0.40,t*0.08),0.004)+ink(polygon(p,4.0,0.40,PI/4.0+t*0.08),0.004);
          inkSum+=ink(polygon(p,8.0,0.65,0.0),0.004)+ink(polygon(p,4.0,0.13,-t*0.15),0.01);
          inkSum+=band(r-0.69,0.012)*step(0.1,sin(a*16.0-t*0.3));
        #endif
        float pulse=0.85+sin(t*1.2)*0.15;float accent=0.0;
        #if VARIANT == 0
          float growth=fract(t*0.26);accent=exp(-pow((r-growth)*22.0,2.0))*sin(growth*PI);pulse=0.68+0.24*pow(0.5+0.5*sin(t*1.5),2.0);
        #elif VARIANT == 1
          float sectorHeat=0.5+0.5*sin(a*5.0-t*2.0);accent=sectorHeat*noise2(p*9.0-t*0.7);pulse=0.72+accent*0.3;
        #elif VARIANT == 2
          float freeze=fract(t*0.14);accent=exp(-pow((r-freeze)*30.0,2.0))*sin(freeze*PI);pulse=0.82;
        #else
          accent=pow(max(0.0,cos(a*4.0-t*1.2-r*5.0)),16.0);pulse=0.76;
        #endif
        float alpha=min(inkSum*(0.72+accent*0.65),1.0)*pulse;
        gl_FragColor=vec4(uColor*1.4+vec3(0.04),alpha*uDetail);${output}
      }`);
				const circle = mesh(new three.PlaneGeometry(4.5, 4.5), sigil, 1);
				circle.rotation.x = -Math.PI / 2;
				circle.position.y = .025;
				corePart(circle);
				const aura = shader(`
      uniform vec3 uColor;uniform float uTime;varying vec2 vUv;${noise}
      void main(){vec2 p=vUv*2.0-1.0;float r=length(p),t=uTime;float a=0.0;vec3 c=uColor;
        #if VARIANT == 0
          float wave=fract(t*0.26);a=exp(-r*r*5.0)*0.035+exp(-pow((r-wave)*18.0,2.0))*sin(wave*PI)*0.12;
        #elif VARIANT == 1
          float n=noise2(p*7.0+vec2(t*0.3,-t*0.4));float vein=pow(1.0-abs(sin(p.x*19.0+p.y*11.0+n*7.0)),7.0);a=(0.025+vein*0.15)*(1.0-smoothstep(0.2,0.87,r));c=uColor*(0.6+n*0.8);
        #elif VARIANT == 2
          float crystal=pow(abs(cos(atan(p.y,p.x)*3.0)),18.0);a=(crystal*0.06+noise2(p*18.0)*0.025)*(1.0-smoothstep(0.4,0.9,r));
        #else
          a=band(r-0.78,0.014)*(0.08+0.07*sin(t*2.0))+exp(-r*r*5.0)*0.025;
        #endif
        gl_FragColor=vec4(c,a*uDetail);${output}}
    `);
				const ground = mesh(new three.PlaneGeometry(4.8, 4.8), aura, 0);
				ground.rotation.x = -Math.PI / 2;
				ground.position.y = .015;
				if (variant === 3) {
					const shield = shader(`
        uniform vec3 uColor;uniform float uTime;varying vec2 vUv;${noise}
        void main(){
          vec2 grid=vec2(vUv.x*24.0,vUv.y*12.0);grid.x+=mod(floor(grid.y),2.0)*0.5;vec2 cell=abs(fract(grid)-0.5);
          float tile=band(max(cell.x*0.866+cell.y*0.5,cell.y)-0.44,0.018);
          float latitude=sin(vUv.y*PI*0.5);float scan=exp(-pow((vUv.y-fract(uTime*0.17))*20.0,2.0));
          float alpha=(tile*(0.11+scan*0.22)+scan*0.04)*latitude;
          gl_FragColor=vec4(uColor*(1.0+scan*0.6),alpha*uDetail);${output}}
      `);
					corePart(mesh(new three.SphereGeometry(1.85, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), shield, 2));
				}
			}
			if (kind === 3) {
				if (variant === 0) {
					const fire = shader(`varying vec2 vUv;varying float vSeed;uniform vec3 uColor;uniform float uTime;${noise}${flame}
        void main(){vec2 p=vUv*2.0-1.0;float t=uTime;float angle=vSeed*6.28+t*0.45;p=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*p;
          float n=fbm(p*3.2+vec2(vSeed*17.0,-t*1.0));float fine=noise2(p*9.0+n*3.0);float d=length(p)+(n-0.5)*0.28;
          float body=smoothstep(0.18,0.70,n+(1.0-d)*0.35);float heat=max(0.0,1.0-t*0.7);
          vec2 fireUv=vec2(vUv.x+sin(vUv.y*8.0-t*4.0)*0.055,vUv.y*vUv.y);
          vec3 burn=flameErosion(fireUv,t*1.3,vSeed*7.0);
          vec3 ember=flameColor(uColor,clamp(n*0.65+burn.y*0.5,0.0,1.0))*mix(0.7,1.1,fine);
          vec3 color=mix(vec3(0.045,0.035,0.028),ember,smoothstep(0.0,0.6,heat));
          float alpha=(1.0-smoothstep(0.45,1.0,d))*body*smoothstep(0.0,0.08,t)*(1.0-smoothstep(0.8,2.0,t));
          alpha*=mix(1.0,0.35+burn.x*0.65,heat);
          #if TOON == 1
            color=mix(styleColor(uColor*.23,.2+n*.65),styleHeat(uColor,.12+n*.33+(1.0-d)*.38+burn.y*.18-p.y*.08),smoothstep(.0,.6,heat));
            alpha=(1.0-smoothstep(.72,.94,d))*smoothstep(.24,.42,n+(1.0-d)*.35)*smoothstep(.0,.08,t)*(1.0-smoothstep(.8,2.0,t));
          #endif
          gl_FragColor=vec4(color,alpha*(TOON==1?.68:.85));${output}}`, `attribute vec4 seed;uniform float uTime;varying vec2 vUv;varying float vSeed;
        void main(){vUv=uv;vSeed=seed.w;float t=uTime,rise=1.0-exp(-t*6.0),a=seed.x*6.28318;
          vec3 p=vec3(cos(a)*rise*(0.15+seed.y*0.65),rise*(0.4+seed.y*1.5)+t*0.2,sin(a)*rise*(0.15+seed.y*0.65))*uSize;p.y-=1.35;
          vec4 mv=modelViewMatrix*vec4(p,1.0);mv.xy+=position.xy*(0.3+rise*1.5)*(0.8+seed.z*0.4)*uSize*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`, {}, false);
					instanced(new three.PlaneGeometry(1, 1), 12, .025, fire, 1);
				}
				if (variant === 1) {
					if (toon) {
						const positions = [], uvs = [], units = [], roles = [], indices = [];
						for (let branch = 71; branch >= 0; branch--) {
							const role = Math.floor(branch % 36 / 12), unit = branch % 12 + (branch >= 36 ? 12 : 0);
							const steps = role === 0 ? 64 : 16, start = positions.length / 3;
							for (let j = 0; j < steps; j++) {
								const i = start + j * 4;
								for (const [u, v] of [
									[0, 0],
									[1, 0],
									[0, 1],
									[1, 1]
								]) {
									positions.push(j / steps, (j + 1) / steps, branch);
									uvs.push(u, v);
									units.push(unit);
									roles.push(role);
								}
								indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
							}
						}
						const arcs = new three.BufferGeometry();
						arcs.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
						arcs.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
						arcs.setAttribute("aUnit", new three.Float32BufferAttribute(units, 1));
						arcs.setAttribute("aRole", new three.Float32BufferAttribute(roles, 1));
						arcs.setIndex(indices);
						const electric = shader(`uniform vec3 uColor;varying vec2 vStroke;varying float vHalfLength;varying float vFade;
          void main(){float edge=length(vec2(max(0.0,abs(vStroke.x)-vHalfLength),vStroke.y)),core=exp(-edge*edge*180.0),sheath=exp(-edge*edge*40.0),halo=exp(-edge*edge*6.0);
            vec3 cyan=pow(uColor,vec3(.55))*vec3(.65,1.4,1.0),c=mix(uColor,cyan,sheath)+vec3(core*1.5);
            float alpha=(core+sheath*.65+halo*.18)*(1.0-smoothstep(.8,1.0,edge))*vFade;
            gl_FragColor=vec4(c,alpha);${output}gl_FragColor.rgb*=min(1.0,gl_FragColor.a);gl_FragColor.a=min(1.0,gl_FragColor.a)*.6;}`, `uniform float uTime,uQuantity;attribute float aUnit,aRole;varying vec2 vStroke;varying float vHalfLength;varying float vFade;${noise}
          vec3 direction(float id){float a=id*2.39996;return normalize(vec3(cos(a),.12+pow(hash(vec2(id,3.0)),2.0)*1.5,sin(a)));}
          vec3 pointOnArc(float id,float h){vec3 dir=direction(id);vec3 side=normalize(cross(dir,vec3(0,1,0)));vec3 up=cross(side,dir);
            float cell=h*8.0,i=floor(cell),f=fract(cell),frame=floor(uTime*18.0);
            float j=mix(hash(vec2(id*3.0+frame,i)),hash(vec2(id*3.0+frame,i+1.0)),f)-.5;
            float k=mix(hash(vec2(id*7.0+frame,i+13.0)),hash(vec2(id*7.0+frame,i+14.0)),f)-.5;
            float fine=h*64.0,fi=floor(fine);float micro=(mix(hash(vec2(id+frame,fi)),hash(vec2(id+frame,fi+1.0)),fract(fine))-.5)*.04;
            return dir*h*(2.4+hash(vec2(id,9.0))*1.25)+(side*(j*.65+micro)+up*k*.40)*sin(h*PI*.9)+vec3(0,sin(h*PI)*(.25+hash(vec2(id,12.0))*.55),0);}
          float pulse(float t,float start,float end){return smoothstep(start,start+.035,t)*(1.0-smoothstep(end-.06,end,t));}
          vec3 branchPoint(float id,float branch,float role,float h,float growth){
            if(role<.5)return pointOnArc(id,h*growth);
            float fork=role<1.5?.3125:.625,offset=role<1.5?1.0:-1.0;vec3 dir=direction(id),side=normalize(cross(dir,vec3(0,1,0))),split=normalize(dir*.5+side*offset*.85+vec3(0,.28,0));
            float child=clamp((growth-fork)/(1.0-fork),0.0,1.0),lengthBranch=.5+hash(vec2(branch,7.0))*.85,cell=h*13.0,i=floor(cell),frame=floor(uTime*15.0)+branch;
            float jag=mix(hash(vec2(frame,i)),hash(vec2(frame,i+1.0)),fract(cell))-.5;
            return pointOnArc(id,fork*growth)+split*h*lengthBranch*child+side*jag*.22*sin(h*PI)*child;
          }
          void main(){float branch=position.z,id=aUnit,h=(position.x+position.y)*.5,t=uTime;
            float delay=.035+hash(vec2(id,5.0))*.085;float growth=clamp((t-delay)*6.5,0.0,1.0);
            vec3 p0=branchPoint(id,branch,aRole,position.x,growth),p1=branchPoint(id,branch,aRole,position.y,growth);float width=.17+hash(vec2(id,2.0))*.08;
            if(aRole>.5)width*=.48*(1.0-h*.75);
            float main=pulse(t,delay,.58+hash(vec2(id,4.0))*.22);
            float echo=pulse(t,.78+hash(vec2(id,8.0))*.27,.93+hash(vec2(id,8.0))*.27)*.8;
            echo+=pulse(t,1.28+hash(vec2(id,6.0))*.34,1.41+hash(vec2(id,6.0))*.34)*.6;
            echo+=pulse(t,1.85+hash(vec2(id,11.0))*.12,1.97+hash(vec2(id,11.0))*.12)*step(.72,hash(vec2(id,12.0)))*.4;
            float flicker=aRole<.5?1.0:.45+.45*hash(vec2(branch,floor(t*(14.0+aRole*3.0))));
            vFade=max(main,echo)*growth*step(aUnit,uQuantity-.5)*flicker*min(1.0,sqrt(12.0/uQuantity));width*=1.0-smoothstep(.88,1.0,h)*.78;
            p0*=uSize;p0.y-=1.20;p1*=uSize;p1.y-=1.20;vec4 m0=modelViewMatrix*vec4(p0,1),m1=modelViewMatrix*vec4(p1,1);vec2 delta=m1.xy-m0.xy;float len=length(delta);vec2 along=len<.0001?vec2(1,0):delta/len;
            width*=uSize*length(modelMatrix[1].xyz);vec4 mv=mix(m0,m1,uv.x);mv.xy+=(along*(uv.x*2.0-1.0)+vec2(-along.y,along.x)*(uv.y*2.0-1.0))*width;
            vHalfLength=len/max(width,.00001)*.5;vStroke=vec2((uv.x*2.0-1.0)*(vHalfLength+1.0),uv.y*2.0-1.0);
            gl_Position=projectionMatrix*mv;}`, {}, false);
						electricBlend(electric);
						mesh(arcs, electric, 2).name = "energy-burst-arcs";
						const fragments = shader(`uniform vec3 uColor;varying vec2 vUv;varying float vFade;
          void main(){vec2 q=vUv*2.0-1.0;float core=exp(-q.y*q.y*90.0),halo=exp(-q.y*q.y*8.0),tip=1.0-smoothstep(.2,1.0,abs(q.x));
            gl_FragColor=vec4(uColor*1.3+vec3(core*1.8),(core+halo*.25)*tip*vFade*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime;varying vec2 vUv;varying float vFade;${noise}
          void main(){vUv=uv;float t=uTime,a=seed.x*PI*2.0,dt=max(0.0,t-.09-seed.w*.09);vec3 dir=normalize(vec3(cos(a),.4+seed.y*1.8,sin(a)));
            vec3 p=dir*(.35+(1.0-exp(-dt*3.0))*(1.2+seed.z*1.8));p*=uSize;p.y-=1.2;
            vec4 mv=modelViewMatrix*vec4(p,1);vec2 along=normalize((modelViewMatrix*vec4(dir,0)).xy+vec2(.0001));vec2 side=vec2(-along.y,along.x);
            float jag=(hash(vec2(seed.w*71.0,floor(uv.x*4.0+.01)))-.5)*sin(uv.x*PI);
            mv.xy+=(along*position.x*(.22+seed.z*.45)+side*(jag*.05+position.y*.16))*uSize*length(modelMatrix[1].xyz);
            vFade=smoothstep(.0,.07,dt)*(1.0-smoothstep(.28+seed.z*.15,.65+seed.z*.3,dt));gl_Position=projectionMatrix*mv;}`, {}, false);
						instanced(new three.PlaneGeometry(1, 1, 4, 1), 36, .06, fragments, 3);
					} else {
						const pos = [], uvs = [], idx = [];
						for (let ray = 0; ray < 18; ray++) {
							const start = pos.length / 3;
							for (let j = 0; j <= 24; j++) for (let side = 0; side < 2; side++) {
								pos.push(j / 24, side * 2 - 1, ray);
								uvs.push(j / 24, side);
							}
							for (let j = 0; j < 24; j++) {
								const i = start + j * 2;
								idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
							}
						}
						const g = new three.BufferGeometry();
						g.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
						g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
						g.setIndex(idx);
						mesh(g, shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vFade;varying float vRay;${noise}
        void main(){float edge=abs(vUv.y*2.0-1.0);float core=exp(-edge*edge*28.0);float n=noise2(vec2(vUv.x*21.0,vRay*3.1));
          float erosion=smoothstep(0.08,0.30,n-uTime*0.22+0.25);float front=exp(-pow((vUv.x-fract(uTime*1.6+vRay*0.13))*16.0,2.0));
          float broken=(0.25+0.75*erosion)*(0.6+front*0.7);float alpha=(1.0-smoothstep(0.6,1.0,edge))*vFade*broken;vec3 c=uColor*(1.3+core)+vec3(core*.85);
          #if TOON == 1
            c=styleColor(uColor,.28+core*.55+front*.12);alpha=(1.0-smoothstep(.78,1.0,edge))*vFade*(.35+.65*erosion);
          #endif
          gl_FragColor=vec4(c,alpha);${output}}`, `uniform float uTime;varying vec2 vUv;varying float vFade;varying float vRay;${noise}
        void main(){vUv=uv;float id=position.z;vRay=id;float h=position.x,t=uTime,dt=max(0.0,t-0.04-hash(vec2(id,5.0))*0.055);float a=id*2.39996;
          float growth=1.0-exp(-dt*11.0);float lengthRay=(1.5+hash(vec2(id,7.0))*1.8)*growth;
          float outward=0.3+hash(vec2(id,4.0))*0.9;
          vec3 dir=normalize(vec3(cos(a)*outward,0.65+hash(vec2(id,3.0)),sin(a)*outward));
          float bend=sin(h*PI)*sin(floor(h*8.0)*1.7+id)*0.11;
          vec3 p=dir*(h*lengthRay+max(0.0,t-0.3)*0.55);p.xz+=vec2(-sin(a),cos(a))*bend;
          float width=pow(max(0.0,sin(h*PI)),1.2)*(0.09+hash(vec2(id,1.0))*0.13)*growth;
          p.xz+=vec2(-sin(a),cos(a))*position.y*width;p*=uSize;p.y-=1.20;
          vFade=smoothstep(0.04,0.12,t)*(1.0-smoothstep(0.22+hash(vec2(id,9.0))*0.2,0.85,t));
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`), 2);
						const fragments = shader(`uniform vec3 uColor;varying float vFade;varying vec2 vUv;void main(){vec2 q=vUv*2.0-1.0;float w=0.045+(1.0-vUv.y)*0.25;float d=abs(q.x+q.y*0.32);float rim=(1.0-smoothstep(0.015,0.07,abs(d-w)))+(1.0-smoothstep(w*0.5,w,d))*0.18;rim*=sin(vUv.y*3.14159);vec3 c=uColor*1.8+vec3(.2);
          #if TOON == 1
            c=styleColor(uColor,.38+vUv.y*.42);rim=smoothstep(.12,.25,rim);
          #endif
          gl_FragColor=vec4(c,rim*vFade*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime;varying float vFade;varying vec3 vN;varying vec2 vUv;
        void main(){vUv=uv;float t=max(0.0,uTime-0.09),a=seed.x*6.28318,flight=1.0-exp(-t*3.5);vec3 p=position*vec3(1.0,1.6,1.0)*(0.6+seed.z);
          float b=t*(2.0+seed.z*4.0)+a;mat2 rot=mat2(cos(b),-sin(b),sin(b),cos(b));p.xy=rot*p.xy;vec3 n=normal;n.xy=rot*n.xy;vN=normalMatrix*n;
          p+=vec3(cos(a)*flight*(0.4+seed.z*1.6),flight*(0.6+seed.y*2.2)-t*t*0.35,sin(a)*flight*(0.4+seed.z*1.6));p*=uSize;p.y-=1.25;vFade=smoothstep(0.04,0.16,uTime)*(1.0-smoothstep(0.55,1.65,uTime));gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`, {}, false);
						instanced(new three.PlaneGeometry(.32, .32), 36, .06, fragments, 3);
					}
					const flash = shader(`uniform float uTime;uniform vec3 uColor;varying vec2 vUv;${noise}
        void main(){vec2 p=vUv*2.0-1.0;float r=length(p),a=atan(p.y,p.x),t=uTime;float hot=exp(-r*r*160.0),inner=exp(-r*r*40.0),halo=exp(-r*r*5.0);float spokes=pow(abs(cos(a*3.0)),35.0)*exp(-r*6.0)+exp(-p.y*p.y*1500.0-abs(p.x)*4.0);float fade=smoothstep(0.0,0.035,t)*(1.0-smoothstep(.18,.52,t));vec3 c=mix(uColor,pow(uColor,vec3(.55))*vec3(.65,1.4,1.0),inner)+vec3(hot*2.0);
          gl_FragColor=vec4(c,(hot+inner*.6+halo*.22+spokes*.32)*fade);${output}
          #if TOON == 1
            gl_FragColor.rgb*=min(1.0,gl_FragColor.a);gl_FragColor.a=min(1.0,gl_FragColor.a)*.6;
          #endif
        }`, `uniform float uTime;varying vec2 vUv;
        void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(0,-1.20+uSize*0.12,0,1);mv.xy+=position.xy*uSize*(1.1+min(uTime,.25)*3.6)*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`);
					if (toon) electricBlend(flash);
					mesh(new three.PlaneGeometry(2, 2), flash, 4);
				}
				if (variant === 2) {
					const pos = [], uvs = [], idx = [];
					for (let k = 0; k < 7; k++) {
						const base = pos.length / 3;
						for (const [u, v] of [
							[0, 0],
							[1, 0],
							[0, 1],
							[1, 1]
						]) {
							pos.push(u - .5, v - .5, k);
							uvs.push(u, v);
						}
						idx.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
					}
					const g = new three.BufferGeometry();
					g.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
					g.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
					g.setIndex(idx);
					const cloud = mesh(g, shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vFade,vSeed;varying vec3 vKeyLight;${noise}${flow}${smokeLight}
        void main(){vec2 q=vUv*2.0-1.0;float turn=uTime*(.9+fract(vSeed*.37)) +vSeed*2.4;q=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*q;
          vec3 n=noiseGradient(q*2.6+vec2(vSeed*17.0,-uTime*.65));float d=length(q)+(n.x-.5)*.30;vec2 optics=smokeOptics(q,n.yz*2.6,n.x,vKeyLight);
          float a=(1.0-smoothstep(.68,.96,d))*smoothstep(.13,.40,n.x)*vFade;
          vec3 c=uColor*(.12+optics.x*.4);
          #if TOON == 1
            c=styleColor(uColor*.52,.16+optics.x*.55+n.x*.18);
          #endif
          gl_FragColor=vec4(c,a*.86);${output}
        }`, `uniform float uTime;varying vec2 vUv;varying float vFade,vSeed;varying vec3 vKeyLight;
        void main(){vUv=uv;float id=position.z;vSeed=id;float seed=fract(id*.618034),t=max(.0,uTime-seed*.14);
          float a=id*2.39996-t*.25,grow=1.0-exp(-t*6.0),roll=t*(1.5+seed*.4);
          float r=.16+grow*(1.05+seed*.45)+t*.28;
          vec3 p=vec3(cos(a)*r,-1.35+(sin(min(roll,3.14159))*.58+.08)*grow,sin(a)*r);p.y=-1.35+(p.y+1.35)*uSize;p.xz*=uSize;
          vec4 mv=modelViewMatrix*vec4(p,1.0);mv.xy+=position.xy*vec2(1.15+seed*.5,.85+seed*.3)*grow*(1.0+t*.25)*uSize*length(modelMatrix[1].xyz);
          vFade=smoothstep(.0,.08,t)*(1.0-smoothstep(.80+seed*.25,1.65+seed*.2,t));vKeyLight=normalize(mat3(viewMatrix)*vec3(-.45,.8,.55));gl_Position=projectionMatrix*mv;
        }`, {}, false), 1);
					cloud.material.userData.ownLifecycle = true;
					const fans = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vFade;varying float vSeed;${noise}
        void main(){vec2 q=vUv*2.0-1.0;float n=fbm(vec2(q.x*3.0+vSeed*15.0,q.y*4.0-uTime));float width=(0.3+vUv.y*0.5)*(0.55+n*0.6);float a=(1.0-smoothstep(width*0.5,width,abs(q.x)))*sin(vUv.y*PI)*smoothstep(0.22,0.62,n);vec3 c=uColor*(.13+n*.34);
          #if TOON == 1
            c=styleColor(uColor*.7,.20+n*.70);a=(1.0-smoothstep(width*.75,width,abs(q.x)))*sin(vUv.y*PI)*smoothstep(.22,.42,n);
          #endif
          gl_FragColor=vec4(c,a*vFade*.42);${output}}`, `attribute vec4 seed;uniform float uTime;varying vec2 vUv;varying float vFade;varying float vSeed;
        void main(){vUv=uv;vSeed=seed.w;float t=uTime,dt=max(0.0,t-seed.w*0.10),a=seed.x*6.28318;float rise=1.0-exp(-dt*8.0),h=uv.y;
          float r=h*rise*(0.35+seed.z*1.0)+dt*0.2;vec3 p=vec3(cos(a)*r,h*rise*(.7+seed.y*1.0)-h*dt*dt*0.75,sin(a)*r);
          p*=uSize;p.y-=1.34;vec4 mv=modelViewMatrix*vec4(p,1.0);mv.x+=position.x*(0.16+h*0.75)*rise*uSize*length(modelMatrix[1].xyz);
          vFade=smoothstep(0.01,0.10,dt)*(1.0-smoothstep(0.25+seed.y*0.15,1.2,dt));gl_Position=projectionMatrix*mv;}`, {}, false, { CLOUD: 1 });
					instanced(new three.PlaneGeometry(1, 1, 1, 12), 18, .045, fans, 2);
					const chips = shader(`uniform vec3 uColor;varying float vFade;varying vec3 vN;void main(){float l=0.3+max(0.0,dot(normalize(vN),normalize(vec3(-0.5,0.8,0.3))));vec3 c=uColor*l*.25;
          #if TOON == 1
            c=styleColor(uColor*.35,l*.65);
          #endif
          gl_FragColor=vec4(c,vFade*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime;varying float vFade;varying vec3 vN;
        void main(){float t=uTime,a=seed.x*6.28318;vec3 p=position*vec3(1.3,0.4,0.8)*(0.4+seed.w);float spin=a+t*7.0;mat2 rot=mat2(cos(spin),-sin(spin),sin(spin),cos(spin));p.xy=rot*p.xy;vec3 n=normal;n.xy=rot*n.xy;vN=normalMatrix*n;
          p+=vec3(cos(a)*t*(0.8+seed.z),max(0.02,(1.8+seed.y*1.8)*t-3.0*t*t),sin(a)*t*(0.8+seed.z));p*=uSize;p.y-=1.35;vFade=smoothstep(0.0,0.05,t)*(1.0-smoothstep(0.55,1.5,t));gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`, {}, false);
					instanced(new three.TetrahedronGeometry(.075), 28, .055, chips, 3);
				}
				if (variant === 3) {
					const pos = [], centers = [], seeds = [], units = [];
					for (let i = 0; i < 18; i++) {
						const seed = i < 9 ? i / 9 : (i - 9 + .5) / 9;
						const a = seed * Math.PI * 2, r = i === 0 ? 0 : .25 + i % 3 * .12, h = 1.3 + i % 4 * .35;
						const c = [
							Math.cos(a) * r,
							0,
							Math.sin(a) * r
						];
						const points = [
							[
								0,
								-.12,
								0
							],
							[
								.19,
								.4,
								0
							],
							[
								0,
								.4,
								.19
							],
							[
								-.19,
								.4,
								0
							],
							[
								0,
								.4,
								-.19
							],
							[
								Math.cos(a) * .35,
								h,
								Math.sin(a) * .35
							]
						];
						for (const tri of [
							[
								0,
								2,
								1
							],
							[
								0,
								3,
								2
							],
							[
								0,
								4,
								3
							],
							[
								0,
								1,
								4
							],
							[
								5,
								1,
								2
							],
							[
								5,
								2,
								3
							],
							[
								5,
								3,
								4
							],
							[
								5,
								4,
								1
							]
						]) for (const k of tri) {
							pos.push(...points[k]);
							centers.push(...c);
							seeds.push(seed);
							units.push(i);
						}
					}
					const g = new three.BufferGeometry();
					g.setAttribute("position", new three.Float32BufferAttribute(pos, 3));
					g.setAttribute("aCenter", new three.Float32BufferAttribute(centers, 3));
					g.setAttribute("aSeed", new three.Float32BufferAttribute(seeds, 1));
					g.setAttribute("aUnit", new three.Float32BufferAttribute(units, 1));
					g.computeVertexNormals();
					const crystal = shader(`uniform vec3 uColor;uniform float uTime;varying vec3 vN;varying vec3 vCrystal;varying float vFade;${noise}
        void main(){float light=0.3+max(dot(normalize(vN),normalize(vec3(-0.6,0.8,0.3))),0.0);
          float n=noise2(vCrystal.xy*8.0+vCrystal.z*5.0);float crack=1.0-smoothstep(0.03,0.12,abs(sin(vCrystal.y*17.0+vCrystal.x*23.0+n*4.0)));
          #if TOON == 1
            crack=1.0-smoothstep(.04,.13,abs(sin(vCrystal.y*7.0+vCrystal.x*9.0+n)));
          #endif
          float fracture=smoothstep(0.10,0.35,uTime)*crack;float dissolve=smoothstep(0.0,0.14,n-(uTime-0.8)*0.65);
          vec3 c=uColor*(0.3+light*0.6+fracture*0.8)+vec3(pow(light,6.0)*0.3);
#if TOON == 1
            c=styleColor(uColor,.14+light*.55+fracture*.22);
          #endif
          gl_FragColor=vec4(c,vFade*dissolve);${output}}`, `attribute vec3 aCenter;attribute float aSeed,aUnit;uniform float uTime,uQuantity;varying vec3 vN;varying vec3 vCrystal;varying float vFade;
        void main(){vCrystal=position;float t=uTime,growth=smoothstep(0.0,0.16,t),flight=max(0.0,t-0.24);vec3 p=position*growth*uSize;float a=aSeed*6.28318;float spin=flight*(aSeed-0.5)*2.0;mat2 rot=mat2(cos(spin),-sin(spin),sin(spin),cos(spin));p.xy=rot*p.xy;vec3 n=normal;n.xy=rot*n.xy;vN=normalMatrix*n;
          p+=aCenter+vec3(cos(a)*flight*1.5,-1.35+flight*(1.3+aSeed)-flight*flight*2.0,sin(a)*flight*1.5);vFade=(1.0-smoothstep(0.8,1.7,t))*step(aUnit,uQuantity-.5);gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`, {}, false);
					mesh(g, crystal, 2).name = "ice-shatter-crystals";
				}
				if (variant === 3) {
					const shards = shader(`uniform vec3 uColor;varying float vFade;varying vec3 vN;void main(){float light=0.35+max(dot(normalize(vN),normalize(vec3(-0.6,0.8,0.4))),0.0);vec3 c=uColor*(.7+light);
        #if TOON == 1
          c=styleColor(uColor,light*.7);
        #endif
        gl_FragColor=vec4(c,vFade*uDetail);${output}}`, `
        attribute vec4 seed;uniform float uTime;varying float vFade;varying vec3 vN;
        void main(){float t=uTime,a=seed.x*6.28318;float dt=max(0.0,t-seed.w*0.1);float speed=0.5+seed.z*1.4;vec3 c=vec3(cos(a)*dt*speed,max(-1.32,-1.32+(2.0+seed.y*3.8)*dt-2.4*dt*dt),sin(a)*dt*speed);vec3 p=position;p.y*=2.2;float spin=a+t*2.0;mat2 rot=mat2(cos(spin),-sin(spin),sin(spin),cos(spin));p.xy=rot*p.xy;p*=0.6+seed.z;vN=normalMatrix*normal;vFade=pow(max(0.0,1.0-t/2.8),1.3);gl_Position=projectionMatrix*modelViewMatrix*vec4(c+p,1.0);}
      `, {}, false);
					instanced(new three.OctahedronGeometry(.12), Math.ceil(cap * .08), .08, shards, 2);
				}
				const positions = [], uvs = [], indices = [];
				for (let ray = 0; ray < 10; ray++) {
					const start = positions.length / 3;
					for (let j = 0; j <= 16; j++) for (let side = 0; side < 2; side++) {
						positions.push(side * 2 - 1, j / 16, ray / 10 * 2 * Math.PI);
						uvs.push(side, j / 16);
					}
					for (let j = 0; j < 16; j++) {
						const i = start + j * 2;
						indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
					}
				}
				const jets = new three.BufferGeometry();
				jets.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
				jets.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				jets.setIndex(indices);
				const jetMaterial = shader(`
      uniform vec3 uColor;uniform float uTime;varying vec2 vUv;${noise}
      void main(){float t=uTime;float side=1.0-smoothstep(0.1,1.0,abs(vUv.x*2.0-1.0));float n=fbm(vec2(vUv.x*4.0,vUv.y*8.0-t*4.0));float mask=smoothstep(0.2,0.75,n+side*0.3);float life=smoothstep(0.0,0.1,t)*(1.0-smoothstep(0.15,0.75,t));vec3 c=uColor*1.5;
      #if TOON == 1
        c=styleHeat(uColor,.25+n*.6);mask=smoothstep(.32,.46,n+side*.3);
      #endif
      gl_FragColor=vec4(c,side*mask*life*(1.0-vUv.y)*0.6);${output}}
    `, `
      uniform float uTime;varying vec2 vUv;
      void main(){vUv=uv;float t=uTime,h=position.y,a=position.z;float growth=1.0-exp(-t*7.0);float height=2.0+sin(a*7.1)*0.7;float rad=h*growth*(0.55+sin(a*4.0)*0.18);
        vec3 p=vec3(cos(a)*rad,-1.35+h*height*growth,sin(a)*rad);float width=(1.0-h)*0.35*growth;
        p.xz+=vec2(-sin(a),cos(a))*position.x*width;p.y-=max(0.0,t-0.5)*h*0.6;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}
    `, {}, variant !== 2);
				if (variant === 0) corePart(mesh(jets, jetMaterial, 2), "xyz", -1.35);
				else jets.dispose();
				const wave = shader(`
      uniform vec3 uColor;uniform float uTime;varying vec2 vUv;${noise}
      void main(){vec2 p=vUv*2.0-1.0;float r=length(p),t=uTime;float radius=(1.0-exp(-t*3.5))*0.82;float wave=exp(-pow((r-radius)*45.0,2.0));float dust=exp(-pow((r-radius+0.07)*14.0,2.0))*fbm(p*8.0)*0.45;float fade=pow(max(0.0,1.0-t/2.4),2.0);float alpha=(wave*0.7+dust)*fade;
        #if VARIANT == 0
          alpha*=0.22;
        #elif VARIANT == 1
          alpha=(wave*.22+dust*.28+exp(-r*r*12.0)*.18)*smoothstep(.0,.08,t)*(1.0-smoothstep(.32,.8,t));
        #elif VARIANT == 2
          float corrugation=noise2(p*14.0);float compress=pow(max(0.0,cos((r-radius)*110.0+corrugation*2.0)),12.0);
          float wake=exp(-pow((r-radius+0.055)*20.0,2.0));alpha=(wave*0.24+compress*wake*0.20)*fade*(1.0-smoothstep(0.4,1.1,t));
        #else
          float a=atan(p.y,p.x);alpha=(wave*0.35+band(r-radius*0.55,0.004)*step(0.1,cos(a*12.0)))*fade;
        #endif
        vec3 c=uColor*(.7+wave);
        #if TOON == 1
          c=styleColor(uColor,.35+wave*.5);
          #if VARIANT == 1
            c=pow(uColor,vec3(.55))*vec3(.65,1.4,1.0)+vec3(wave*.2);
          #endif
        #endif
        gl_FragColor=vec4(c,alpha);${output}}
    `);
				const disc = mesh(new three.PlaneGeometry(7, 7), wave, 2);
				disc.rotation.x = -Math.PI / 2;
				disc.position.y = -1.36;
				if (variant === 1) {
					wave.blending = three.AdditiveBlending;
					corePart(disc, "xz");
				}
			}
			if (kind === 4) {
				const positions = [], uvs = [], indices = [];
				const windReference = toon && (variant === 2 || variant === 3);
				const bladeCount = toon ? variant === 0 ? 16 : variant === 3 ? 18 : 22 : variant === 0 ? 30 : variant === 3 ? 28 : 44;
				const volumes = toon && variant === 1;
				for (let blade = 0; blade < (volumes ? bladeCount * 2 : bladeCount); blade++) {
					const steps = windReference && variant === 3 ? 18 : volumes && blade >= bladeCount ? 20 : volumes ? 1 : toon ? 20 : 36, crossSteps = windReference && variant === 3 ? 5 : volumes && blade >= bladeCount ? 6 : volumes ? 1 : toon ? 6 : 2;
					const start = positions.length / 3;
					for (let j = 0; j <= steps; j++) for (let k = 0; k <= crossSteps; k++) {
						positions.push(j / steps, k / crossSteps * 2 - 1, blade);
						uvs.push(j / steps, k / crossSteps);
					}
					for (let j = 0; j < steps; j++) for (let k = 0; k < crossSteps; k++) {
						const stride = crossSteps + 1, i = start + j * stride + k;
						indices.push(i, i + 1, i + stride, i + 1, i + stride + 1, i + stride);
					}
				}
				const ribbons = new three.BufferGeometry();
				ribbons.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
				ribbons.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				ribbons.setIndex(indices);
				const ribbonVertex = `uniform float uTime,uRetire,uOpening,uStoppedAt;varying float vVolume;varying vec2 vUv;varying float vLight;varying float vSeed;varying float vFade;varying float vHeight;${noise}${flow}
      void main(){vUv=uv;vVolume=0.0;float s=position.x,id=position.z;
        #if TOON == 1 && (VARIANT == 1 || VARIANT == 2)
          vVolume=id<22.0?1.0:0.0;id=mod(id,22.0);
        #endif
        vSeed=id;float t=uStoppedAt<0.0?uTime:uStoppedAt+1.4*(uRetire-.35*uRetire*uRetire);
        float r1=hash(vec2(id,1.0)),r2=hash(vec2(id,3.0)),r3=hash(vec2(id,7.0));float phase=r1;
        #if TOON == 1 && (VARIANT == 1 || VARIANT == 2)
        if(vVolume>.5){ float born=fract(hash(vec2(id,23.7))+(uStoppedAt<0.0?uTime:uStoppedAt)*(.14+r2*.035));
          float h=born,spin=id*2.399963-uTime*(2.0+r2*.3)+h*3.0;
          float radius=.30+pow(h,1.3)*1.45+.22*(1.0-smoothstep(.05,.55,h));
          vec3 p=vec3(cos(spin)*radius,h*3.5,sin(spin)*radius);
          float release=smoothstep(r2*.16,.95,uRetire);
          #if VARIANT == 1
            p.y-=release*release*(1.7+h*2.4);p.xz*=1.0+release*.22;
          #else
            p.y+=release*(.8+h*.6);p.xz+=vec2(-sin(spin),cos(spin))*release*.6;
          #endif
          // 沙團先沿外側切線捲入，略早於主柱就位，避免懸浮外圈與中柱脫節。
          float gather=(1.0-smoothstep(.02,.78,uOpening))*(1.0-smoothstep(0.0,.6,uRetire));
          p.xz+=vec2(-sin(spin),cos(spin))*gather*(1.2+h*1.5);p.xz*=1.0+gather*.38;p.y+=gather*h*.35;
          p*=uSize;p.y-=1.4;
          float width=(.65+h*.75)*( .88+r3*.24)*(1.0+gather*.15);
          vec4 mv=modelViewMatrix*vec4(p,1.0);vec2 tangent=normalize((modelViewMatrix*vec4(-sin(spin),.48,cos(spin),0.0)).xy+vec2(.0001));
          mv.xy+=mat2(tangent.x,tangent.y,-tangent.y,tangent.x)*(uv-.5)*width*uSize*vec2(1.55,VARIANT==2?.40:.56)*length(modelMatrix[1].xyz);
          vLight=spin;vHeight=h;vFade=smoothstep(0.0,.12,uOpening)*smoothstep(.0,.09,h)*(1.0-smoothstep(.88,1.0,h))*(1.0-smoothstep(.72,1.0,uRetire));
          #if VARIANT == 1
            vFade*=smoothstep(-1.5,-1.12,p.y);
          #endif
          gl_Position=projectionMatrix*mv;return; }
        #endif
        #if VARIANT == 1 || VARIANT == 2
          float exitAge=smoothstep(.02+r2*.34,.92,uRetire);s=mix(s,.24+r3*.45,exitAge*(VARIANT==1?.24:.12));
        #endif
        float life=fract(r1+t*(0.065+r2*0.055));
        float h=0.025+life*0.77+s*(0.12+r3*0.23);
        #if TOON == 1
          // Adjacent sheets share a large eddy; unequal lengths keep their ends from lining up.
          float family=id,lane=0.0;
          phase=fract(id*.6180339);
          #if VARIANT != 0
            phase=hash(vec2(id,23.7));
          #endif
          life=fract(phase+(uStoppedAt<0.0?t:uStoppedAt)*(.072+hash(vec2(family,8.0))*.025));if(uStoppedAt>=0.0)life=min(1.0,life+uRetire*.27);
          h=.025+life*.68+s*(.18+r3*.13);
          #if VARIANT != 0
            life=fract(phase+(uStoppedAt<0.0?t:uStoppedAt)*(.10+r2*.025));
            h=.02+life*.52+s*(.27+r3*.21);
            if(mod(id,5.0)<.5)h=.025+s*.40;
          #endif
        #endif
        float lean=sin(h*3.0+t*0.45)*h*0.22;
        #if TOON == 1 && VARIANT == 3
          s=mix(s,.2+r2*.5,smoothstep(.02+r3*.12,.85,uRetire)*.80);
        #endif
        float pitch=1.2+r2*3.1;
        float a=r3*PI*2.0+s*pitch-t*(2.0+r2*0.65)+sin(s*5.0+t*0.7+id)*0.18;
        #if TOON == 1
          // Keep azimuth separate from lifetime phase: adding both golden angles collapses every start onto the same side.
          a=family*2.39996323+s*(3.5+r2*1.2)-t*(2.05+phase*.2)+lane*.16;
          a+=sin(h*5.0-t*.65)*.28+sin(s*PI)*sin(s*4.0-t*.8+phase*6.28)*.22;
          #if VARIANT == 1 || VARIANT == 2
            a-=exitAge*(.2+r3*1.3);
          #endif
        #endif
        float taper=pow(max(0.0,sin(s*PI)),0.55+r2*0.8);
        float width=(0.045+h*(0.10+r1*0.17))*taper;
        if(mod(id,6.0)<0.5)width*=1.8;
        #if TOON == 1
          width*=1.8+(.5+.5*sin(id*2.3))*.25;
          #if VARIANT != 0
            width+=.08*taper*(1.0-h*.6);
          #endif
        #endif
        #if VARIANT == 0
          width*=0.75;
        #elif VARIANT == 1
          width*=1.2;
        #elif VARIANT == 3
          width*=0.65;a+=sin(s*9.0+id)*0.12;
        #endif
        float tear=(sin(s*47.0+t*3.0+id)*0.022+sin(s*97.0-t*4.0)*0.008)*taper;
        float curl=sin(s*PI)*sin(s*6.0+t*0.8+id)*0.15;
        float y=h*3.55+curl+position.y*(width+tear*abs(position.y));
        float radius=(0.08+pow(h,1.35)*1.2+pow(h,4.0)*0.65)*(0.72+r3*0.40);
        radius+=sin(s*9.0-t*0.9+id)*0.07*h+position.y*width*0.4;
        #if TOON == 1
          radius+=.22*(1.0-smoothstep(.08,.55,h));
          #if VARIANT != 0
            radius-=pow(h,4.0)*.25;
            radius+=sin(h*5.0-t*.9+id*.6)*.10*sin(s*PI);
          #endif
          // Roll each cross-section into an open crescent, instead of a flat strip.
          float roll=sin(h*4.5-t*.9+phase*2.0)*.65+sin(s*PI)*.5;
          #if VARIANT == 1 || VARIANT == 2
            roll+=exitAge*(1.8+r3)*sin(s*PI);
          #endif
          float across=position.y*1.9+roll;
          float center=cos(roll),edge=cos(across);
          radius+=(edge-center)*width*.95+sin(h*7.0-t*.8)*.08*sin(s*PI);
          #if VARIANT == 1 || VARIANT == 2
            float roundExit=smoothstep(.04,.55,uRetire);
            radius=mix(radius,radius-(edge-center)*width*.95+cos(position.y*PI+roll)*width*.7,roundExit);
          #endif
          y=h*3.55+curl+(sin(across)-sin(roll))*width*1.3;
          #if VARIANT == 1 || VARIANT == 2
            y=mix(y,h*3.55+curl+sin(position.y*PI+roll)*width*.7,roundExit);
          #endif
          y+=sin(h*4.0-t*.9+phase*2.0)*.10*sin(s*PI);
          #if VARIANT == 3
            radius+=(cos(position.y*PI)-1.0)*width*.42;
            y=h*3.55+curl+sin(position.y*PI)*width*.42;
          #endif
          a+=lane*.035*(1.0-smoothstep(.4,1.0,h));
        #endif
        vec3 p=vec3(cos(a)*radius+lean,y,sin(a)*radius);
        p.z+=sin(h*4.0+t*0.31)*h*0.10;
        vec3 eddy=curlFlow(p*1.1,t);
        p+=eddy*(0.07+h*0.12);
        vLight=clamp(0.5+0.5*sin(a-0.8)+eddy.y*0.12,0.0,1.0);
        #if TOON == 1
          vec3 surfaceNormal=vec3(cos(a)*cos(across),-sin(across),sin(a)*cos(across));
          vLight=clamp(.45+dot(surfaceNormal,vec3(-.38,.58,.72))*.52+eddy.y*.08,0.0,1.0);
        #endif
        float peel=smoothstep(phase*.09,.85,uRetire);vec2 tangent=vec2(-sin(a),cos(a));
        #if VARIANT == 1 || VARIANT == 2
          p.xz+=tangent*exitAge*(.12+r2*.32);
        #else
          p.xz+=tangent*peel*(.8+h*1.15);p.xz*=1.0+peel*.38;p.y+=peel*h*.35;
        #endif
        #if VARIANT == 1
          float collapse=exitAge;
          float sag=smoothstep(.0,.7,collapse)*(.35+.65*pow(s,1.5));
          p.y-=collapse*collapse*(2.4+r3*2.4)+sag*width;
          p.xz*=1.0+collapse*.12;p.y-=position.y*width*collapse*.5;
        #elif VARIANT == 2
          p.y+=exitAge*(.85+phase*.9);p.xz*=1.0+exitAge*.12;
        #endif
        vHeight=h;float gather=(1.0-smoothstep(.04,1.0,uOpening))*(1.0-smoothstep(0.0,.6,uRetire));
        // 重用收尾的切向鬆散形態，從外圍捲回；旋轉時間繼續向前，不倒播。
        p.xz+=tangent*gather*(.8+h*1.15);p.xz*=1.0+gather*.38;p.y+=gather*h*.35;
        p*=uSize;p.y-=1.4;
        vFade=smoothstep(0.0,.12,uOpening)*smoothstep(0.0,0.10,life)*(1.0-smoothstep(0.85,1.0,life));vFade*=1.0-smoothstep(.48+phase*.18,.88+phase*.1,uRetire);
        #if VARIANT == 1
          vFade*=smoothstep(-1.4,-1.1,p.y);
        #endif
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`;
				const ribbonFragment = `uniform vec3 uColor;uniform float uTime,uRetire,uOpening;uniform float uGlow;varying float vVolume;varying vec2 vUv;varying float vLight;varying float vSeed;varying float vFade;varying float vHeight;${noise}${flow}${smokeLight}${flame}
      void main(){
        #if TOON == 1 && (VARIANT == 1 || VARIANT == 2)
        if(vVolume>.5){ vec2 q=vUv*2.0-1.0;float spin=-uTime*.8+vSeed*.7;q=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*q;
          vec3 n=noiseGradient(q*2.4+vec2(vSeed*9.0,-uTime*.45));float d=length(q)+(n.x-.5)*.35;
          vec3 key=vec3(-.45,.8,.55);vec2 optics=smokeOptics(q,n.yz*2.4,n.x,key);
          float a=(1.0-smoothstep(.73,.98,d))*smoothstep(.02,.18,n.x+(1.0-d)*.3)*vFade;
          vec3 c=styleColor(uColor*.8,.20+optics.x*.44+n.x*.10);
          #if VARIANT == 2
            float burn=smoothstep(.08,.95,uRetire),heat=.16+optics.x*.15+n.x*.20+pow(max(0.0,1.0-abs(q.y)),1.4)*.43;
            a*=smoothstep(.10+burn*.50,.23+burn*.48,n.x+(1.0-d)*.35);
            c=styleHeat(uColor,heat);c=mix(c,uColor*vec3(.26,.075,.03),burn*.65);
          #endif
          a*=VARIANT==2?.46:.42;if(a<.004)discard;gl_FragColor=vec4(c,a);${output}return; }
        #endif
        float s=vUv.x,w=vUv.y;
        vec2 skew=vec2(s+w*0.28,w+s*0.16);
        float warp=noise2(skew*vec2(8.0,3.0)+vec2(-uTime*0.55,vSeed*2.3));
        #if TOON == 1
          float family=vSeed;
          float n=noise2(vec2(s*7.0-uTime*.95,w*2.1+family*3.7+warp*.6));
        #else
          float n=fbm(vec2(s*25.0-uTime*(1.2+fract(vSeed*0.13)),w*5.0+vSeed*3.7+warp*1.5));
        #endif
        float fiber=noise2(vec2(s*10.0-uTime*2.0,w*31.0+vSeed));
        float rim=abs(w*2.0-1.0);
        float silhouette=1.0-smoothstep(0.56+n*0.3,0.72+n*0.28,rim);
        float split=smoothstep(0.20,0.46,n+sin(w*29.0+s*7.0)*0.09);
        #if TOON == 1
          split=smoothstep(.18,.36,n);
          #if VARIANT == 1
            split=smoothstep(.28,.47,n);
          #endif
        #endif
        float tip=smoothstep(0.0,0.04,s)*(1.0-smoothstep(0.80,1.0,s));
        float departure=smoothstep(uRetire*.85-.15,uRetire*.85+.08,n*.55+(1.0-s)*.45);float alpha=silhouette*split*tip*vFade*departure;
        #if VARIANT == 2
          float delay=fract(vSeed*.381966)*.24+vHeight*.16;
          float exitBurn=smoothstep(.04+delay,.80+delay*.25,uRetire);
          float flameFront=n*.60+sin(s*PI)*.4-exitBurn*.82;alpha*=smoothstep(-.03,.10,flameFront);
          alpha*=1.0-smoothstep(.60,.95,uRetire+fract(vSeed*.23)*.15);
        #elif VARIANT == 1
          float grain=noise2(vec2(s*21.0,w*34.0-uTime*2.0+vSeed));
          alpha*=mix(1.0,smoothstep(.18,.40,grain),smoothstep(.10,.55,uRetire));
          alpha*=smoothstep(uRetire*.55-.08,uRetire*.55+.12,n);
        #endif
        float crest=exp(-pow((w-0.68-(n-0.5)*0.32)*18.0,2.0));
        float streak=pow(max(0.0,sin(w*48.0+n*6.0+s*3.0)),16.0);
        vec3 c;float lum=0.25+vLight*0.75;
        #if VARIANT == 0
          c=uColor*(0.12+lum*0.6+crest*0.8);alpha*=0.6;
        #elif VARIANT == 1
          c=uColor*(0.09+lum*0.4+fiber*0.13);alpha*=0.85;
        #elif VARIANT == 2
          #if TOON == 1
            float fireNoise=noise2(vec2(w*4.0+vSeed,s*11.0-uTime*2.4));
            vec3 burn=vec3(smoothstep(.20,.40,fireNoise),fireNoise,styleStep(.68,fireNoise)*.5);
          #else
            vec3 burn=flameErosion(vec2(w,s*2.0),uTime*1.3,vSeed*0.37);
          #endif
          alpha*=burn.x;
          c=flameColor(uColor,burn.y*0.90+lum*0.08)*(0.40+lum*0.6);
          if(!gl_FrontFacing)c*=0.38;
          c+=uColor*burn.z*0.55;
          crest=max(crest*0.45,burn.z*0.7);
        #else
          float gaps=step(0.12,fract(s*7.0+vSeed*0.3));
          #if TOON == 0
            alpha*=gaps;
          #endif
          c=uColor*(0.1+lum*0.7+crest*1.2);
        #endif
        #if TOON == 1
          c=styleColor(uColor,.15+vLight*.6+n*.18+crest*.16);
          #if VARIANT == 1
            c=styleColor(uColor*.82,.20+vLight*.37+n*.12+crest*.08);
          #elif VARIANT == 2
            float warmth=.19+vLight*.32+n*.33+crest*.11;
            c=styleHeat(uColor,warmth);if(!gl_FrontFacing)c*=.70;
          #elif VARIANT == 3
            float packet=pow(max(0.0,sin(s*12.0-uTime*4.5+vSeed*1.3)),6.0);
            c=styleColor(uColor,.20+vLight*.36+packet*.33+crest*.12);
          #endif
        #endif
        if(uGlow>0.5){
          alpha*=crest*(0.25+lum*0.75)+streak*0.10;
          if(!gl_FrontFacing)alpha*=0.3;
          #if VARIANT == 1
            alpha*=0.12;
          #elif VARIANT == 0
            alpha*=0.35;
          #endif
          c=uColor*1.7+vec3(0.3,0.19,0.07)*crest;alpha*=uDetail*0.8;
        }
        #if TOON == 1
          if(uGlow>.5){c=styleColor(uColor,.82);alpha*=.28;}
          // In-material contour ink: screen-space width, no outline mesh or full-screen pass.
          float contour=.65+n*.28-rim;
          contour=min(contour,min(s*5.0,(1.0-s)*2.0));
          float pixel=max(fwidth(contour),.002);
          float ink=1.0-smoothstep(pixel*.5,pixel*1.9,contour);
          float edgeCoverage=smoothstep(-pixel,pixel,contour);
          alpha*=edgeCoverage;
          vec3 inkColor=mix(vec3(.012,.016,.022),uColor*.055,.65);
          c=mix(c,inkColor,ink*(VARIANT==0?.55:.25)*(1.0-uRetire*.7));
          #if VARIANT == 2
            c=mix(c,uColor*vec3(.22,.045,.012),smoothstep(.35,.9,uRetire)*.82);
          #endif
        #endif
        #if TOON == 1 && (VARIANT == 1 || VARIANT == 2)
          alpha*=VARIANT==2?.90:.62;
        #endif
        #if TOON == 1 && VARIANT == 3
          // 亮紋沿捲曲表面的縱向傳遞，避免插值光量跨三角形形成大片亮折面。
          float track=.49+.15*sin(s*5.0-uTime*.6+vSeed*1.3);
          float stripe=1.0-smoothstep(.035,.15,abs(w-track));
          float chargePhase=fract(s*2.4-uTime*.8+vSeed*.23);
          float pulse=smoothstep(.05,.24,chargePhase)*(1.0-smoothstep(.68,.94,chargePhase));
          float light=.29+vLight*.13+stripe*(.24+pulse*.33);
          c=styleColor(uColor,light);
          float cut=smoothstep(.08,.8,uRetire);float islands=smoothstep(.15+cut*.40,.27+cut*.42,noise2(vec2(s*9.0-uTime*.6,vSeed*2.7)));
          alpha=silhouette*split*tip*vFade*departure*(.84+stripe*.10)*islands;
        #endif
        gl_FragColor=vec4(c,alpha);${output}}`;
				const column = mesh(ribbons, shader(ribbonFragment, windReference ? ribbonVertex.replaceAll("VARIANT", "FLOW_VARIANT").replace("width*=0.75;", variant === 2 ? "width*=1.10;" : "width*=1.23;").replace("vHeight=h;float gather=", "p.xz*=1.20;p.y*=1.08;vHeight=h;float gather=") : ribbonVertex, {
					uGlow: { value: 0 },
					uRetire: lifeUniforms.uLifeEnd,
					uOpening: lifeUniforms.uLifeStart,
					uStoppedAt: lifeUniforms.uStopTime
				}, false, windReference ? { FLOW_VARIANT: 0 } : {}), 2);
				column.name = "vortex-column";
				column.material.userData.ownLifecycle = true;
				if (!toon) mesh(ribbons.clone(), shader(ribbonFragment, ribbonVertex, {
					uGlow: { value: 1 },
					uRetire: lifeUniforms.uLifeEnd,
					uOpening: lifeUniforms.uLifeStart,
					uStoppedAt: lifeUniforms.uStopTime
				}), 3);
				const dust = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;varying float vSeed;varying float vFade;varying float vInner;varying vec3 vKeyLight;${noise}${flow}${smokeLight}
      void main(){vec2 q=vUv*2.0-1.0;vec2 original=q;float spin=vSeed*6.28-uTime*(0.4+vSeed*0.3);
        q=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*q;
        vec3 broad=noiseGradient(q*2.8+vec2(vSeed*27.0,-uTime*0.25));
        #if TOON == 1
          vec3 fine=broad;
        #else
          vec3 fine=noiseGradient(q*6.1+vec2(vSeed*11.0,-uTime*0.5));
        #endif
        float n=broad.x*0.72+fine.x*0.28;
        vec2 gradient=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*(broad.yz*2.8*0.72+fine.yz*6.1*0.28);
        float d=length(q)+(n-0.5)*0.45;
        vec2 optics=smokeOptics(original,gradient,n,vKeyLight);
        float a=(1.0-smoothstep(0.30,1.0,d))*smoothstep(0.15,0.65,n)*optics.y*vFade*1.35;
        vec3 c=uColor*(0.05+optics.x*0.6);
        #if VARIANT == 2
          float illumination=vInner*(0.3+max(0.0,-original.y)*0.7);
          c=vec3(0.028,0.025,0.023)*(0.4+optics.x)+uColor*illumination*(0.2+optics.y*0.45);
        #elif VARIANT == 3
          c+=uColor*vInner*0.13;a*=0.45;
        #endif
        #if TOON == 1
          c=styleColor(uColor*.48,.16+optics.x*.60+n*.2);
          #if VARIANT == 2
            c=mix(styleColor(vec3(.12,.09,.065),optics.x),styleHeat(uColor,.35+vInner*.4)*.48,vInner*.7);
          #elif VARIANT == 3
            c=styleColor(uColor*.55,.18+optics.x*.6+vInner*.2);
          #endif
          a=(1.0-smoothstep(.62,.94,d))*smoothstep(.20,.40,n)*vFade*.80;
          #if VARIANT != 0
            a=(1.0-smoothstep(.70,.98,d))*smoothstep(.05,.22,n+(1.0-d)*.25)*vFade*.73;
          #endif
          #if VARIANT == 3
            a*=.45;
          #endif
        #endif
        gl_FragColor=vec4(c,a*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime,uStopTime;varying vec2 vUv;varying float vSeed;varying float vFade;varying float vInner;varying vec3 vKeyLight;${noise}${flow}
      void main(){vUv=uv;vSeed=seed.w;vKeyLight=normalize(mat3(viewMatrix)*vec3(-0.45,0.8,0.55));
        float rate=.15+seed.w*.08;float life=uStopTime<0.0?fract(seed.y+uTime*rate):min(1.0,fract(seed.y+uStopTime*rate)+(uTime-uStopTime)*.55),a=seed.x*6.28318-uTime*1.2-life*3.0;
        float roll=life*6.28318+seed.z*3.14159;
        float r=(2.2-life*1.7)*(0.7+seed.z*0.5)+cos(roll)*(0.16+seed.w*0.18);
        #if TOON == 1
          r*=1.25;
        #endif
        float lift=(0.22+sin(roll)*0.20)*sin(life*3.14159)+life*life*(0.7+seed.z*0.9);
        vec3 p=vec3(cos(a)*r,lift,sin(a)*r);p+=curlFlow(p*1.1,uTime)*0.17*sin(life*3.14159);p.y-=1.36;
        vInner=exp(-r*r*0.7)*(1.0-life*0.4);
        vec4 mv=modelViewMatrix*vec4(p,1.0);float size=(0.60+sin(life*3.14159)*0.65)*(0.8+seed.w*0.4);
        mv.xy+=position.xy*size*vec2(1.25,1.05)*length(modelMatrix[1].xyz);vFade=sin(life*3.14159)*0.85;
        #if VARIANT == 0
          vFade*=0.55;
        #endif
        gl_Position=projectionMatrix*mv;}`, {}, false, { CLOUD: 1 });
				instanced(new three.PlaneGeometry(1, 1), 96, .16, dust, 1);
				const debris = shader(`uniform vec3 uColor;varying vec2 vUv;varying float vFade;${noise}
      void main(){vec2 q=vUv*2.0-1.0;float a=1.0-smoothstep(0.65,0.95,abs(q.y)+q.x*q.x);vec3 c=uColor*(0.20+vUv.y*0.30);
        #if VARIANT == 0
          c=mix(vec3(0.08,0.12,0.04),uColor*0.45,vUv.y);a*=step(abs(q.y),0.7*(1.0-q.x*q.x));
        #elif VARIANT == 1
          a=step(abs(q.x)+abs(q.y)*0.7,0.9);c=uColor*(0.12+step(q.y,0.0)*0.18);
        #elif VARIANT == 2
          c=mix(uColor*0.04,uColor*2.5+vec3(0.35),pow(vUv.y,6.0));
        #else
          a=band(abs(q.x)+abs(q.y)-0.65,0.09);c=uColor*1.8;
        #endif
        #if TOON == 1
          c=styleColor(uColor*.65,.2+vUv.y*.65);
          #if VARIANT == 0
            c=styleColor(mix(vec3(.2,.3,.08),uColor,.4),.22+vUv.y*.6);
          #elif VARIANT == 2
            c=styleHeat(uColor,.16+vUv.y*.75);
          #elif VARIANT == 3
            c=styleColor(uColor,.8);
          #endif
        #endif
        gl_FragColor=vec4(c,a*vFade*uDetail);${output}}`, `attribute vec4 seed;uniform float uTime,uStopTime;varying vec2 vUv;varying float vFade;
      void main(){vUv=uv;float life=uStopTime<0.0?fract(seed.y+uTime*.16):min(1.0,fract(seed.y+uStopTime*.16)+(uTime-uStopTime)*.6),a=seed.x*6.28318-uTime*2.4,r=0.25+life*1.9;

        #if TOON == 1
          r+=.22*(1.0-smoothstep(.08,.55,life));
        #endif
        vec3 p=vec3(cos(a)*r,-1.25+life*3.1,sin(a)*r);vec4 mv=modelViewMatrix*vec4(p,1.0);
        float spin=a+uTime;mat2 rot=mat2(cos(spin),-sin(spin),sin(spin),cos(spin));vec2 card=position.xy;
        #if VARIANT == 0
          card*=vec2(1.0,0.45);
        #elif VARIANT == 1
          card*=0.5;
        #elif VARIANT == 2
          card*=vec2(0.4,1.4);
        #endif
        mv.xy+=rot*card*(VARIANT==3?(.14+seed.w*.15):(.08+seed.w*.13))*length(modelMatrix[1].xyz);vFade=sin(life*3.14159);gl_Position=projectionMatrix*mv;}`, {}, false);
				instanced(new three.PlaneGeometry(1, 1), 40, .055, debris, 4);
				const ground = shader(`uniform vec3 uColor;uniform float uTime;varying vec2 vUv;${noise}
      void main(){vec2 p=vUv*2.0-1.0;float r=length(p),a=atan(p.y,p.x);float turn=a-uTime*1.7+r*4.0;vec2 polar=vec2(cos(turn),sin(turn));
        float broad=noise2(polar*(2.0+r*3.0)+vec2(r*4.0,uTime*0.2));
        float detail=noise2(vec2(cos(a-uTime*2.4+r*7.0),sin(a-uTime*2.4+r*7.0))*(5.0+r*7.0));
        float mask=exp(-pow((r-0.42)*4.0,2.0))*smoothstep(0.18,0.50,broad*detail);vec3 c=uColor*.06;
        #if TOON == 1
          c=styleColor(uColor*.12,.18+broad*.65);
        #endif
        gl_FragColor=vec4(c,mask*.30);${output}}`, surfaceVertex, {}, false);
				const groundMesh = mesh(new three.PlaneGeometry(toon ? 7.25 : 5.8, toon ? 7.25 : 5.8), ground, 0);
				groundMesh.rotation.x = -Math.PI / 2;
				groundMesh.position.y = -1.38;
			}
		}
		let impactMesh = null, impactGlow = null, impactWisps = null;
		const fireFlightParts = kind === 0 && variant === 0 ? group.children.slice() : [];
		function buildImpact() {
			if (kind !== 0) return;
			if (variant === 0) {
				const positions = [], uvs = [], parts = [], indices = [];
				function patch(part, rows, sides) {
					const base = parts.length;
					for (let j = 0; j <= rows; j++) for (let k = 0; k <= sides; k++) {
						positions.push(0, 0, 0);
						uvs.push(j / rows, k / sides);
						parts.push(part);
					}
					for (let j = 0; j < rows; j++) for (let k = 0; k < sides; k++) {
						const n = base + j * (sides + 1) + k;
						indices.push(n, n + 1, n + sides + 1, n + 1, n + sides + 2, n + sides + 1);
					}
				}
				patch(0, 6, 12);
				for (let id = 1; id <= 9; id++) patch(id, 4, 4);
				for (let id = 10; id <= 15; id++) patch(id, 32, 4);
				const geo = new three.BufferGeometry();
				geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
				geo.setAttribute("uv", new three.Float32BufferAttribute(uvs, 2));
				geo.setAttribute("aPart", new three.Float32BufferAttribute(parts, 1));
				geo.setIndex(indices);
				const spatial = {
					uImpactUp: { value: new three.Vector3(0, 1, 0) },
					uImpactSurface: { value: 0 },
					uImpactPlaneNormal: { value: new three.Vector3(1, 0, 0) }
				};
				impactMesh = mesh(geo, shader(`uniform vec3 uColor;uniform float uImpactProgress,uImpactSurface;varying vec2 vUv;varying float vPart,vSurface;
        void main(){float t=uImpactProgress*2.0;if(uImpactSurface>.5&&vSurface<-.012)discard;
          float heat,alpha;
          if(vPart<.5){heat=.96;alpha=1.0-smoothstep(.075,.15,t);}
          else if(vPart<9.5){heat=(1.0-vUv.x)*.8+.14+sin(vUv.y*6.283185)*.06;alpha=(1.0-smoothstep(.085,.20,t))*smoothstep(0.0,.015,t);}
          else{heat=.35+.55*sin(vUv.x*3.141593);alpha=smoothstep(.045,.09,t)*(1.0-smoothstep(.42,.72,t));}
          vec3 c=mix(uColor*.55,mix(uColor,vec3(1.0,.68,.16),.8),smoothstep(.05,.55,heat));
          c=mix(c,vec3(1.0,.96,.76),smoothstep(.50,.95,heat));
          if(vPart>9.5){float rim=pow(abs(sin(vUv.y*6.283185)),6.0);c=mix(uColor*vec3(1.0,.48,.12),vec3(1.0,.68,.18),rim*.65);if(vPart>12.5){alpha*=.16;c=uColor;}}
          if(alpha<.005)discard;gl_FragColor=vec4(c,alpha);${output}}
      `, `attribute float aPart;uniform float uImpactProgress,uLifeOrigin;uniform vec3 uImpactPlaneNormal;
        varying vec2 vUv;varying float vPart,vSurface;
        void main(){float t=uImpactProgress*2.0,h=uv.x,a=uv.y*6.283185;vec3 p;
          float grow=1.0-exp(-t*34.0),recoil=.05+max(t-.015,0.0)*1.2;
          if(aPart<.5){float theta=h*3.141593;float radius=(.10+.25*grow)*(1.0-smoothstep(.07,.17,t));
            p=vec3(recoil,0,0)+vec3(cos(theta)*.7,sin(theta)*cos(a),sin(theta)*sin(a))*radius;
          }else if(aPart<9.5){
            float seed=fract(sin(aPart*17.13+2.8)*4375.3),angle=aPart*2.399963+seed*.4;
            vec3 ray=normalize(vec3(.18+seed*.45,cos(angle),sin(angle))),side=normalize(cross(ray,vec3(1,0,0))),up=cross(ray,side);
            float reach=(.85+seed*.8)*grow,retire=1.0-smoothstep(.085,.20,t);
            float width=sin(pow(h,.7)*3.141593)*(.10+seed*.035)*retire;
            p=vec3(recoil,0,0)+ray*(h*reach)+side*sin(h*3.141593)*.035*sin(aPart+t*14.0);
            p+=(side*cos(a)+up*sin(a))*width;
          }else{
            float id=mod(aPart-10.0,3.0),open=1.0-exp(-max(t-.045,0.0)*24.0);
            float span=(id<.5?1.8:id<1.5?1.25:1.05)*(1.0-smoothstep(.25,.70,t));
            float angle=(id<.5?-.85:id<1.5?2.65:2.72)+t*.26+h*span;
            float radius=(.32+.75*open+max(t-.1,0.0)*.13)*(id<.5?1.0:id<1.5?.94:1.05);
            float thickness=(.022+.028*sin(h*3.141593))*(1.0-smoothstep(.45,.72,t))*(aPart>12.5?2.2:1.0);
            p=vec3(recoil+.035*sin(angle*2.0+id),cos(angle)*radius,sin(angle)*radius);
            p+=vec3(sin(a),cos(a)*cos(angle),cos(a)*sin(angle))*thickness;
          }
          vUv=uv;vPart=aPart;vSurface=dot(p,uImpactPlaneNormal);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(p*uSize*(.35+.65*uLifeOrigin),1.0);
        }`, spatial, false), 5);
				impactMesh.name = "lifecycle-impact";
				impactMesh.visible = false;
				impactMesh.material.forceSinglePass = true;
				const p = [], uv = [], ids = [], ix = [];
				for (let id = 0; id < 17; id++) {
					const base = ids.length;
					for (const [x, y] of [
						[0, 0],
						[1, 0],
						[0, 1],
						[1, 1]
					]) {
						p.push(x - .5, y - .5, 0);
						uv.push(x, y);
						ids.push(id);
					}
					ix.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
				}
				const aux = new three.BufferGeometry();
				aux.setAttribute("position", new three.Float32BufferAttribute(p, 3));
				aux.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
				aux.setAttribute("aPart", new three.Float32BufferAttribute(ids, 1));
				aux.setIndex(ix);
				impactWisps = mesh(aux, shader(`uniform vec3 uColor;uniform float uImpactProgress,uDensity,uImpactSurface;varying vec2 vUv;varying float vPart,vSurface;
        ${noise}
        float segmentDistance(vec2 p,vec2 a,vec2 b){vec2 v=b-a;return length(p-a-v*clamp(dot(p-a,v)/max(dot(v,v),.00001),0.0,1.0));}
        void main(){float t=uImpactProgress*2.0,seed=fract(sin(vPart*17.13+2.8)*4375.3);vec2 q=vUv*2.0-1.0;float alpha;vec3 c;
          if(vPart>15.5){
            if(uImpactSurface<.5)discard;
            float r=length(q),mainLine=10.0,twig=10.0;
            for(int i=0;i<7;i++){
              float id=float(i),rnd=fract(sin(id*17.13+4.1)*4375.3),angle=id*.897598+(rnd-.5)*.38;
              vec2 d=vec2(cos(angle),sin(angle)),side=vec2(-d.y,d.x);
              vec2 a=d*.045,b=d*(.22+rnd*.08)+side*(rnd-.5)*.12,c=d*(.43+rnd*.09)-side*(rnd-.5)*.14,end=d*(.61+rnd*.21)+side*(rnd-.5)*.20;
              mainLine=min(mainLine,min(segmentDistance(q,a,b),min(segmentDistance(q,b,c),segmentDistance(q,c,end))));
              vec2 fork=c+side*(.16+rnd*.09)+d*.09;
              twig=min(twig,min(segmentDistance(q,b,b-side*.18+d*.15),segmentDistance(q,c,fork)));
              twig=min(twig,segmentDistance(q,fork,fork+d*.12-side*.07));
            }
            float width=mix(.019,.006,smoothstep(.05,.8,r));
            float line=1.0-smoothstep(width*.45,width,mainLine);
            line=max(line,(1.0-smoothstep(.003,.008,twig))*.7);
            float glow=exp(-min(mainLine,twig)*45.0)*.28;
            float mask=(1.0-smoothstep(.70,.88,r))*smoothstep(.015,.06,r);
            float cooling=smoothstep(1.1,2.0,t),retire=1.0-smoothstep(1.35+r*.22,2.0,t);
            float reveal=smoothstep(r*.09,r*.09+.035,t);
            alpha=(line+glow)*mask*reveal*retire;
            float heat=line*(1.0-cooling)*(.65+.35*(1.0-r));
            c=mix(uColor*vec3(.40,.10,.03),vec3(1.0,.56,.10),heat);
            c=mix(c,vec3(1.0,.86,.40),pow(heat,4.0));
          }else if(vPart<4.0){float f=noise2(q*3.0+vec2(vPart*3.1,-t*.35));float r=length(q)+(f-.5)*.28;
            alpha=(1.0-smoothstep(.4,.95,r))*smoothstep(.14,.30,t)*(1.0-smoothstep(.5,1.2,t))*.12;
            c=mix(vec3(.09,.06,.04),vec3(.24,.17,.11),f);
          }else{float enabled=1.0-step(floor(3.0+clamp(uDensity,0.0,1.0)*9.0),vPart-4.0);
            alpha=(1.0-smoothstep(.15,1.0,abs(q.x)))*sin(vUv.y*3.141593)*smoothstep(.015,.045,t)*(1.0-smoothstep(.20+seed*.25,.40+seed*.40,t))*enabled;
            c=mix(uColor*.65,vec3(1.0,.90,.55),vUv.y);
          }
          if(vPart<15.5)alpha*=mix(1.0,smoothstep(-.02,.06,vSurface),uImpactSurface);
          if(alpha<.005)discard;gl_FragColor=vec4(c,alpha);${output}}`, `attribute float aPart;uniform float uImpactProgress,uLifeOrigin;uniform vec3 uImpactUp,uImpactPlaneNormal;varying vec2 vUv;varying float vPart,vSurface;
        void main(){float t=uImpactProgress*2.0,seed=fract(sin(aPart*17.13+2.8)*4375.3),angle=aPart*2.399963;vec3 ray=normalize(vec3(.35+seed*.5,cos(angle),sin(angle)));
          vPart=aPart;vUv=uv;float scale=uSize*(.35+.65*uLifeOrigin);
          if(aPart>15.5){vec3 n=normalize(uImpactPlaneNormal),helper=abs(n.y)<.9?vec3(0,1,0):vec3(0,0,1);
            vec3 right=normalize(cross(helper,n)),up=cross(n,right);vec3 pos=(right*position.x+up*position.y)*1.8+n*.012;
            vSurface=0.0;gl_Position=projectionMatrix*modelViewMatrix*vec4(pos*scale,1.0);
          }else{vec3 center;vec2 offset;
            if(aPart<4.0){center=vec3(.18,0,0)+ray*(.25+t*.25)+uImpactUp*max(t-.35,0.0)*.18;offset=position.xy*(.45+seed*.15+t*.20);}
            else{float age=max(0.0,t-.015);center=vec3(.08,0,0)+ray*(.12+age*(4.0+seed*2.5)/(1.0+age*2.0))-uImpactUp*age*age*.45;offset=position.xy*vec2(.018+seed*.014,.12+seed*.10);}
            vSurface=dot(center,uImpactPlaneNormal);vec4 mv=modelViewMatrix*vec4(center*scale,1.0);
            vec3 motion=(modelViewMatrix*vec4(ray,0.0)).xyz;vec2 along=length(motion.xy)>.001?normalize(motion.xy):vec2(0,1),across=vec2(along.y,-along.x);
            mv.xy+=(aPart<4.0?offset:across*offset.x+along*offset.y)*scale*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;
          }}`, spatial, false), 6);
				impactWisps.name = "lifecycle-impact-wisps";
				impactWisps.visible = false;
				impactWisps.material.forceSinglePass = true;
				impactGlow = mesh(new three.PlaneGeometry(3.2, 3.2), shader(`uniform vec3 uColor;uniform float uImpactProgress;varying vec2 vUv;
        void main(){vec2 q=vUv*2.0-1.0;float t=uImpactProgress*2.0,r=dot(q,q);
          float flash=exp(-r*32.0)*(1.0-smoothstep(.055,.11,t));
          float halo=exp(-r*5.8)*(1.0-smoothstep(.06,.20,t))*.28;
          vec3 c=mix(uColor,vec3(1.0,.94,.73),flash);gl_FragColor=vec4(c,flash*.95+halo);${output}}`, `uniform float uImpactProgress,uLifeOrigin;varying vec2 vUv;void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(0,0,0,1);
          mv.xy+=position.xy*uSize*(.35+.65*uLifeOrigin)*(.5+(1.0-exp(-uImpactProgress*68.0))*.5)*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`), 7);
				impactGlow.name = "lifecycle-contact-glow";
				impactGlow.visible = false;
				impactGlow.material.forceSinglePass = true;
				return;
			}
			if (variant === 1) {
				const p = [], uv = [], parts = [], index = [];
				for (let id = 0; id < 30; id++) {
					const steps = id < 12 ? 6 : id < 24 ? 3 : 1, start = p.length / 3;
					for (let j = 0; j <= steps; j++) for (let side = 0; side < 2; side++) {
						p.push(j / steps, side * 2 - 1, 0);
						uv.push(j / steps, side);
						parts.push(id);
					}
					for (let j = 0; j < steps; j++) {
						const n = start + j * 2;
						index.push(n, n + 1, n + 2, n + 1, n + 3, n + 2);
					}
				}
				const geo = new three.BufferGeometry();
				geo.setAttribute("position", new three.Float32BufferAttribute(p, 3));
				geo.setAttribute("uv", new three.Float32BufferAttribute(uv, 2));
				geo.setAttribute("aPart", new three.Float32BufferAttribute(parts, 1));
				geo.setIndex(index);
				const vertex = `attribute float aPart;uniform float uLifeEnd,uLifeOrigin;varying vec2 vUv;varying float vFade;${noise}
        vec3 bolt(float h,float id,float age){float a=id*2.399963,l=.8+hash(vec2(id,3.0))*.8;
          float cell=h*6.0,tick=floor(age*24.0+id*.31),j=mix(hash(vec2(floor(cell)+id*13.0,tick)),hash(vec2(floor(cell)+1.0+id*13.0,tick)),fract(cell))-.5;
          float r=h*l;vec2 radial=vec2(cos(a),sin(a)),side=vec2(-sin(a),cos(a));
          return vec3(.025+h*(.12+hash(vec2(id,5.0))*.35),radial*r+side*j*.48*sin(h*PI));}
        vec3 pointAt(float h,float part,float age){float id=mod(part,12.0),growth=smoothstep(0.0,.08,age);
          if(part<12.0)return bolt(h*growth,id,age);
          if(part<24.0){float root=.42+mod(id,3.0)*.09,a=id*2.399963+.65;return bolt(root*growth,id,age)+vec3(h*.12,cos(a)*h*.58,sin(a)*h*.58)*growth;}
          float a=(part-24.0)*2.399963+.4,r=.15+age*3.5+h*.3;return vec3(.08+age*.4,cos(a)*r,sin(a)*r);}
        void main(){vUv=uv;float age=uLifeEnd*.8,id=mod(aPart,12.0),scale=uSize*(.35+.65*uLifeOrigin),h=position.x;
          vec4 mv=modelViewMatrix*vec4(pointAt(h,aPart,age)*scale,1.0);
          vec4 a=modelViewMatrix*vec4(pointAt(max(0.0,h-.004),aPart,age)*scale,1.0),b=modelViewMatrix*vec4(pointAt(min(1.0,h+.004),aPart,age)*scale,1.0);
          vec2 delta=b.xy-a.xy,side=length(delta)<.00001?vec2(0,1):normalize(vec2(-delta.y,delta.x));
          float width=(id<3.0?.22:.105)*(1.0-h*.8);if(aPart>=12.0)width*=.48;if(aPart>=24.0)width=.045*sin(h*PI)+.008;
          mv.xy+=side*position.y*width*scale*length(modelMatrix[1].xyz);
          float end=.42+hash(vec2(id,7.0))*.34;
          vFade=smoothstep(0.0,.016,age)*(1.0-smoothstep(.35,end,age));
          if(aPart>=12.0)vFade*=.35+.65*step(.35,hash(vec2(id,floor(age*25.0+id))));
          if(aPart>=24.0)vFade*=1.0-smoothstep(.12,.36,age);
          gl_Position=projectionMatrix*mv;}`;
				impactMesh = mesh(geo, shader(`uniform vec3 uColor;varying vec2 vUv;varying float vFade;void main(){float d=abs(vUv.y*2.0-1.0),core=1.0-smoothstep(.12,.27,d),edge=exp(-d*d*13.0),halo=exp(-d*d*4.0);
        vec3 blue=pow(uColor,vec3(2.2))*vec3(.12,.65,2.2),c=mix(blue,vec3(.8,.96,1.0)*1.5,core);
        float alpha=max(core,edge*.65+halo*.3)*(1.0-smoothstep(.75,1.0,d))*vFade;
        gl_FragColor=vec4(c,alpha);${output}}`, vertex, {}, true), 5);
				impactMesh.name = "lifecycle-impact";
				impactMesh.visible = false;
				impactMesh.material.side = three.DoubleSide;
				impactMesh.material.depthWrite = false;
				impactGlow = mesh(new three.PlaneGeometry(2.4, 2.4), shader(`uniform vec3 uColor;uniform float uLifeEnd;varying vec2 vUv;void main(){vec2 q=vUv*2.0-1.0;float age=uLifeEnd*.8,r=length(q),a=atan(q.y,q.x);
        float core=exp(-r*r*100.0),sheath=exp(-r*r*24.0),halo=exp(-r*r*5.0),spikes=pow(abs(cos(a*3.0+sin(a*5.0)*.4)),28.0)*exp(-r*7.0);
        float fade=smoothstep(0.0,.012,age)*(1.0-smoothstep(.06,.22,age));
        vec3 blue=pow(uColor,vec3(2.2))*vec3(.1,.65,2.2);gl_FragColor=vec4(mix(blue,vec3(.8,.97,1.0)*1.7,clamp(core+sheath,0.0,1.0)),(core+sheath*.6+halo*.3+spikes*.4)*fade);${output}}`, `uniform float uLifeEnd,uLifeOrigin;varying vec2 vUv;void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(0,0,0,1);mv.xy+=position.xy*uSize*(.35+.65*uLifeOrigin)*(.65+smoothstep(0.0,.1,uLifeEnd)*.35)*length(modelMatrix[1].xyz);gl_Position=projectionMatrix*mv;}`), 4);
				impactGlow.name = "lifecycle-contact-glow";
				impactGlow.visible = false;
				return;
			}
			const positions = [], centers = [], ids = [], indices = [], impactUvs = [];
			function patch(rows, cols, id, center, point) {
				const base = positions.length / 3;
				for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
					const p = point(i / cols, j / rows);
					positions.push(...p);
					centers.push(...center);
					ids.push(id);
					impactUvs.push(i / cols, j / rows);
				}
				for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
					const a = base + j * (cols + 1) + i, b = a + cols + 1;
					indices.push(a, b, a + 1, b, b + 1, a + 1);
				}
			}
			function crystal(center, id, length, width) {
				const ray = new three.Vector3(.25 + Math.sin(id * 2.4) * .45, Math.cos(id * 2.39996), Math.sin(id * 2.39996)).normalize();
				const q = new three.Quaternion().setFromUnitVectors(axis, ray);
				function turn(p) {
					return new three.Vector3(...p).sub(new three.Vector3(...center)).applyQuaternion(q).add(new three.Vector3(...center)).toArray();
				}
				patch(1, 4, id, center, (u, v) => {
					const a = u * Math.PI * 2;
					return turn([
						center[0] + (v ? length : 0),
						center[1] + (v ? 0 : Math.cos(a) * width),
						center[2] + (v ? 0 : Math.sin(a) * width)
					]);
				});
				patch(1, 4, id, center, (u, v) => {
					const a = u * Math.PI * 2;
					return turn([
						center[0] - (v ? width : 0),
						center[1] + (v ? 0 : Math.cos(a) * width),
						center[2] + (v ? 0 : Math.sin(a) * width)
					]);
				});
			}
			if (variant === 1) for (let i = 0; i < 12; i++) {
				const a = i * 2.39996, l = .6 + i % 4 * .18;
				patch(7, 3, i, [
					0,
					0,
					0
				], (u, v) => {
					const k = Math.round(v * 7), jitter = Math.sin(k * 17 + i * 3) * .14, ang = a + jitter;
					const rad = v * l, w = (i % 3 === 0 ? .052 : .026) * (1 - v * .7), q = u * Math.PI * 2;
					return [
						.04 + v * (.25 + i % 5 * .27) + Math.cos(q) * w,
						Math.cos(ang) * rad + Math.sin(q) * w,
						Math.sin(ang) * rad + Math.sin(v * 9 + i) * .06
					];
				});
			}
			else if (variant === 2) for (let i = 0; i < 13; i++) {
				const a = i * 2.39996, r = .15 + i * 7 % 13 / 13 * .45;
				crystal([
					.08 + i * 5 % 13 / 13 * .7,
					Math.cos(a) * r,
					Math.sin(a) * r
				], i, .28 + i % 4 * .12, .09 + i % 3 * .018);
			}
			else if (variant === 3) for (let i = 0; i < 7; i++) {
				const a = i * 2.39996, r = .3 + i % 3 * .13, c = [
					i % 3 * .33,
					Math.cos(a) * r,
					Math.sin(a) * r
				];
				const q = new three.Quaternion().setFromEuler(new three.Euler(i * .63, i * .77, i * .4));
				const lines = [
					[[-.15, -.2], [-.15, .2]],
					[[-.15, .12], [.13, -.02]],
					[[-.15, -.08], [.1, -.2]]
				];
				if (i % 2 === 0) lines.push([[.1, -.2], [.1, .12]]);
				for (const [from, to] of lines) patch(1, 1, i, c, (u, v) => {
					const y = from[0] + (to[0] - from[0]) * u + (v - .5) * .025, z = from[1] + (to[1] - from[1]) * u;
					return new three.Vector3(0, y, z).applyQuaternion(q).add(new three.Vector3(...c)).toArray();
				});
				crystal(c, i, .11, .055);
			}
			else if (variant === 4) for (let i = 0; i < 7; i++) patch(3, 8, i, [
				.08 + i % 3 * .22,
				Math.cos(i * .897) * .5,
				Math.sin(i * .897) * .5
			], (u, v) => {
				const a = i * .897 + u * .63, r = .48 + v * .18;
				return [
					.08 + i % 3 * .22 + Math.sin(v * 3.14159) * .13 + Math.sin(a * 2 + i) * .12,
					Math.cos(a) * r,
					Math.sin(a) * r
				];
			});
			else if (variant === 5) for (let i = 0; i < 3; i++) patch(4, 24, i, [
				0,
				0,
				0
			], (u, v) => {
				const a = (u - .5) * 1.8 + i * .25, r = .55 + i * .16 + v * .16 * Math.sin(u * Math.PI);
				return [
					(i - 1) * .24 + u * .65 + v * .09,
					Math.cos(a) * r - .6,
					Math.sin(a) * r
				];
			});
			else for (let i = 0; i < 8; i++) patch(4, 12, i, [
				0,
				0,
				0
			], (u, v) => [
				u,
				v,
				i
			]);
			const geo = new three.BufferGeometry();
			geo.setAttribute("position", new three.Float32BufferAttribute(positions, 3));
			geo.setAttribute("uv", new three.Float32BufferAttribute(impactUvs, 2));
			geo.setAttribute("aCenter", new three.Float32BufferAttribute(centers, 3));
			geo.setAttribute("aPart", new three.Float32BufferAttribute(ids, 1));
			geo.setIndex(indices);
			geo.computeVertexNormals();
			impactMesh = mesh(geo, shader(`uniform vec3 uColor;uniform float uLifeEnd;varying vec3 vP;varying vec3 vImpactNormal;varying vec2 vFlow;varying float vPart;${noise}${flow}${smokeLight}${projectileToon}
      void main(){float t=uLifeEnd;float fade=smoothstep(.0,.07,t)*(1.0-smoothstep(.52,1.0,t));
        vec3 n=normalize(cross(dFdx(vP),dFdy(vP)));

        float light=.35+abs(dot(n,normalize(vec3(.7,1,.5))))*.45;float mask=1.0;
        #if VARIANT == 1
          float charge=.5+.5*sin(vPart*4.7+floor(t*16.0)*2.1);mask=mix(.2,1.0,smoothstep(.15,.45,charge));mask*=1.0-smoothstep(.35+mod(vPart,3.0)*.13,.6+mod(vPart,3.0)*.13,t);light=mod(vPart,3.0)<.5?.82:.57;
        #elif VARIANT == 3
          mask=1.0-smoothstep(.5,.9,t+vPart*.025);light=.65;
        #elif VARIANT == 5
          mask=1.0-smoothstep(.22,.85,t+vPart*.09);light=.2+light*.55;
        #elif VARIANT == 6
          float flow=noise2(vec2(vFlow.x*8.0-t*5.0,vPart*2.3));mask=smoothstep(t*.6-.15,t*.6+.10,flow)*sin(vFlow.x*PI);fade*=1.0-smoothstep(.45,.96,t+vPart*.018);light=.35+.35*abs(dot(n,normalize(vec3(.4,.8,.5))))+.16*pow(vFlow.x,.6);
        #endif
        if(mask*fade<.006)discard;
        vec3 c=toonShade(uColor,light);
        gl_FragColor=vec4(c,mask*fade);${output}
      }`, `attribute vec3 aCenter;attribute float aPart;uniform float uLifeEnd,uLifeOrigin;varying vec3 vP;varying vec3 vImpactNormal;varying vec2 vFlow;varying float vPart;
      void main(){vFlow=uv;vImpactNormal=normal;float t=uLifeEnd;float open=1.0-exp(-t*7.0);vec3 p=position;vPart=aPart;
        #if VARIANT == 1
          p*=.12+open*1.35;p.x+=sin(floor(t*22.0)+aPart*3.0)*.035;
        #elif VARIANT == 2 || VARIANT == 4
          p-=aCenter;float spin=t*(1.5+mod(aPart,3.0));p.yz=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*p.yz;
          p.xz=mat2(cos(spin*.7),-sin(spin*.7),sin(spin*.7),cos(spin*.7))*p.xz;p+=aCenter*(.25+open*2.0);p.x+=t*(.2+mod(aPart,4.0)*.25);p.y-=t*t*.7;
        #elif VARIANT == 3
          p-=aCenter;p*=.25+sin(t*3.14159)*.8;p+=aCenter*(.2+open*2.0);p.x+=t*.5;
        #elif VARIANT == 5
          float spin=t*1.4;p.yz=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*p.yz;p*=.35+open*1.1;p.x+=t*1.3;p.z+=(t-.35)*(1.1+aPart*.3);
        #else
          float age=max(0.0,t-aPart*.025),h=uv.x,spin=aPart*2.399963-age*(4.0+mod(aPart,3.0))+h*2.7;
          float pulse=sin(h*3.14159265),head=age*(3.4+mod(aPart,3.0)*.35);
          float radius=(.05+age*.95)*(.5+pulse*.5)*( .7+mod(aPart,3.0)*.17);
          float width=(.015+pulse*.07)*(1.0-smoothstep(.45,.95,age)),tube=uv.y*6.2831853;
          p=vec3(.04+head+h*(.35+age*.7)+cos(tube)*width,cos(spin)*(radius+sin(tube)*width),sin(spin)*(radius+sin(tube)*width));
        #endif
        p*=uSize*(.35+.65*uLifeOrigin);vP=p;
gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
      }`, {}, false), 5);
			impactMesh.name = "lifecycle-impact";
			impactMesh.visible = false;
			impactGlow = mesh(new three.PlaneGeometry(1.8, 1.8), shader(`uniform vec3 uColor;uniform float uLifeEnd;varying vec2 vUv;
      void main(){vec2 q=vUv*2.0-1.0;float t=uLifeEnd;float a=exp(-dot(q,q)*5.5)*(1.0-smoothstep(.0,.28,t))*smoothstep(.0,.025,t)*.24;
        gl_FragColor=vec4(uColor,a);${output}}`, `uniform float uLifeEnd;varying vec2 vUv;
      void main(){vUv=uv;vec4 mv=modelViewMatrix*vec4(0,0,0,1);mv.xy+=position.xy*uSize*(.5+uLifeEnd*2.0);gl_Position=projectionMatrix*mv;}`), 4);
			impactGlow.name = "lifecycle-contact-glow";
			impactGlow.visible = false;
		}
		installLifecycle();
		buildImpact();
		function setOptions(next = {}) {
			if (disposed) return;
			settings = {
				...settings,
				...next
			};
			if (spec.quantity) {
				const q = spec.quantity;
				settings.quantity = Number.isFinite(settings.quantity) ? three.MathUtils.clamp(Math.round(settings.quantity), q.min, q.max) : q.default;
			} else delete settings.quantity;
			uniforms.uQuantity.value = settings.quantity ?? quantityDefault;
			if (spec.panelCount) {
				const p = spec.panelCount;
				settings.panelCount = Number.isFinite(settings.panelCount) ? three.MathUtils.clamp(Math.round(settings.panelCount), p.min, p.max) : p.default;
			} else delete settings.panelCount;
			uniforms.uPanelCount.value = settings.panelCount ?? 0;
			if (spec.spread) {
				const spread = spec.spread;
				settings.spread = Number.isFinite(settings.spread) ? three.MathUtils.clamp(settings.spread, spread.min, spread.max) : spread.default;
			} else delete settings.spread;
			uniforms.uSpread.value = settings.spread ?? 1;
			if (spec.crackBloomSpread) {
				const b = spec.crackBloomSpread;
				settings.crackBloomSpread = Number.isFinite(settings.crackBloomSpread) ? three.MathUtils.clamp(settings.crackBloomSpread, b.min, b.max) : b.default;
			} else delete settings.crackBloomSpread;
			uniforms.uCrackBloomSpread.value = settings.crackBloomSpread ?? 1;
			if (spec.crackBloom) {
				const b = spec.crackBloom;
				settings.crackBloom = Number.isFinite(settings.crackBloom) ? three.MathUtils.clamp(settings.crackBloom, b.min, b.max) : b.default;
			} else delete settings.crackBloom;
			uniforms.uCrackBloom.value = settings.crackBloom ?? 1;
			if (spec.textureDensity) {
				const t = spec.textureDensity;
				settings.textureDensity = Number.isFinite(settings.textureDensity) ? three.MathUtils.clamp(settings.textureDensity, t.min, t.max) : t.default;
			} else delete settings.textureDensity;
			uniforms.uTextureDensity.value = settings.textureDensity ?? 1;
			if (spec.id === "golden-chain-rain") settings.spriteChains = typeof settings.spriteChains === "boolean" ? settings.spriteChains : true;
			else delete settings.spriteChains;
			uniforms.uSpriteChains.value = settings.spriteChains ? 1 : 0;
			settings.size = spec.sizeRange ? three.MathUtils.clamp(Number.isFinite(settings.size) ? settings.size : spec.sizeRange.default, spec.sizeRange.min, spec.sizeRange.max) : three.MathUtils.clamp(Number(settings.size) || 1, .25, 2);
			settings.density = three.MathUtils.clamp(Number(settings.density) || .125, .125, 1);
			if (!/^#[0-9a-f]{6}$/i.test(settings.color)) settings.color = spec.color;
			uniforms.uColor.value.set(settings.color);
			const desired = Math.max(1, Math.round(cap * settings.density));
			const fixedBillows = kind === 3 && variant === 2 ? 7 : kind === 3 && (variant === 4 || variant === 6) ? 12 : kind === 4 && toon && variant === 1 ? 22 : 0;
			let remaining = desired - fixedBillows;
			count = fixedBillows;
			for (let i = allocations.length - 1; i >= 0; i--) {
				const item = allocations[i];
				if (spec.id === "golden-chain-rain" && item.geometry.userData.goldenChainImpactChips) {
					item.geometry.instanceCount = 3 * settings.quantity * Math.round(24 * settings.density);
					count += item.geometry.instanceCount;
					continue;
				}
				const n = i === 0 ? remaining : Math.min(item.maximum, Math.round(desired * item.weight));
				const instances = spec.id === "golden-chain-rain" && item.geometry.userData.goldenChainCrackChips ? n * 8 : n;
				item.geometry.instanceCount = instances;
				remaining -= n;
				count += instances;
			}
			settings.speed = three.MathUtils.clamp(Number(settings.speed) || 1, .25, 2);
			settings.detail = spec.detailRange ? three.MathUtils.clamp(Number.isFinite(settings.detail) ? settings.detail : spec.detailRange.default, spec.detailRange.min, spec.detailRange.max) : three.MathUtils.clamp(Number(settings.detail) || .25, .25, 2);
			uniforms.uSize.value = settings.size;
			uniforms.uDetail.value = settings.detail;
			uniforms.uDensity.value = settings.density;
			for (const item of coreParts) {
				item.object.scale.copy(item.scale);
				for (const axis of item.axes) item.object.scale[axis] *= settings.size;
				item.object.position.copy(item.position);
				if (item.pivot) item.object.position.y += item.pivot * (1 - settings.size);
			}
			if (endpoints) applyEndpoints();
			if (spec.id === "golden-chain-rain" || spec.id === "arcane-arrow-rain") for (const animate of animated) animate();
			syncLifecycle();
		}
		function applyEndpoints() {
			scratch.subVectors(endpoints.end, endpoints.start);
			const length = scratch.length();
			group.position.copy(endpoints.start).add(endpoints.end).multiplyScalar(.5);
			if (length > 0) group.quaternion.setFromUnitVectors(axis, scratch.normalize());
			group.scale.set(length / 4.8, 1, 1);
			uniforms.uStretch.value = Math.max(.001, length / 4.8);
			group.visible = length > 0;
		}
		function syncLifecycle() {
			if (spec.burst) phase = time + 1e-9 >= spec.duration ? "finished" : time + 1e-9 >= spec.duration - lifecycle.end ? "ending" : time + 1e-9 >= lifecycle.start ? "active" : "starting";
			else if (stopTime >= 0) phase = endTime + 1e-9 >= (impact ? lifecycle.hitEnd ?? lifecycle.end : lifecycle.end) ? "finished" : "ending";
			else phase = time + 1e-9 >= lifecycle.start ? "active" : "starting";
			const start = stopTime >= 0 ? endStart : Math.min(1, time / lifecycle.start);
			lifeUniforms.uEmitterTime.value = stopTime >= 0 ? stopTime : time;
			lifeUniforms.uLifeStart.value = start;
			lifeUniforms.uLifeEnd.value = spec.burst ? Math.max(0, Math.min(1, (time - (spec.duration - lifecycle.end)) / lifecycle.end)) : stopTime >= 0 ? Math.min(1, endTime / lifecycle.end) : 0;
			lifeUniforms.uLifeStage.value = phase === "active" ? 1 : phase === "starting" ? 0 : 2;
			lifeUniforms.uImpactAge.value = endTime;
			lifeUniforms.uImpactProgress.value = Math.min(1, endTime / (lifecycle.hitEnd ?? lifecycle.end));
			lifeUniforms.uLifeOrigin.value = endStart;
			lifeUniforms.uStopTime.value = stopTime;
			lifeUniforms.uImpact.value = impact ? 1 : 0;
			for (const m of stageOpaque) {
				m.transparent = phase !== "active";
				m.depthWrite = phase === "active";
			}
			for (const p of stagePlanes) p.geometry.setDrawRange(phase === "active" ? 0 : p.steady, phase === "active" ? p.steady : p.transition);
			group.visible = phase !== "finished" && (!endpoints || endpoints.start.distanceToSquared(endpoints.end) > 0);
			if (impactMesh) {
				impactMesh.visible = impact && phase === "ending";
				impactGlow.visible = impact && phase === "ending" && (variant === 0 ? lifeUniforms.uImpactProgress.value < .2 / 2 : endTime / lifecycle.end < .28);
			}
			if (kind === 0 && variant === 0) {
				for (const part of fireFlightParts) part.visible = phase !== "finished" && (stopTime < 0 || endTime < lifecycle.end);
				impactMesh.visible = impact && phase === "ending" && lifeUniforms.uImpactProgress.value < .72 / 2;
				impactWisps.visible = impact && phase === "ending";
			}
		}
		function stop() {
			if (disposed || phase === "ending" || phase === "finished" || spec.burst) return;
			endStart = Math.min(1, time / lifecycle.start);
			stopTime = time;
			endTime = 0;
			syncLifecycle();
		}
		const hitPoint = new three.Vector3(), hitNormal = new three.Vector3(), worldToHit = new three.Matrix4(), hitPlaneMatrix = new three.Matrix3();
		function projectileContact(out) {
			const size = settings.size;
			if (variant === 0) out.set(.65 + (.46 + Math.sin(time * 4.1) * .035) * size, Math.sin(5 + time * 3) * .03 * size, Math.cos(7 + time * 2.7) * .03 * size);
			else if (variant === 1) out.set(.85 + .85 * size, 0, 0);
			else if (variant === 2) out.set(.85 + .93 * size, 0, 0);
			else if (variant === 3) {
				const quantity = settings.quantity ?? 3, spread = settings.spread ?? 1;
				const start = Math.min(1, time / lifecycle.start), curl = 1 - start * start * (3 - 2 * start);
				let best = -Infinity;
				for (let i = 0; i < quantity; i++) {
					const a = i * (quantity === 3 ? 2.094395 : Math.PI * 2 / quantity) - time * 3;
					const cx = .85 + Math.sin(a * 2) * .09 * size, cy = Math.cos(a) * .26 * size * spread, cz = Math.sin(a) * .26 * size * spread;
					for (let tip = 0; tip < 6; tip++) {
						const axis = Math.floor(tip / 2), sign = tip % 2 ? -1 : 1;
						let x = cx + (axis === 0 ? sign * .182 * size : 0), y = cy + (axis === 1 ? sign * .078 * size : 0), z = cz + (axis === 2 ? sign * .078 * size : 0);
						y *= 1 + curl * .8;
						z *= 1 + curl * .8;
						x += Math.sin(y * 7) * curl * .4;
						if (x > best) {
							best = x;
							out.set(x, y, z);
						}
					}
				}
				return out;
			} else if (variant === 4) {
				out.set(.81 * size, 0, 0);
				for (let i = 0; i < 9; i++) {
					const a = i * Math.PI * 2 / 9 - time * 4, r = .99 + i % 3 * .035, x = Math.cos(a) * r * size;
					if (x > out.x) out.set(x, Math.sin(a) * r * size, .02 * size);
				}
				const turn = -.15 * Math.sin(time * 2), y = out.y;
				out.y = y * Math.cos(turn);
				out.z += y * Math.sin(turn);
			} else if (variant === 5) out.set(.9 * size, -.2 * size * Math.cos(time * 2.7), .2 * size * Math.sin(time * 2.7));
			else if (variant === 6) out.set(1.11 * size, 0, 0);
			else out.set(size, 0, 0);
			if (time < lifecycle.start) {
				const start = time / lifecycle.start, grow = start * start * (3 - 2 * start), curl = 1 - grow;
				if (variant === 0) {
					out.y *= .22 + .78 * grow;
					out.z *= .22 + .78 * grow;
					out.x = (out.x * .38 - .16) * (1 - grow) + out.x * grow;
					out.y += Math.sin(out.x * 4.5 + start * 7) * curl * .15;
				} else if (variant === 1) {
					out.x *= 1.3 - .3 * grow;
					out.y *= .08 + .92 * grow;
					out.z *= .08 + .92 * grow;
				} else if (variant === 2 || variant === 4) {
					const assemble = Math.ceil((Math.atan2(out.z, out.y) + Math.PI) * 3) * .028;
					out.y *= 1 + curl * (.8 + assemble);
					out.z *= 1 + curl * (.8 + assemble);
					out.x -= curl * (.2 + assemble);
				} else if (variant === 3) {
					out.y *= 1 + curl * .8;
					out.z *= 1 + curl * .8;
					out.x += Math.sin(out.y * 7) * curl * .4;
				} else if (variant === 5) {
					out.z += Math.sin(out.x * 4) * curl * .75;
					out.x -= curl * .5;
				}
			}
			return out;
		}
		function hit(position, normal) {
			if (kind !== 0 || disposed || phase === "ending" || phase === "finished") return;
			if (position && (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z))) return;
			projectileContact(impactMesh.position);
			if (position) {
				hitPoint.copy(position);
				if (group.parent) {
					group.parent.updateWorldMatrix(true, false);
					group.parent.worldToLocal(hitPoint);
				}
				scratch.copy(impactMesh.position).multiply(group.scale).applyQuaternion(group.quaternion);
				group.position.copy(hitPoint).sub(scratch);
			}
			impactGlow.position.copy(impactMesh.position);
			group.updateWorldMatrix(true, false);
			worldToHit.copy(group.matrixWorld).invert();
			if (normal) hitNormal.copy(normal);
			else hitNormal.copy(axis).transformDirection(group.matrixWorld).negate();
			if (!Number.isFinite(hitNormal.lengthSq()) || hitNormal.lengthSq() < 1e-10) hitNormal.copy(axis).transformDirection(group.matrixWorld).negate();
			hitNormal.transformDirection(worldToHit);
			impactMesh.quaternion.setFromUnitVectors(axis, variant === 0 ? scratch.set(-1, 0, 0) : hitNormal);
			if (variant === 0) {
				const hasSurface = normal && Number.isFinite(normal.x) && Number.isFinite(normal.y) && Number.isFinite(normal.z) && normal.x * normal.x + normal.y * normal.y + normal.z * normal.z > 1e-10;
				impactWisps.position.copy(impactMesh.position);
				impactWisps.quaternion.copy(impactMesh.quaternion);
				impactMesh.material.uniforms.uImpactSurface.value = hasSurface ? 1 : 0;
				impactMesh.updateWorldMatrix(true, false);
				worldToHit.copy(impactMesh.matrixWorld).invert();
				impactMesh.material.uniforms.uImpactUp.value.set(0, 1, 0).transformDirection(worldToHit);
				if (hasSurface) {
					hitPlaneMatrix.setFromMatrix4(impactMesh.matrixWorld).transpose();
					impactMesh.material.uniforms.uImpactPlaneNormal.value.copy(normal).applyMatrix3(hitPlaneMatrix).normalize();
				}
			}
			impact = true;
			stop();
		}
		function update(dt) {
			if (disposed || !Number.isFinite(dt) || dt < 0 || phase === "finished") return;
			const visual = dt * settings.speed;
			time = spec.id === "billowing-airburst" ? Math.min(spec.duration, time + visual) : time + visual;
			uniforms.uTime.value = time;
			if (stopTime >= 0) endTime += visual;
			if (kind === 0 && travelSpeed && stopTime < 0) group.position.addScaledVector(direction, dt * travelSpeed);
			for (const animate of animated) animate();
			syncLifecycle();
		}
		function reset(replay = {}) {
			if (disposed) return;
			if (variation) {
				if (replay.variationSeed !== void 0 && (!Number.isInteger(replay.variationSeed) || replay.variationSeed < 0 || replay.variationSeed > 4294967295)) throw new RangeError("variationSeed must be an unsigned 32-bit integer");
				variation.seed = replay.variationSeed ?? variation.seed + 2654435769 >>> 0;
				variation.reset();
			}
			time = 0;
			endTime = 0;
			stopTime = -1;
			impact = false;
			endStart = 1;
			phase = "starting";
			uniforms.uTime.value = 0;
			if (impactMesh) {
				impactMesh.position.set(0, 0, 0);
				impactGlow.position.set(0, 0, 0);
			}
			syncLifecycle();
			update(0);
		}
		function prewarm(renderer, camera) {
			if (disposed || !variation) return;
			const visible = [];
			group.traverse((o) => {
				visible.push([o, o.visible]);
				o.visible = true;
			});
			const previousTime = uniforms.uTime.value, target = renderer.getRenderTarget();
			const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
			const autoClear = renderer.autoClear, xr = renderer.xr.enabled;
			const scratchTarget = new three.WebGLRenderTarget(1, 1);
			try {
				uniforms.uTime.value = .08;
				group.updateWorldMatrix(true, true);
				renderer.xr.enabled = false;
				renderer.compile(group, camera);
				renderer.setRenderTarget(scratchTarget);
				renderer.autoClear = true;
				renderer.render(group, camera);
			} finally {
				uniforms.uTime.value = previousTime;
				for (const [object, value] of visible) object.visible = value;
				renderer.setRenderTarget(target, face, mip);
				renderer.autoClear = autoClear;
				renderer.xr.enabled = xr;
				scratchTarget.dispose();
			}
		}
		function dispose() {
			if (disposed) return;
			disposed = true;
			phase = "finished";
			group.visible = false;
			group.removeFromParent();
			for (const geometry of geometries) geometry.dispose();
			for (const material of materials) material.dispose();
			geometries.clear();
			materials.clear();
			group.clear();
		}
		setOptions(settings);
		update(0);
		const result = {
			group,
			update,
			setOptions,
			reset,
			dispose,
			stop,
			hit,
			...variation ? { prewarm } : {},
			get variationSeed() {
				return variation?.seed;
			},
			get settings() {
				return { ...settings };
			},
			get particleCount() {
				return count;
			},
			get elapsed() {
				return time;
			},
			get phase() {
				return phase;
			},
			get finished() {
				return phase === "finished";
			},
			get lifecycle() {
				return { ...lifecycle };
			},
			setDirection(vector, speed = 4) {
				if (kind !== 0 || disposed || phase === "ending" || phase === "finished" || !vector || !Number.isFinite(vector.lengthSq()) || vector.lengthSq() === 0) return;
				direction.copy(vector).normalize();
				travelSpeed = Math.max(0, Number(speed) || 0);
				group.quaternion.setFromUnitVectors(axis, direction);
			},
			setEndpoints(start, end) {
				if (kind !== 1 || disposed || phase === "ending" || phase === "finished") return;
				endpoints = {
					start: start.clone(),
					end: end.clone()
				};
				applyEndpoints();
			}
		};
		return spec.id === "fireball" ? upgradeFireball(three, result) : result;
	}

return createBaseEffect;
}
