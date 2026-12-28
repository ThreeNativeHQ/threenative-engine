// Written by the threenative Vite plugin each time the kernel compiles. Commit it; do not edit it.
declare const kernel: {
  readonly agents: Float32Array;
  readonly matrices: Float32Array;
  tick(count: number, side: number, dt: number): void;
};
export default kernel;
