# ThreeNative engine telemetry on Cloudflare

**Audit date:** December 1, 2026

**Result:** ✅ Cloudflare is receiving and storing ThreeNative dev-run fault reports. ⚠️ This collector covers `TN_*` warnings and errors emitted during development. Hard native process crashes and production builds are outside its coverage.

## Live storage and ingestion

The deployed `threenative-site` Worker has a `TELEMETRY` binding to the `tn_engine_events` dataset. The Cloudflare SQL API returned recent records and the original `TN_PRD905_LIVE` verification event from November 23. The newest record in the main audit query arrived on December 1 at 23:21:44 UTC (3:21:44 p.m. Vancouver time). [Cloudflare Analytics Engine dashboard](https://dash.cloudflare.com/c5dbf25d94692c78b79a8403959f8e54/workers/analytics-engine) · [Original telemetry rollout](../PRDs/done/PRD-905-engine-telemetry-reports-tn-errors-to-cloudflare.md)

| Check | Observed result |
| --- | --- |
| Cross-origin `OPTIONS /api/telemetry` from a localhost origin | HTTP `204` with `Access-Control-Allow-Origin: *`, `POST, OPTIONS`, and `Content-Type` allowed |
| Malformed `POST /api/telemetry` with body `{}` | HTTP `400` |
| Stored row format | All 1,004 rows returned by the 24-hour query had all nine fields populated, a code matching `index1`, and `double1 = 1` |

The audit used existing records to verify writes. No new valid synthetic event was submitted. The nine stored fields are code, severity, scrubbed message, game, engine version, platform, renderer backend, launch mode, and session ID.

## Events in the last 24 hours

The main queries ran around 23:22 UTC on December 1. All events in this window came from web dev runs. Cloudflare returned 1,004 sampled rows representing an estimated 1,095 events. The estimates below use `SUM(_sample_interval)`. [Cloudflare sampling guidance](https://developers.cloudflare.com/analytics/analytics-engine/sampling/)

| Severity | Rows returned | Estimated events |
| --- | ---: | ---: |
| Error | 506 | 520 |
| Warning | 498 | 575 |
| **Total** | **1,004** | **1,095** |

| Most frequent error codes | Estimated events |
| --- | ---: |
| `TN_SCENE_LOAD_FAILED` | 133 |
| `TN_RENDERER` | 123 |
| `TN_START_FAILED` | 113 |
| `TN_WASM_RENDERER_LOST` | 43 |
| `TN_WASM_DEVICE_ERROR` | 40 |

The broader query found older Windows and Linux dev records. The latest Windows record was on November 26 UTC and the latest Linux record was on November 23 UTC. The last record marked `prod` was logged on November 27 at 01:21:15 UTC from engine `0.3.24`. The query returned zero Android or iOS records.

## Crash coverage

- **Dev runtime faults.** The reporter captures `TN_*` codes from console warnings, console errors, and uncaught errors or rejections where the runtime supports those events. One failing session can emit several codes. Calculating a crash rate would also require a count of total launches. [Engine reporter](../../packages/core/src/telemetry.ts)
- **Production builds.** The current engine disables the reporter on production launches as specified by the dev-only telemetry policy. [Dev Dashboard telemetry policy](../PRDs/done/PRD-918-dev-dashboard-studio-theme-settings-and-telemetry.md)
- **Native process crashes.** The default desktop player lacks the network transport the reporter requires. The native signal handler writes to stderr where installed, and Android leaves crash reporting to the OS. This audit did not launch or crash a native build. [Desktop player](../../packages/runtime-native/src/engine/player/core-host.mjs) · [Native crash handlers](../../packages/runtime-native/src/platform/crash_handlers.cpp)

## Rerun the 24-hour check

Run this read-only query against the [Cloudflare Analytics Engine SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/). It uses the 24 hours preceding execution.

```sql
SELECT
  blob6 AS platform,
  blob8 AS mode,
  blob2 AS severity,
  COUNT() AS rows_returned,
  SUM(_sample_interval) AS estimated_events,
  MAX(timestamp) AS latest_utc
FROM tn_engine_events
WHERE timestamp > NOW() - INTERVAL '1' DAY
GROUP BY platform, mode, severity
ORDER BY estimated_events DESC
```
