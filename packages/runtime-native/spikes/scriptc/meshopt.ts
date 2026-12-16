// Compatibility facades for three's compressed-asset addon modules. The native player loads
// prepared assets directly, so these APIs only need to be safe to construct and configure.
export const MeshoptDecoder = {
  ready: Promise.resolve(),
  supported: false,
  decodeGltfBuffer(
    _target: Uint8Array,
    _count: number,
    _size: number,
    _source: Uint8Array,
    _mode: string,
  ): void {
    throw new Error("TN_NATIVE_MESHOPT_UNSUPPORTED");
  },
};

export class DRACOLoader {
  setDecoderPath(_path: string): this {
    return this;
  }
  setDecoderConfig(_config: { [key: string]: string | number | boolean }): this {
    return this;
  }
  setWorkerLimit(_limit: number): this {
    return this;
  }
  preload(): this {
    return this;
  }
  dispose(): void {}
}

export class KTX2Loader {
  setTranscoderPath(_path: string): this {
    return this;
  }
  setWorkerLimit(_limit: number): this {
    return this;
  }
  detectSupport(): this {
    return this;
  }
  dispose(): void {}
}
