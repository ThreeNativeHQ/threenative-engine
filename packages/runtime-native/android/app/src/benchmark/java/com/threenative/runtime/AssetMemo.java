package com.threenative.runtime;

import android.content.Intent;

/**
 * Benchmark-only trailing launch argument (PRD-991). The restart arm of the cold-start comparison
 * launches with `TN_ASSET_MEMO=0` to bypass the persisted derived-asset store. Only the benchmark
 * build type compiles this class; standard and release variants compile `src/standard/java`.
 */
final class AssetMemo {
    private AssetMemo() {}

    static String value(Intent intent) {
        String memo = intent.getStringExtra("TN_ASSET_MEMO");
        return memo == null ? "" : memo;
    }
}
