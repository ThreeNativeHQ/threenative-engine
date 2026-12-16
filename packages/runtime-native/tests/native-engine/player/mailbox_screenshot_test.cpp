// The playtest and conformance runners read a screenshot as soon as its path exists, so the player
// must replace the destination whole, never write into it. A full desktop parity run read a capture
// mid-write ("capture is not a readable PNG"); the same row passed alone.
//
// The test hard-links a second name to the destination before the answer. Writing in place
// truncates and rewrites that shared inode, so the second name changes. A temporary file renamed over
// the destination gives the destination a new inode and leaves the second name as it was.

#include "engine/player/mailbox.h"

#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

namespace fs = std::filesystem;

namespace {

int failures = 0;

void require(bool condition, const char* what) {
    if (condition) return;
    ++failures;
    std::fprintf(stderr, "FAILED: %s\n", what);
}

std::string readAll(const fs::path& path) {
    std::ifstream input(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

void writeAll(const fs::path& path, const std::string& payload) {
    std::ofstream output(path, std::ios::binary | std::ios::trunc);
    output << payload;
}

int screenshotReplacesDestination() {
    std::error_code ignored;
    // A clock stamp keeps two concurrent runs of this binary out of each other's folder.
    const fs::path root = fs::temp_directory_path() /
                          ("tn-mailbox-screenshot-test-" +
                           std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    fs::remove_all(root, ignored);
    fs::create_directories(root);
    const fs::path destination = root / "capture.png";
    const fs::path alias = root / "alias.png";
    const std::string sentinel = "an earlier capture";
    writeAll(destination, sentinel);
    fs::create_hard_link(destination, alias);

    writeAll(root / "tn-playtest-screenshot-request.txt", destination.string());
    tn::engine::player::Mailbox mailbox(root.string());
    require(mailbox.screenshotRequested(), "the mailbox picks up the screenshot request");

    const uint32_t width = 4;
    const uint32_t height = 2;
    std::vector<uint8_t> frame(static_cast<std::size_t>(width) * height * 4, 200);
    require(mailbox.answerScreenshot(frame, width, height), "the mailbox answers the request");

    const std::string written = readAll(destination);
    require(written.size() > 8 && std::memcmp(written.data(), "\x89PNG", 4) == 0,
            "the destination holds a PNG");
    require(readAll(alias) == sentinel, "the destination is replaced whole, not rewritten in place");
    require(!fs::exists(destination.string() + ".tmp", ignored), "no temporary file remains");

    fs::remove_all(root, ignored);
    if (failures == 0) std::printf("mailbox_screenshot: ok\n");
    return failures == 0 ? 0 : 1;
}

}  // namespace

int main(int argc, char** argv) {
    const char* test = argc > 1 ? argv[1] : "screenshot_replaces_destination";
    if (std::strcmp(test, "screenshot_replaces_destination") == 0) return screenshotReplacesDestination();
    std::fprintf(stderr, "unknown test case: %s\n", test);
    return 1;
}
