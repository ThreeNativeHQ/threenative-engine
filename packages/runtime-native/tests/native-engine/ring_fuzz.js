// PRD-1036: random scene work, with safe points and collections at random places between. The model of what must live is
// the engine's own graph: an object that a walk from what the game holds reaches must still have the data JS put on it.
// One program for both adapters: browser-backend-gc.ts on web, v8_adapter_test.cpp (`object_ring_fuzz`) on desktop.
// It yields what the harness must do next: a number of safe points, or "gc".
globalThis.ringFuzz = function* (T, from, to, report) {
  const totals = { checked: 0, lost: 0, thrown: 0, made: 0, alive: 0 };
  const fail = (kind, text) => {
    if (++totals[kind] < 12) report(`${kind}: ${text}`);
  };
  for (let seed = from; seed <= to; seed++) {
    let state = (seed * 2654435761) >>> 0;
    const random = (below) => {
      state = (Math.imul(state ^ (state >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
      return ((state ^ (state >>> 13)) >>> 0) % below;
    };
    const marks = new Set();
    const weak = [];
    const log = [];
    const mark = (object) => {
      if (object?.uuid === undefined) return;
      object.expando = object.uuid;
      object.userData ??= {};
      object.userData.mark = object.uuid;
      if (marks.has(object.uuid)) return;
      marks.add(object.uuid);
      weak.push(new WeakRef(object));
      totals.made++;
    };
    const link = (from, name, to) => {
      from.userData ??= {};
      from.userData[name] = to;
    };
    const kept = [new T.Scene()]; // what the game holds
    mark(kept[0]);
    const newMesh = () => {
      const mesh = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial());
      for (const object of [mesh, mesh.geometry, mesh.material]) mark(object);
      return mesh;
    };
    const any = (list) => list[random(list.length)];
    const node = () => {
      let at = any(kept);
      if (!at.children) at = kept[0];
      for (let depth = random(4); depth > 0 && at.children.length > 0; depth--) at = any(at.children);
      return at;
    };
    const mesh = () => {
      for (let i = 0; i < 6; i++) {
        const at = node();
        if (at.geometry) return at;
      }
      return newMesh();
    };
    const light = () => kept.find((object) => object.shadow);
    const over = (above, below) => {
      for (let at = below; at; at = at.parent) if (at.uuid === above.uuid) return true;
      return false;
    };
    const walk = (root, visit) => {
      visit(root);
      for (const child of root.children) walk(child, visit);
    };
    // What a clone visits: a light clones its target too and an LOD its levels, which may hold it by now. Such a clone
    // has no end, here as in three.
    const small = (root) => {
      let left = 25;
      const visit = (at) => {
        if (--left < 0) return;
        if (at.target) visit(at.target);
        for (const level of at.levels ?? []) visit(level.object);
        for (const child of at.children) visit(child);
      };
      visit(root);
      return left >= 0;
    };
    const move = (method) => () => {
      const [parent, child] = [node(), node()];
      if (!over(child, parent) && child.type !== "Scene") parent[method](child);
    };
    const drop = () => {
      if (kept.length > 1) kept.splice(1 + random(kept.length - 1), 1);
    };
    const steps = {
      make: [2, () => {
        const made = [() => new T.Group(), () => new T.Group(), newMesh, () => new T.LOD(), () => new T.DirectionalLight()];
        const object = any(made)();
        mark(object);
        kept.push(object);
      }],
      add: [2, move("add")],
      attach: [1, move("attach")],
      remove: [1, () => {
        const parent = node();
        if (parent.children.length > 0) parent.remove(any(parent.children));
      }],
      removeFromParent: [1, () => node().removeFromParent()],
      clear: [1, () => random(4) === 0 && node().clear()],
      swap: [1, () => {
        const child = node();
        const parent = child.parent;
        if (!parent || parent.type === "Scene") return;
        child.removeFromParent();
        child.add(parent);
      }],
      hold: [1, () => kept.push(node())],
      clone: [3, () => {
        const source = node();
        if (!small(source)) return;
        const copy = source.clone();
        if (random(2)) kept.push(copy);
        else kept[0].add(copy);
      }],
      skeletonClone: [2, () => {
        const source = node();
        if (small(source)) kept.push(new T.SkeletonUtils().clone(source));
      }],
      copy: [2, () => {
        const source = node();
        if (!small(source)) return;
        const copy = (source.geometry ? newMesh() : new T.Group()).copy(source);
        mark(copy); // it has the userData of its source
        kept.push(copy);
      }],
      wrapAndClone: [1, () => {
        const source = node();
        if (source.type === "Scene" || !small(source)) return;
        const group = new T.Group();
        group.add(source);
        kept[0].add(group.clone());
        if (random(2)) kept.push(group);
      }],
      geometry: [1, () => { mesh().geometry = mesh().geometry; }],
      material: [1, () => {
        const material = mesh().material;
        if (!Array.isArray(material)) mesh().material = material;
      }],
      materials: [1, () => { mesh().material = [mesh().material, mesh().material].flat().slice(0, 3); }],
      fresh: [2, () => {
        const [at, made] = [mesh(), newMesh()];
        at.geometry = made.geometry;
        at.material = made.material;
      }],
      instanced: [1, () => {
        const { geometry, material } = mesh();
        if (Array.isArray(material)) return;
        const instanced = new T.InstancedMesh(geometry, material, 2);
        mark(instanced);
        kept.push(instanced);
      }],
      mixer: [1, () => {
        const root = node();
        const mixer = new T.AnimationMixer(root);
        if (random(2)) link(root, "mixer", mixer);
        if (random(2)) kept.push(mixer);
        if (random(2)) return;
        const track = new T.VectorKeyframeTrack(".position", [0, 1], [0, 0, 0, 1, 1, 1]);
        const action = mixer.clipAction(new T.AnimationClip("clip", 1, [track]));
        action.play();
        mixer.update(0.1);
        if (random(2)) kept.push(action);
      }],
      uncacheRoot: [1, () => {
        const mixer = kept.find((object) => object.uncacheRoot);
        mixer?.uncacheRoot(mixer.getRoot());
      }],
      level: [1, () => {
        const lod = kept.find((object) => object.addLevel);
        const child = node();
        if (lod && !over(child, lod) && child.type !== "Scene") lod.addLevel(child, random(50));
      }],
      target: [1, () => {
        const target = node();
        const at = light();
        if (at && !over(target, at)) at.target = target;
      }],
      shadowCamera: [1, () => {
        const camera = light()?.shadow.camera;
        if (!camera) return;
        mark(camera);
        const parent = node();
        if (!over(camera, parent)) parent.add(camera);
      }],
      map: [1, () => {
        const texture = random(2) ? new T.RenderTarget(4, 4).texture : new T.Texture();
        mark(texture);
        const material = [mesh().material].flat()[0];
        material.map = texture;
      }],
      ring: [1, () => link(node(), "owner", node())],
      read: [1, () => {
        const at = node();
        void [at.position, at.rotation, at.quaternion, at.layers, at.parent?.children];
      }],
      markAll: [1, () => walk(node(), (at) => {
        for (const object of [at, at.geometry, at.material].flat()) if (object) mark(object);
      })],
      drop: [3, drop],
      dropMany: [4, () => { if (random(4) === 0) kept.length = 1; }],
    };
    const names = Object.entries(steps).flatMap(([name, [weight]]) => new Array(weight).fill(name));
    const check = (when) => {
      const seen = new Set();
      const one = (object, what) => {
        if (!object?.uuid || !marks.has(object.uuid)) return;
        totals.checked++;
        if (object.expando === object.uuid && object.userData?.mark === object.uuid) return;
        fail("lost", `seed ${seed} step ${when}, a ${what} (${object.type}) after ${log.slice(-14).join(", ")}`);
        mark(object);
      };
      const visit = (object) => {
        if (!object || seen.has(object.uuid)) return;
        seen.add(object.uuid);
        one(object, "node");
        one(object.geometry, "geometry");
        for (const material of [object.material].flat()) {
          one(material, "material");
          one(material?.map, "map");
        }
        visit(object.target);
        for (const level of object.levels ?? []) visit(level.object);
        for (const child of object.children) visit(child);
      };
      for (const object of kept) visit(object.getRoot ? object.getRoot() : object);
    };
    for (let step = 0; step < 260; step++) {
      const name = any(names);
      log.push(name);
      try {
        steps[name][1]();
      } catch (error) {
        // Not every class has a clone or a copy: a refusal by name is no fault.
        if (!String(error).includes("TN_NATIVE_UNSUPPORTED")) fail("thrown", `seed ${seed} step ${step}, ${error} after ${log.slice(-14).join(", ")}`);
      }
      const next = random(20);
      if (next < 4) yield 1;
      if (next === 4) yield 1 + random(140);
      if (next === 3 || next === 5) yield "gc";
      if (next < 6) log.push(next === 5 ? "GC" : next === 3 ? "P, GC" : next === 4 ? "PP" : "P");
      if (random(25) === 0) check(step);
    }
    yield "gc";
    check("last");
    kept.length = 0;
    for (let round = 0; round < 6; round++) {
      yield 700;
      yield "gc";
    }
    totals.alive += weak.filter((ref) => ref.deref() !== undefined).length;
  }
  report(`seeds ${from} to ${to}: checked ${totals.checked}, lost ${totals.lost}, thrown ${totals.thrown}, marked ${totals.made}, alive after all was dropped ${totals.alive}`);
  return totals.checked > 0 && totals.lost === 0 && totals.thrown === 0;
};
