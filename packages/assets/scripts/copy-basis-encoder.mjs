import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";

const packageRoot = path.resolve(import.meta.dirname, "..");
await mkdir(path.join(packageRoot, "dist"), { recursive: true });
// Each encoder or unwrap thread is a worker that loads its glue as a file, so dist/ carries the
// unbundled glue beside each Wasm (PRD-983). The ACL codec is a Wasm file with no glue (PRD-1048).
for (const artifact of [
  "acl/acl-encoder.wasm",
  "basis-encoder/basis_encoder_threads.js",
  "basis-encoder/basis_encoder_threads.wasm",
  "xatlas/xatlas.cjs",
  "xatlas/xatlas.wasm",
]) {
  await copyFile(
    path.join(packageRoot, "vendor", artifact),
    path.join(packageRoot, "dist", path.basename(artifact)),
  );
}
