// PRD-987: the native jobs start beside `build-artifacts` instead of behind it, so their runner
// queue, checkout and SDK setup overlap the workspace build. Before they read its upload, wait for
// it here: proceed once the artifact is listed, fail as soon as its producer ends without it.
//
//   node scripts/ci/wait-for-artifact.mjs <artifact> <producer-job> [timeout-seconds]
import { pathToFileURL } from "node:url";

/** One poll's verdict from the run's artifact names and the producer job's conclusion. */
export function artifactWaitVerdict(names, artifact, producerConclusion) {
  if (names.includes(artifact)) return "ready";
  if (producerConclusion !== null && producerConclusion !== undefined)
    return `failed: ${producerConclusion} without uploading ${artifact}`;
  return "wait";
}

async function api(path) {
  const response = await fetch(`${process.env.GITHUB_API_URL ?? "https://api.github.com"}${path}`, {
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: "application/vnd.github+json",
    },
  });
  if (!response.ok) throw new Error(`GET ${path}: ${response.status}`);
  return response.json();
}

async function main([artifact, producer, timeout = "1500"]) {
  if (!artifact || !producer)
    throw new Error("usage: wait-for-artifact.mjs <artifact> <producer-job>");
  const run = `/repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const deadline = Date.now() + Number(timeout) * 1000;
  for (;;) {
    const { artifacts } = await api(`${run}/artifacts?name=${encodeURIComponent(artifact)}`);
    const { jobs } = await api(`${run}/jobs?filter=latest&per_page=100`);
    const job = jobs.find((entry) => entry.name === producer);
    // The producer finishes after its upload, so read the artifacts again before judging a
    // conclusion that arrived between the two calls.
    const conclusion = job?.status === "completed" ? job.conclusion : null;
    const names = conclusion
      ? (await api(`${run}/artifacts?name=${encodeURIComponent(artifact)}`)).artifacts.map(
          (a) => a.name,
        )
      : artifacts.map((a) => a.name);
    const verdict = artifactWaitVerdict(names, artifact, conclusion);
    if (verdict === "ready") return console.log(`${artifact} is ready`);
    if (verdict !== "wait") throw new Error(`${producer} ${verdict}`);
    if (Date.now() > deadline) throw new Error(`${artifact} was not uploaded within ${timeout}s`);
    await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`::error::${error.message}`);
    process.exit(1);
  });
}
