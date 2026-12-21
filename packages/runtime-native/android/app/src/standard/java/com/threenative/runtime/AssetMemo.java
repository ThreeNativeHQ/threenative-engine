package com.threenative.runtime;

import android.content.Intent;

/**
 * Standard and release variants' trailing launch argument. It is always empty so the exported
 * launcher ignores the memo bypass intent extra; the benchmark build type compiles its own
 * `AssetMemo` from `src/benchmark/java` (PRD-991).
 */
final class AssetMemo {
    private AssetMemo() {}

    static String value(Intent intent) {
        return "";
    }
}
