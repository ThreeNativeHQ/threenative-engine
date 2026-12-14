globalThis.AudioContext = function AudioContext() {
  const native = globalThis.__tnCreateAudioContext();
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
    // The byte readers are the Web Audio spec's conversions of the float ones, clamped to 0..255:
    // frequency 255 * (dB - minDecibels) / (maxDecibels - minDecibels), time domain 128 * (1 + x).
    let scratch = new Float32Array(0);
    const toBytes = (array, read, convert) => {
      if (scratch.length < array.length) scratch = new Float32Array(array.length);
      const values = scratch.subarray(0, array.length);
      read(values);
      for (let i = 0; i < array.length; i++) array[i] = Math.min(255, Math.max(0, Math.floor(convert(values[i])))) || 0;
    };
    node.getByteFrequencyData = (array) => {
      const low = node.minDecibels;
      const range = node.maxDecibels - low;
      toBytes(array, (values) => node.getFloatFrequencyData(values), (db) => (255 * (db - low)) / range);
    };
    node.getByteTimeDomainData = (array) =>
      toBytes(array, (values) => node.getFloatTimeDomainData(values), (x) => 128 * (1 + x));
    return node;
  };
  return this;
};
globalThis.webkitAudioContext = globalThis.AudioContext;
