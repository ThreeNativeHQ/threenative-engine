// `new AudioBuffer({ length, sampleRate })` names no context: the newest one makes it, since samples belong to none.
let bufferSource;
globalThis.AudioBuffer ??= function AudioBuffer({ length, sampleRate, numberOfChannels = 1 }) {
  return (bufferSource ?? new globalThis.AudioContext()).createBuffer(numberOfChannels, length, sampleRate);
};
globalThis.AudioContext = function AudioContext() {
  const native = globalThis.__tnCreateAudioContext();
  bufferSource = native;
  Object.defineProperties(this, Object.getOwnPropertyDescriptors(native));
  Object.defineProperty(this, 'currentTime', {
    get: function() {
      return this._getCurrentTime();
    },
  });
  // AnalyserNode's numeric attributes live in C++; the engine has no native accessors, so they
  // are defined here over the node's private setters (PRD-979's output probe reads them).
  const createAnalyser = native.createAnalyser;
  this.createAnalyser = function createAnalyserNode() {
    const node = createAnalyser();
    Object.defineProperties(node, {
      fftSize: { get: () => node._getFftSize(), set: (value) => node._setFftSize(value) },
      frequencyBinCount: { get: () => node._getFftSize() / 2 },
      smoothingTimeConstant: { get: () => node._getSmoothing(), set: (value) => node._setSmoothing(value) },
    });
    // Reuse the native analyser's float reads and scale only the bins the caller requested.
    let samples;
    const readBytes = (out, read, size, min, scale) => {
      if (!(out instanceof Uint8Array)) throw new TypeError("Expected a Uint8Array");
      const count = Math.min(out.length, size);
      if (!count) return;
      if (!samples || samples.length !== node.fftSize) samples = new Float32Array(node.fftSize);
      read(samples);
      for (let i = 0; i < count; i++) {
        out[i] = Math.max(0, Math.min(255, Math.floor((samples[i] - min) * scale)));
      }
    };
    node.getByteFrequencyData = (out) => readBytes(
      out, node.getFloatFrequencyData, node.frequencyBinCount, node.minDecibels,
      255 / (node.maxDecibels - node.minDecibels)
    );
    node.getByteTimeDomainData = (out) => readBytes(out, node.getFloatTimeDomainData, node.fftSize, -1, 128);
    return node;
  };
  return this;
};
globalThis.webkitAudioContext = globalThis.AudioContext;

// `new GainNode(context, { gain: 0.5 })` is the other standard spelling of `context.createGain()`.
for (const [name, create] of [
  ['GainNode', 'createGain'],
  ['BiquadFilterNode', 'createBiquadFilter'],
  ['DynamicsCompressorNode', 'createDynamicsCompressor'],
]) {
  // biome-ignore lint/complexity/useArrowFunction: `new` calls it, and an arrow function cannot be constructed.
  globalThis[name] ??= function (context, options = {}) {
    const node = context[create]();
    for (const [key, value] of Object.entries(options)) {
      if (typeof node[key]?.setValueAtTime === 'function') node[key].value = value;
      else node[key] = value;
    }
    return node;
  };
}
