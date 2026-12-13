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
    return node;
  };
  return this;
};
globalThis.webkitAudioContext = globalThis.AudioContext;
