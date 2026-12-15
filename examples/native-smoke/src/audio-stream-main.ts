import { streamProofGame } from "./audio-stream-proof.js";

// PRD-979 on the page's own thread, and the native bundle's entry when the stream proof is built.
const canvas = (globalThis.document?.getElementById("canvas") ?? globalThis.canvas) as
  | HTMLCanvasElement
  | undefined;
void streamProofGame(canvas)
  .start()
  .then(() => console.info("TN_AUDIO_STREAM_PROOF_READY"));
