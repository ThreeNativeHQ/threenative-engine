// Linux services for the scriptw player. All FFI entry points run on the game thread.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/openat2.h>
#include <math.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <time.h>
#include <unistd.h>

double playerClock(void) {
    struct timespec now;
    if (clock_gettime(CLOCK_MONOTONIC, &now) != 0)
        return NAN;
    return now.tv_sec + 1e-9 * now.tv_nsec;
}

bool playerInput(const uint8_t* key, size_t length) {
    if (!length)
        return false;
    const char* keys = getenv("TN_PLAYER_KEYS");
    while (keys && *keys) {
        size_t size = strcspn(keys, ",");
        if (length == size && !memcmp(keys, key, size))
            return true;
        keys += size;
        if (*keys)
            ++keys;
    }
    return false;
}

typedef struct {
    pthread_t worker;
    char* path;
    uint8_t* bytes;
    int32_t count;
} Asset;

static void* loadAsset(void* request) {
    Asset* asset = request;
    const char* root = getenv("TN_PLAYER_ASSETS");
    int dir = root ? open(root, O_PATH | O_DIRECTORY | O_CLOEXEC) : -1;
    struct open_how how = {.flags = O_RDONLY | O_CLOEXEC | O_NONBLOCK,
                           .resolve = RESOLVE_BENEATH | RESOLVE_NO_MAGICLINKS};
    int file = dir < 0 ? -1 : syscall(SYS_openat2, dir, asset->path, &how, sizeof(how));
    free(asset->path);
    if (dir >= 0)
        close(dir);
    if (file < 0)
        return NULL;
    struct stat st;
    if (!fstat(file, &st) && S_ISREG(st.st_mode) && st.st_size > 0 && st.st_size <= INT32_MAX) {
        asset->bytes = malloc(st.st_size);
        int32_t readCount = 0;
        while (asset->bytes && readCount < st.st_size) {
            ssize_t size = read(file, asset->bytes + readCount, st.st_size - readCount);
            if (size < 0 && errno == EINTR)
                continue;
            if (size <= 0)
                break;
            readCount += size;
        }
        if (readCount == st.st_size)
            asset->count = readCount;
    }
    close(file);
    return NULL;
}

Asset* playerLoad(const uint8_t* path, size_t length) {
    if (!length || path[0] == '/' || memchr(path, 0, length)) return NULL;
    Asset* asset = calloc(1, sizeof(Asset));
    if (!asset) return NULL;
    asset->path = strndup((const char*)path, length);
    if (!asset->path || pthread_create(&asset->worker, NULL, loadAsset, asset)) {
        free(asset->path);
        free(asset);
        return NULL;
    }
    return asset;
}

// Joining publishes the byte count. A failed load is consumed here, a successful one by playerCopy.
int32_t playerPoll(Asset* asset) {
    int status = pthread_tryjoin_np(asset->worker, NULL);
    if (status == EBUSY) return 0;
    if (status) return -1;
    if (asset->count) return asset->count;
    free(asset->bytes);
    free(asset);
    return -1;
}

bool playerCopy(Asset* asset, uint8_t* out, size_t length) {
    bool ok = length == (size_t)asset->count;
    if (ok) memcpy(out, asset->bytes, length);
    free(asset->bytes);
    free(asset);
    return ok;
}
