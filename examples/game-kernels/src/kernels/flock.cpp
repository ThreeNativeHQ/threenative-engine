// A flock on a uniform grid. `src/flock.ts` is the same algorithm in TypeScript, the control arm.
#include <tn_kernel.h>
#include <algorithm>
#include <cmath>

constexpr int MAX_AGENTS = 16384;
constexpr int MAX_CELLS = 65536;
constexpr float CELL = 2.0f;

TN_BUFFER(float, agents, 4 * MAX_AGENTS)     // x, z, vx, vz
TN_BUFFER(float, matrices, 16 * MAX_AGENTS)  // column-major, ready for instanceMatrix

static int start[MAX_CELLS + 1];
static int order[MAX_AGENTS];
static int cellOf[MAX_AGENTS];
static float steer[2 * MAX_AGENTS];

TN_EXPORT(void, tick)(int count, float side, float dt) {
  const int columns = std::min(256, std::max(1, static_cast<int>(side / CELL)));
  const float scale = columns / side;
  std::fill(start, start + columns * columns + 1, 0);
  for (int i = 0; i < count; i++) {
    const int cx = std::clamp(static_cast<int>(agents[i * 4] * scale), 0, columns - 1);
    const int cz = std::clamp(static_cast<int>(agents[i * 4 + 1] * scale), 0, columns - 1);
    cellOf[i] = cz * columns + cx;
    start[cellOf[i] + 1]++;
  }
  for (int c = 0; c < columns * columns; c++) start[c + 1] += start[c];
  // Filling from the back leaves start[c] at the first agent of cell c.
  for (int i = count - 1; i >= 0; i--) order[--start[cellOf[i] + 1]] = i;

  for (int i = 0; i < count; i++) {
    const float x = agents[i * 4], z = agents[i * 4 + 1];
    const int cx = cellOf[i] % columns, cz = cellOf[i] / columns;
    float apartX = 0, apartZ = 0, meanVx = 0, meanVz = 0, meanX = 0, meanZ = 0, near = 0;
    for (int gz = std::max(0, cz - 1); gz <= std::min(columns - 1, cz + 1); gz++) {
      for (int gx = std::max(0, cx - 1); gx <= std::min(columns - 1, cx + 1); gx++) {
        const int cell = gz * columns + gx;
        const int end = cell + 1 == columns * columns ? count : start[cell + 2];
        for (int k = start[cell + 1]; k < end; k++) {
          const int j = order[k];
          if (j == i) continue;
          const float dx = x - agents[j * 4], dz = z - agents[j * 4 + 1];
          const float d2 = dx * dx + dz * dz;
          if (d2 > CELL * CELL || d2 == 0) continue;
          apartX += dx / d2;
          apartZ += dz / d2;
          meanX += agents[j * 4];
          meanZ += agents[j * 4 + 1];
          meanVx += agents[j * 4 + 2];
          meanVz += agents[j * 4 + 3];
          near++;
        }
      }
    }
    float ax = apartX * 2, az = apartZ * 2;
    if (near > 0) {
      ax += (meanVx / near - agents[i * 4 + 2]) * 1.5f + (meanX / near - x) * 0.6f;
      az += (meanVz / near - agents[i * 4 + 3]) * 1.5f + (meanZ / near - z) * 0.6f;
    }
    steer[i * 2] = ax;
    steer[i * 2 + 1] = az;
  }

  for (int i = 0; i < count; i++) {
    float vx = agents[i * 4 + 2] + steer[i * 2] * dt, vz = agents[i * 4 + 3] + steer[i * 2 + 1] * dt;
    const float speed = std::max(1e-6f, std::sqrt(vx * vx + vz * vz));
    const float wanted = std::clamp(speed, 2.0f, 5.0f) / speed;
    vx *= wanted;
    vz *= wanted;
    float x = agents[i * 4] + vx * dt, z = agents[i * 4 + 1] + vz * dt;
    if (x < 0 || x > side) vx = x < 0 ? std::fabs(vx) : -std::fabs(vx);
    if (z < 0 || z > side) vz = z < 0 ? std::fabs(vz) : -std::fabs(vz);
    x = std::clamp(x, 0.0f, side);
    z = std::clamp(z, 0.0f, side);
    agents[i * 4] = x;
    agents[i * 4 + 1] = z;
    agents[i * 4 + 2] = vx;
    agents[i * 4 + 3] = vz;
    const float inverse = 1 / std::sqrt(vx * vx + vz * vz), sx = vx * inverse, sz = vz * inverse;
    float* m = matrices + i * 16;
    m[0] = sz, m[1] = 0, m[2] = -sx, m[3] = 0;
    m[4] = 0, m[5] = 1, m[6] = 0, m[7] = 0;
    m[8] = sx, m[9] = 0, m[10] = sz, m[11] = 0;
    m[12] = x - side / 2, m[13] = 0, m[14] = z - side / 2, m[15] = 1;
  }
}
