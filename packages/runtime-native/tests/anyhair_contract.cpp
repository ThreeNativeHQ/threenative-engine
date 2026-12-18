#include "tn_anyhair.h"

#include <cstdlib>
#include <cstring>
#include <iostream>
#include <iterator>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

int main() {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  std::vector<uint8_t> request(std::istreambuf_iterator<char>(std::cin), {});
  auto *result = tn_anyhair_solve(request.data(), static_cast<uint32_t>(request.size()), 1);
  if (!result) {
    std::cerr << tn_anyhair_error() << '\n';
    return 1;
  }
  uint32_t size;
  std::memcpy(&size, result, sizeof(size));
  std::cout.write(reinterpret_cast<const char *>(result), size);
  std::free(result);
  return std::cout ? 0 : 1;
}
