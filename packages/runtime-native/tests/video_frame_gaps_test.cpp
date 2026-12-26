// PRD-1032: an MP4 is encoded at a fixed rate, so a picture that stands for several frames must fill them all.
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
    video::holdPictures(dir, {1, 3, 2, 2});
    std::string played;
    int number = 1;
    for (; fs::exists(video::frameFile(dir, number)); ++number) {
        std::ifstream file(video::frameFile(dir, number));
        played.append(std::istreambuf_iterator<char>(file), {});
    }
    fs::remove_all(dir);
    if (played != "abbbccdd") {
        std::cerr << "FAIL expected abbbccdd, got " << played << "\n";
        return 1;
    }
    std::cout << "PASS video_frame_gaps\n";
    return 0;
}
