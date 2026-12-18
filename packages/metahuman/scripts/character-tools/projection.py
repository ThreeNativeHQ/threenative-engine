# Adapted from Humanoit (MIT; see THIRD_PARTY_NOTICES.md).
"""Shared deterministic projection for the rig and DNA converters."""
import numpy as np


def projection_product(region, basis):
    """Reproduce the pinned table's float32 reduction order on any BLAS.

    The original table uses a single rounding per multiply-add. In small
    regions the bottom-right partial four-by-four tile uses two accumulators,
    with an odd leading term folded into the first. Even a one-bit change
    here invalidates the compressed table's digest. Evaluate products in
    float64 and round each accumulation back to float32 explicitly.
    """
    rows, columns = len(region), basis.shape[1]
    product = np.zeros((rows, columns), np.float32)
    tail_rows, tail_columns = rows % 4, columns % 4
    split = region.size < 2048 and tail_rows and tail_columns
    if split:
        tail = np.zeros((2, tail_rows, tail_columns), np.float32)
    for i, row in enumerate(basis):
        term = np.multiply(region[:, i, None], row, dtype=np.float64)
        product[:] = product + term
        if split:
            lane = (len(basis) - i) % 2 if i else 0
            tail[lane] = tail[lane] + term[-tail_rows:, -tail_columns:]
    if split:
        product[-tail_rows:, -tail_columns:] = tail[0] + tail[1]
    return product
