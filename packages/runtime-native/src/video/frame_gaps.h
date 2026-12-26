#pragma once

#include <cstddef>
#include <cstdio>
#include <filesystem>
#include <string>
#include <vector>

namespace mystral::video {

inline std::filesystem::path frameFile(const std::filesystem::path& dir, int number) {
    char name[32];
    snprintf(name, sizeof(name), "frame_%04d.webp", number);
    return dir / name;
}

/**
 * `dir` holds the pictures of a recording as frame_0001.webp and on. One picture can stand for several frames:
 * the WebP encoder joins equal ones, and a dropped frame shows the picture before it. An encoder that reads
 * the files at a fixed rate would play them too fast, so this repeats picture N for `lengths[N]` frames.
 */
inline void holdPictures(const std::filesystem::path& dir, const std::vector<int>& lengths) {
    int end = 0;
    for (const int length : lengths) end += length;
    // From the last to the first: a picture only moves to a higher place, so none is overwritten.
    for (size_t index = lengths.size(); index-- > 0;) {
        const int start = end - lengths[index] + 1;
        const auto picture = frameFile(dir, start);
        if (start != int(index) + 1) std::filesystem::rename(frameFile(dir, int(index) + 1), picture);
        for (int copy = start + 1; copy <= end; ++copy)
            std::filesystem::copy_file(picture, frameFile(dir, copy), std::filesystem::copy_options::overwrite_existing);
        end = start - 1;
    }
}

}  // namespace mystral::video
