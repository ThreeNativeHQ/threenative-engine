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
 * `dir` holds the recorded pictures as frame_0001.webp and on, without the dropped ones. An encoder that
 * reads them at a fixed rate would play the video too fast. This gives each picture the place of its frame
 * number and fills the places of the dropped ones with the picture before them.
 */
inline void fillFrameGaps(const std::filesystem::path& dir, const std::vector<int>& numbers) {
    const auto place = [&](size_t index) { return numbers[index] - numbers.front() + 1; };
    // From the last to the first: a picture only moves to a higher place, so none is overwritten.
    for (size_t index = numbers.size(); index-- > 1;) {
        const int to = place(index);
        std::filesystem::rename(frameFile(dir, int(index) + 1), frameFile(dir, to));
    }
    for (size_t index = 1; index < numbers.size(); ++index)
        for (int gap = place(index - 1) + 1; gap < place(index); ++gap)
            std::filesystem::copy_file(frameFile(dir, place(index - 1)), frameFile(dir, gap),
                                       std::filesystem::copy_options::overwrite_existing);
}

}  // namespace mystral::video
