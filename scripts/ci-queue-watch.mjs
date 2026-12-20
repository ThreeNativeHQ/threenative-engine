#!/usr/bin/env node
// PRD-731. A merge-group run is the only place the full board runs for an ordinary change, so its
// first red job names the cause. This watcher tells the pull request which job failed and cancels
// the rest, so a red costs minutes of runners and the author does not read a wall of cancelled
// checks. The failed job keeps its own conclusion: only jobs still in flight are cancelled.
// PRD-782: a full board on a pull request or a manual run stops the same way, with no comment.
// PRD-901: a pull request into `main` is a release promotion, and one round is all a fix set may
// cost. It runs to its end and one comment names every red leg: 0.3.16 spent 22 boards, each
// showing one red, on the release that took 40.7 hours.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gh } from "./lib/gh.mjs";

// Aggregates only echo another job's failure; the watcher is not evidence of anything.
const ECHOES = new Set(["ci-required", "golden-path", "run-summary", "queue-watch"]);
const QUEUE_REF = /^(?:refs\/heads\/)?gh-readonly-queue\/[^/]+\/pr-(\d+)-[0-9a-f]{40}$/u;
const RED = new Set(["failure", "timed_out", "startup_failure"]);
// `continue-on-error` in native-platforms.yml: its red does not fail the board, so it stops nothing.
const NON_BLOCKING = /^native-platforms \/ iOS simulator/u;
// A called workflow reports its own verdict as a receipt job that only repeats a leg of that
// workflow. On a board that lists every red it would double every failure; it stays when it is the
// only red of its workflow, because then a missing or stale receipt is the failure.
const RECEIPT = /(?:Verify required integration receipts|Native required coverage receipt)$/u;

/** The pull request a queue ref names, or null. */
export function queuePullNumber(queueRef) {
  return QUEUE_REF.exec(queueRef ?? "")?.[1] ?? null;
}

/**
 * PRD-901: a pull request into `main` is the promotion board of a release. Cancelling it at its
 * first red hides the other reds behind a cancelled run, so it shows them all in one round. Every
 * other run keeps the first-red cancel: a fix on a feature branch pays for one leg, not a board.
 */
export function showsEveryRed(baseRef) {
  return baseRef === "main";
}

/**
 * The janitor's own list of environmental signatures (`FLAKE:` in ci-janitor.yml), so the watcher
 * and the retry can never disagree about what an infra failure is. Empty when it cannot be read,
 * which makes every red a real one.
 */
export function janitorSignatures(workflow) {
  return /^\s+FLAKE: (.+)$/mu.exec(workflow)?.[1]?.trim() ?? "";
}

/**
 * An infra failure leaves the run to the janitor, which reruns the failed jobs once and skips a
 * cancelled run: a job that ran no step (the runner died or never started), or a log carrying one
 * of the janitor's signatures (a runner shutdown, a lost runner, a known flake).
 */
export function isInfraFailure(job, log, signatures) {
  const ran = (job?.steps ?? []).some((step) => step?.conclusion && step.conclusion !== "skipped");
  if (!ran) return true;
  // An unread log proves nothing. A wrong stop costs more than a late one.
  if (log === "") return true;
  return signatures !== "" && new RegExp(signatures, "u").test(log);
}

/**
 * Every red job that is not an aggregate, in the order they concluded.
 *
 * `cancelled` counts on a promotion board only. A leg killed by `timeout-minutes` concludes
 * `cancelled` inside a run that concluded `failure` (ci.yml run 43858835585), so leaving it out
 * would let a board whose only red leg timed out report "none red". It cannot be counted on the
 * cancelling paths: a superseded run has cancelled legs and is not red.
 */
export function redJobs(jobs, includeCancelled = false) {
  const failed = (job) =>
    RED.has(job?.conclusion) || (includeCancelled && job?.conclusion === "cancelled");
  const candidates = jobs.filter((job) => failed(job) && !NON_BLOCKING.test(job?.name ?? ""));
  const legs = candidates.filter((job) => !ECHOES.has(job.name));
  // A promotion board lists every leg. When it has none, an aggregate is the cause — a standalone
  // `ci-required` failure is a missing or stale receipt, which no leg names.
  const red = includeCancelled && legs.length === 0 ? candidates : legs;
  // Only a board that lists every red needs this; a first-red cancel stops before the echo matters.
  const kept = includeCancelled
    ? red.filter(
        (job) =>
          !RECEIPT.test(job.name) ||
          !red.some(
            (other) => other !== job && other.name.startsWith(`${job.name.split(" / ")[0]} / `),
          ),
      )
    : red;
  kept.sort((a, b) => String(a.completed_at).localeCompare(String(b.completed_at)));
  return kept;
}

