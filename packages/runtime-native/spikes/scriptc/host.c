// Linux services for the scriptw player. All FFI entry points run on the game thread.
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/openat2.h>
#include <math.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdio.h>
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

int32_t playerDebugFlag(const uint8_t* key, size_t length) {
    if (length <= 9 || memcmp(key, "TN_DEBUG_", 9) || memchr(key, 0, length) || memchr(key, '=', length))
        return -1;
    char* name = strndup((const char*)key, length);
    if (!name) return -1;
    const char* value = getenv(name);
    free(name);
    return value && *value && strcmp(value, "0") && strcmp(value, "false");
}

static int32_t copyOption(const char* value, uint8_t* out, size_t length) {
    size_t size = value ? strlen(value) : 0;
    if (size > INT32_MAX) return -1;
    if (size && length == size) memcpy(out, value, size);
    return (int32_t)size;
}

int32_t playerInput(uint8_t* out, size_t length) {
    return copyOption(getenv("TN_PLAYER_KEYS"), out, length);
}

// Lockstep driver (Midway UI replay): one command line from the harness per call. The harness reads the
// state it asked for before it answers, so the pipe is flushed before the player blocks.
int32_t playerDriverLine(uint8_t* out, size_t length) {
    static char line[8192];
    fflush(stdout);
    if (!fgets(line, sizeof line, stdin)) return -1;
    size_t size = strlen(line);
    while (size && (line[size - 1] == '\n' || line[size - 1] == '\r')) size--;
    if (size > length) return -2;
    memcpy(out, line, size);
    return (int32_t)size;
}

int32_t playerLaunchOption(uint32_t which, uint8_t* out, size_t length) {
    const char* value = getenv(which == 0 ? "TN_PLAYER_FRAMES" :
                               which == 1 ? "TN_PLAYER_CHECKPOINTS" :
                               which == 2 ? "TN_PLAYER_WARMUP" :
                               which == 3 ? "TN_PLAYER_WAIT_STATE" :
                               which == 4 ? "TN_PLAYER_CLOCK" :
                               which == 5 ? "TN_PLAYER_SAMPLE_RESOURCES" :
                               which == 6 ? "TN_PLAYER_DRIVER" : "TN_PLAYER_COUNTED_STARTUP");
    if (value && !*value) return -1;
    return copyOption(value, out, length);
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
    if (file < 0 && dir >= 0 && strncmp(asset->path, "public/", 7) != 0) {
        char* fallback = malloc(strlen(asset->path) + 8);
        if (fallback) {
            sprintf(fallback, "public/%s", asset->path);
            file = syscall(SYS_openat2, dir, fallback, &how, sizeof(how));
            free(fallback);
        }
    }
    // A source-relative URL (Vite's new URL('../assets/x', import.meta.url)) names the source file; the
    // packaged cook stages it under its asset name x.
    if (file < 0 && dir >= 0 && strncmp(asset->path, "assets/", 7) == 0)
        file = syscall(SYS_openat2, dir, asset->path + 7, &how, sizeof(how));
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

double playerNumericOption(const uint8_t* key,size_t length) {
 const char* name = length==4 && !memcmp(key,"load",4) ? "TN_DEBUG_LOAD" :
                    length==8 && !memcmp(key,"freezeAt",8) ? "TN_DEBUG_FREEZE_AT" : NULL;
 const char* s = name ? getenv(name):NULL;
 if(!s)return NAN;
 char* end=NULL;
 double value=strtod(s,&end);
 return s != end && *end=='\0' && isfinite(value) ? value : INFINITY;
}
