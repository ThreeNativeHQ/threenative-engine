// The native V8 host installs these globals (TN_NATIVE_JS_MATH=0). The Wasm glue
// bench supplies the same classes. Check every return and reentrant call in both arms.
globalThis.workload = (() => {
  const source = new Vector3();
  const target = new Vector3();
  const parent = new Object3D();
  const child = new Object3D();
  const slice = new Float32Array([99, 1, 2, 3, 99]).subarray(1, 4);
  let iterations;
  let callbacks = 0;
  child.addEventListener("added", () => {
    callbacks++;
    source.set(4, 5, 6);
  });
  return {
    setup(count, width, height) {
      iterations = count;
      return { scene: new Scene(), camera: new PerspectiveCamera(60, width / height, 0.1, 100) };
    },
    update(frame) {
      const before = callbacks;
      for (let i = 0; i < iterations; i++) {
        slice[0] = (frame + i) & 255;
        source.set(0, 0, 0);
        target.fromArray(slice);
        parent.add(child);
        target.add(source);
        const result = target.toArray();
        parent.remove(child);
        if (result.length !== 3 || result[0] !== slice[0] + 4 || result[1] !== 7 || result[2] !== 9)
          throw Error("mixed boundary result mismatch");
      }
      if (callbacks - before !== iterations) throw Error("mixed boundary callback count mismatch");
    },
  };
})();