/** The earliest-completed red job that is not an aggregate, or null while nothing is red. */
export function firstRedJob(jobs, ignore = new Set()) {
  return redJobs(jobs).find((job) => !ignore.has(job?.id)) ?? null;
}

/** True once every job other than the watcher has finished. */
export function allFinished(jobs) {
  return jobs.every((job) => job?.name === "queue-watch" || job?.status === "completed");
}

export function commentBody({ job, runId, repository }) {
  const run = `https://github.com/${repository}/actions/runs/${runId}`;
  return [
    `The merge queue stopped on \`${job.name}\` (${job.conclusion}).`,
    "",
    `- First failing job: [${job.name}](${job.html_url ?? run})`,
    `- Merge-group run: [${runId}](${run})`,
    "",
    "Fix, push, re-enqueue.",
  ].join("\n");
}

/** One comment for a whole promotion round: every red leg, so one fix set answers all of them. */
export function promotionCommentBody({ jobs, runId, repository }) {
  const run = `https://github.com/${repository}/actions/runs/${runId}`;
  return [
    `This promotion board ended with ${String(jobs.length)} red ${jobs.length === 1 ? "leg" : "legs"}.`,
    "The board ran to its end, so this list is every leg of the round that did not pass.",
    "",
    ...jobs.map((job) => `- [\`${job.name}\`](${job.html_url ?? run}) (${job.conclusion})`),
    "",
    `Board: [${runId}](${run})`,
    "",
    "Fix them together, push once, and the next board carries the next fix set.",
  ].join("\n");
}

/**
 * gh 2.102 exits 1 on a log with terminal escape sequences unless told to allow them, and an older
 * gh rejects that flag. An empty read would turn every infrastructure failure into a real red.
 */
export function jobLog(repository, jobId) {
  const logs = `repos/${repository}/actions/jobs/${jobId}/logs`;
  for (const args of [
    ["api", "--allow-escape-sequences", logs],
    ["api", logs],
  ]) {
    try {
      return gh(args);
    } catch {
      // Try the next form. Both failing leaves no log to read.
    }
  }
  return "";
}

function runJobs(repository, runId) {
  const pages = JSON.parse(
    gh([
      "api",
      "--paginate",
      "--slurp",
      `repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=10`,
    ]),
  );
  return pages.flatMap((page) => page.jobs ?? []);
}

