// PRD-1032: an MP4 is encoded at a fixed rate, so the pictures a slow recorder dropped must keep their time.
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>

#include "../src/video/frame_gaps.h"

int main() {
    namespace fs = std::filesystem;
    namespace video = mystral::video;
    const fs::path dir = fs::temp_directory_path() / "tn-video-frame-gaps-test";
    fs::remove_all(dir);
    fs::create_directories(dir);
    const std::string pictures = "abcd";
    for (int index = 0; index < 4; ++index) std::ofstream(video::frameFile(dir, index + 1)) << pictures[size_t(index)];
    // Recording started at frame 3, and frames 5, 6 and 8 were dropped.
    video::fillFrameGaps(dir, {3, 4, 7, 9});
    std::string played;
    int number = 1;
    for (; fs::exists(video::frameFile(dir, number)); ++number) {
        std::ifstream file(video::frameFile(dir, number));
        played.append(std::istreambuf_iterator<char>(file), {});
    }
    fs::remove_all(dir);
    if (played != "abbbccd") {
        std::cerr << "FAIL expected abbbccd, got " << played << "\n";
        return 1;
    }
    std::cout << "PASS video_frame_gaps\n";
    return 0;
}
