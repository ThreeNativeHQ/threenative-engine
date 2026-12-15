import { serveWorkerGame } from "@threenative/core/worker";
import { streamProofGame } from "./audio-stream-proof.js";

serveWorkerGame(streamProofGame());