function sleep(seconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

/**
 * PRD-987: report a completed CI run's red legs on its pull request, with no runner held open while
 * the board runs. A promotion board (into `main`) names every red leg in one comment; a merge
 * queue run names its first red; a flake-only red is left to `ci-janitor.yml`'s retry. Runs when
 * the workflow_run completes, so the board is no longer cancelled at its first red.
 */
export function reportCompletedRun({
  repository,
  runId,
  baseRef,
  queueRef,
  pullNumber,
  signatures,
  jobs,
  readLog,
  comment,
  output = () => {},
}) {
  const red = redJobs(jobs, true);
  if (red.length === 0) {
    output(`completed run ${runId}: no red legs`);
    return { commented: false, red };
  }
  if (red.every((job) => isInfraFailure(job, readLog(job), signatures))) {
    output(`completed run ${runId}: every red leg is an infra failure: left to the janitor`);
    return { commented: false, red };
  }
  const promotion = showsEveryRed(baseRef) ? Number(pullNumber) || null : null;
  const number = promotion ?? queuePullNumber(queueRef);
  if (number === null) {
    output(`completed run ${runId}: ${String(red.length)} red leg(s), no pull request to tell`);
    return { commented: false, red };
  }
  const body =
    promotion !== null
      ? promotionCommentBody({ jobs: red, runId, repository })
      : commentBody({ job: red[0], runId, repository });
  comment(number, body);
  output(`completed run ${runId}: ${String(red.length)} red leg(s) named on #${String(number)}`);
  return { commented: true, number, red };
}

function reportMode() {
  const {
    GITHUB_REPOSITORY: repository,
    TN_CI_RUN_ID: runId,
    TN_CI_QUEUE_REF: queueRef,
    TN_CI_BASE_REF: baseRef,
    TN_CI_PULL_NUMBER: pullNumber,
  } = process.env;
  if (!repository || !runId) {
    console.error("CI_QUEUE_WATCH_INPUT: the repository or run id is missing");
    process.exit(2);
  }
  const signatures = janitorSignatures(
    readFileSync(new URL("../.github/workflows/ci-janitor.yml", import.meta.url), "utf8"),
  );
  try {
    reportCompletedRun({
      repository,
      runId,
      baseRef,
      queueRef,
      pullNumber,
      signatures,
      jobs: runJobs(repository, runId),
      readLog: (job) => jobLog(repository, job.id),
      comment: (number, body) =>
        gh(["api", `repos/${repository}/issues/${number}/comments`, "-f", `body=${body}`]),
      output: (line) => console.log(line),
    });
  } catch (error) {
    // A board that stayed red and told nobody is the failure this cannot hide.
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--report")) {
    reportMode();
    process.exit(0);
  }
  const {
    GITHUB_REPOSITORY: repository,
    GITHUB_RUN_ID: runId,
    TN_CI_QUEUE_REF,
    TN_CI_BASE_REF: baseRef,
    TN_CI_PULL_NUMBER: pullNumber,
  } = process.env;
  const number = queuePullNumber(TN_CI_QUEUE_REF);
  const promotion = showsEveryRed(baseRef) ? Number(pullNumber) || null : null;
  const interval = Number(process.env.TN_QUEUE_WATCH_SECONDS ?? 30);
  // Only a merge group has a queue ref, and only a promotion has a pull request to tell.
  if (
    (number === null && TN_CI_QUEUE_REF) ||
    (showsEveryRed(baseRef) && promotion === null) ||
    !repository ||
    !runId
  ) {
    console.error(
      "CI_QUEUE_WATCH_INPUT: the queue ref, base ref, pull number or run id is missing",
    );
    process.exit(2);
  }
  const signatures = janitorSignatures(
    readFileSync(new URL("../.github/workflows/ci-janitor.yml", import.meta.url), "utf8"),
  );
  if (promotion !== null) {
    // PRD-901: the round is the unit of a fix set, so wait for every leg and name them together.
    for (;;) {
      const jobs = runJobs(repository, runId);
      if (allFinished(jobs)) {
        const red = redJobs(jobs, true);
        if (red.length === 0) {
          console.log(`promotion board ${runId}: every leg concluded, none red`);
          break;
        }
        try {
          gh([
            "api",
            `repos/${repository}/issues/${promotion}/comments`,
            "-f",
            `body=${promotionCommentBody({ jobs: red, runId, repository })}`,
          ]);
        } catch (error) {
          // A board that stayed red and told nobody is the failure this cannot hide.
          console.error(error instanceof Error ? error.message : error);
          process.exit(1);
        }
        console.log(
          `promotion board ${runId}: ${String(red.length)} red leg(s) named on #${String(promotion)}`,
        );
        break;
      }
      sleep(interval);
    }
  } else {
    const infra = new Set();
    for (;;) {
      const jobs = runJobs(repository, runId);
      const red = firstRedJob(jobs, infra);
      if (red !== null && isInfraFailure(red, jobLog(repository, red.id), signatures)) {
        // The janitor reruns this job once; cancelling here would end the run as cancelled and skip it.
        console.log(`red job ${red.name} is an infra failure: left to the janitor`);
        infra.add(red.id);
      } else if (red !== null) {
        // The comment first: a cancel that fails must not hide the cause.
        if (number !== null) {
          gh([
            "api",
            `repos/${repository}/issues/${number}/comments`,
            "-f",
            `body=${commentBody({ job: red, runId, repository })}`,
          ]);
        }
        gh(["run", "cancel", runId, "--repo", repository]);
        console.log(`first red job ${red.name}: cancelled run ${runId}`);
        break;
      }
      if (allFinished(jobs)) break;
      sleep(interval);
    }
  }
}
