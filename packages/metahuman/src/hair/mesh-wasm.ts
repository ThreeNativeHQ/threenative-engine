import { sha256Hex } from "../sha256.js";

type Pointer = number | bigint;
interface IAnyHairModule {
  wasmMemory: WebAssembly.Memory;
  _malloc(n: Pointer): Pointer;
  _free(pointer: Pointer): void;
  _tn_anyhair_solve(pointer: Pointer, length: number, threads: number): Pointer;
  _tn_anyhair_error(): Pointer;
  UTF8ToString(pointer: Pointer): string;
}

const manifestUrl = new URL("../../wasm/hair/checksums.json", import.meta.url);

function sharedMemory64(): boolean {
  if (!globalThis.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") return false;
  try {
    // memory64 descriptors use bigint page counts, unlike the current DOM declaration.
    const memory = new WebAssembly.Memory({
      address: "i64",
      initial: 1n,
      maximum: 2n,
      shared: true,
    } as unknown as WebAssembly.MemoryDescriptor);
    return memory.buffer instanceof SharedArrayBuffer;
  } catch {
    return false;
  }
}

async function fetchAsset(url: URL): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`AnyHair asset ${url.pathname} returned ${response.status}`);
  return response;
}

async function loadAnyHair(memory64: boolean): Promise<IAnyHairModule> {
  const binaryUrl = memory64
    ? new URL("../../wasm/hair/mesh_to_groom_64.wasm", import.meta.url)
    : new URL("../../wasm/hair/mesh_to_groom.wasm", import.meta.url);
  const glueUrl = memory64
    ? new URL("../../wasm/hair/mesh_to_groom_64.mjs", import.meta.url)
    : new URL("../../wasm/hair/mesh_to_groom.mjs", import.meta.url);
  const [wasmBinary, manifest] = await Promise.all([
    fetchAsset(binaryUrl).then(async (response) => new Uint8Array(await response.arrayBuffer())),
    fetchAsset(manifestUrl).then(async (response) => response.json()),
  ]);
  const name = memory64 ? "mesh_to_groom_64.wasm" : "mesh_to_groom.wasm";
  if (
    typeof manifest?.files?.[name] !== "string" ||
    (await sha256Hex(wasmBinary)) !== manifest.files[name]
  )
    throw new Error(`TN_MH_WASM_CHECKSUM: invalid AnyHair ${name}`);
  const { default: create } = await import(/* @vite-ignore */ glueUrl.href);
  return (await create({ wasmBinary, mainScriptUrlOrBlob: glueUrl.href })) as IAnyHairModule;
}

let modulePromise: Promise<{ module: IAnyHairModule; memory64: boolean }> | undefined;

async function initialize() {
  if (sharedMemory64()) {
    try {
      return { module: await loadAnyHair(true), memory64: true };
    } catch (error) {
      // A bad checksum is a trust failure even if the other variant is available.
      if (error instanceof Error && error.message.startsWith("TN_MH_WASM_CHECKSUM")) throw error;
    }
  }
  return { module: await loadAnyHair(false), memory64: false };
}

export async function solveAnyHairWasm(request: ArrayBuffer): Promise<ArrayBuffer> {
  modulePromise ??= initialize().catch((error: unknown) => {
    modulePromise = undefined;
    throw error;
  });
  const { module, memory64 } = await modulePromise;
  const input = module._malloc(memory64 ? BigInt(request.byteLength) : request.byteLength);
  if (!input) throw new Error("AnyHair input allocation failed");
  let result: Pointer = 0;
  try {
    new Uint8Array(module.wasmMemory.buffer).set(new Uint8Array(request), Number(input));
    result = module._tn_anyhair_solve(
      memory64 ? BigInt(input) : input,
      request.byteLength,
      memory64 ? 4 : 1,
    );
    if (!result) throw new Error(module.UTF8ToString(Number(module._tn_anyhair_error())));
    const address = Number(result);
    // A pthread can grow shared memory while the calling worker is inside the solver.
    const bytes = new Uint8Array(module.wasmMemory.buffer);
    const view = new DataView(bytes.buffer);
    return bytes.slice(address, address + view.getUint32(address, true)).buffer as ArrayBuffer;
  } finally {
    if (result) module._free(result);
    module._free(input);
  }
}
