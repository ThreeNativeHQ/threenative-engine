#include "dna_interchange.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <set>
#include <string>
#include <vector>

namespace mystral::metahuman {
namespace {

constexpr auto dnaFormat = "TN_MH_DNA_FORMAT";
constexpr auto stateFormat = "TN_MH_STATE_FORMAT";

struct Invalid {
  const char *code;
};

void require(bool condition, const char *code) {
  if (!condition) throw Invalid{code};
}

struct Reader {
  const uint8_t *data;
  size_t left;
  const char *code;
  bool little = false;

  const uint8_t *take(size_t count) {
    require(count <= left, code);
    const auto *value = data;
    data += count;
    left -= count;
    return value;
  }

  uint32_t integer(unsigned width = 4) {
    const auto *bytes = take(width);
    uint32_t value = 0;
    for (unsigned i = 0; i < width; ++i)
      value = (value << 8) | bytes[little ? width - 1 - i : i];
    return value;
  }

  uint32_t bounded(uint32_t maximum) {
    const auto value = integer();
    require(value <= maximum, code);
    return value;
  }

  double number(double limit) {
    const auto bits = integer();
    float value;
    std::memcpy(&value, &bits, sizeof(value));
    require(std::abs(static_cast<double>(value)) <= limit, code);
    return value;
  }

  void numbers(size_t count, double limit) {
    require(count <= left / 4, code);
    for (size_t i = 0; i < count; ++i) number(limit);
  }

  bool flag() {
    const auto value = integer(1);
    require(value <= 1, code);
    return value == 1;
  }

  std::string_view text(uint32_t limit) {
    const auto count = bounded(limit);
    const auto *bytes = take(count);
    size_t i = count >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf ? 3 : 0;
    const auto start = i;
    while (i < count) {
      const uint8_t lead = bytes[i++];
      if (lead < 0x80) continue;
      require(lead >= 0xc2 && lead <= 0xf4, code);
      unsigned continuation = lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3;
      uint32_t point = lead & (0x7f >> (continuation + 1));
      const uint32_t minimum = continuation == 1 ? 0x80 : continuation == 2 ? 0x800 : 0x10000;
      require(count - i >= continuation, code);
      while (continuation--) {
        const auto byte = bytes[i++];
        require((byte & 0xc0) == 0x80, code);
        point = (point << 6) | (byte & 0x3f);
      }
      require(point >= minimum && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff), code);
    }
    return {reinterpret_cast<const char *>(bytes + start), count - start};
  }

  void expect(uint32_t value, unsigned width = 4) { require(integer(width) == value, code); }
  void done() { require(left == 0, code); }

  void xyz(uint32_t count, double limit) {
    for (int axis = 0; axis < 3; ++axis) {
      expect(count);
      numbers(count, limit);
    }
  }

  size_t matrixSize(uint32_t rows, uint32_t cols, bool optional = false) {
    const auto height = integer(), width = integer();
    require(height == rows && (width == cols || (optional && width == 0)),
            "TN_MH_STATE_DIMENSION");
    return size_t(height) * width;
  }

  void matrix(uint32_t rows, uint32_t cols, double limit = 1000, bool optional = false) {
    numbers(matrixSize(rows, cols, optional), limit);
  }
};

void stateBody(Reader r) {
  r.expect(0x8c3b5f5e);
  const auto version = r.integer();
  require((version == 14 || version == 15) && r.text(256) == "0.5.0", r.code);
  r.matrix(580, 1, 499);
  const auto targets = r.bounded(30);
  r.expect(0);
  std::set<std::string_view> names;
  for (uint32_t i = 0; i < targets; ++i) {
    const auto name = r.text(256);
    r.number(1000);
    require(!name.empty() && name.size() <= 96 && names.insert(name).second, r.code);
    require(name.find_first_not_of(
                "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_ /()'-")
                == std::string_view::npos, r.code);
  }
  r.matrix(3, 54412);
  r.matrix(3, 342);
  r.matrix(3, 54412, 1000, true);
  r.matrix(3, 54412);
  r.matrix(3, 342);
  r.matrix(3, 3 * 342, 3);
  const auto delta = r.number(10);
  r.flag();
  const auto locks = r.bounded(580);
  for (uint32_t i = 0; i < locks; ++i) r.bounded(579);
  r.number(10);
  if (r.flag()) r.matrix(1397, 1);
  const auto scale = r.number(10);
  if (version == 15) r.flag();
  const auto type = r.integer(1);
  require(delta >= 0 && scale > .05 && type <= 18, r.code);
  r.done();
}

void stateFace(Reader r) {
  constexpr std::array<std::array<uint32_t, 2>, 22> patches{{
      {38,1817}, {54,1915}, {53,1915}, {50,1200}, {41,1934}, {54,2098}, {53,2098},
      {45,3360}, {44,3360}, {56,2123}, {56,2123}, {82,2529}, {82,2529}, {69,4961},
      {40,879}, {40,879}, {75,11300}, {46,1315}, {52,1741}, {64,3191}, {52,1225}, {52,1225},
  }};
  r.expect(0x8c3b5f6e);
  const auto version = r.integer();
  require((version == 2 || version == 3) && r.text(256) == "xB32EJPg", r.code);
  r.expect(patches.size());
  for (const auto &patch : patches) {
    const auto scale = r.number(50);
    r.matrix(3, 1);
    r.matrixSize(4, 1);
    double norm2 = 0;
    for (int k = 0; k < 4; ++k) {
      const auto value = r.number(2);
      norm2 += value * value;
    }
    require(scale > .01 && std::abs(std::sqrt(norm2) - 1) < .001, r.code);
    r.matrix(patch[0], 1);
    r.matrix(3, patch[1], 1000, true);
  }
  r.matrix(3, 30705);
  const auto count = r.bounded(24049);
  std::vector<bool> markers(24049);
  for (uint32_t i = 0; i < count; ++i) {
    const auto index = r.bounded(24048);
    require(!markers[index], r.code);
    markers[index] = true;
  }
  r.number(10);
  r.flag();
  if (version == 3) r.flag();
  require(r.integer(1) < 2, r.code);
  const auto normals = r.integer();
  require(normals == 0 || normals == 73823, r.code);
  r.numbers(3 * normals, 2);
  r.expect(normals ? 4 : 0);
  if (normals) {
    for (const auto vertices : {54412, 13575, 4597, 1239}) r.expect(vertices);
  }
  r.done();
}

struct Layer {
  std::string_view name;
  uint32_t revision, offset, size;
};

uint32_t descriptor(Reader r) {
  r.text(4096);
  r.take(6);
  const auto count = r.bounded(256);
  std::set<std::string_view> metadata;
  for (uint32_t i = 0; i < count; ++i) {
    require(metadata.insert(r.text(1024)).second, r.code);
    r.text(1024 * 1024);
  }
  for (const auto field : {0, 0, 0, 2, 4}) r.expect(field, 2);
  const auto lods = r.integer(2);
  require(lods == 4 || lods == 8, r.code);
  r.expect(0, 2);
  r.text(1024);
  r.text(1024);
  r.done();
  return lods;
}

uint32_t definition(Reader r, uint32_t lods) {
  for (int mapping = 0; mapping < 4; ++mapping) {
    const auto count = r.bounded(8);
    std::array<uint32_t, 8> ids{};
    for (uint32_t i = 0; i < count; ++i) ids[i] = r.integer(2);
    const auto rows = r.bounded(8);
    if (mapping == 0 || mapping == 3) {
      require(count == lods, r.code);
      for (uint32_t i = 0; i < count; ++i) require(ids[i] < rows, r.code);
    }
    for (uint32_t j = 0; j < rows; ++j) r.take(2 * r.bounded(4096));
  }
  const uint32_t joints = lods == 8 ? 870 : 342;
  uint32_t meshes = 0;
  for (int list = 0; list < 6; ++list) {
    const auto strings = r.bounded(4096);
    if (list == 2) require(strings == joints, r.code);
    if (list == 5) meshes = strings;
    for (uint32_t i = 0; i < strings; ++i) r.text(1024);
  }
  r.expect(0);
  r.expect(0);
  r.expect(joints);
  r.integer(2); // Root is self-parented or represented by a sentinel.
  for (uint32_t i = 1; i < joints; ++i) require(r.integer(2) < i, r.code);
  r.xyz(joints, 10000);
  r.xyz(joints, 10000);
  r.done();
  return meshes;
}

void geometry(Reader r, uint32_t lods, uint32_t meshes) {
  const auto count = lods == 4 ? 4 : meshes;
  r.expect(count);
  for (uint32_t i = 0; i < count; ++i) {
    const auto length = r.integer();
    Reader part{r.take(length), length, r.code};
    const auto points = part.bounded(60000);
    require(points > 0, r.code);
    part.numbers(points, lods == 4 ? 1000 : 2000);
    for (int axis = 1; axis < 3; ++axis) {
      part.expect(points);
      part.numbers(points, lods == 4 ? 1000 : 2000);
    }
  }
  r.done();
}

void dna(const uint8_t *bytes, size_t length) {
  require(length > 0 && length <= 32 * 1024 * 1024, "TN_MH_DNA_LIMIT");
  Reader r{bytes, length, dnaFormat};
  require(std::memcmp(r.take(3), "DNA", 3) == 0, r.code);
  r.expect(2, 2);
  r.expect(5, 2);
  const auto count = r.bounded(32);
  require(count >= 4, r.code);
  std::vector<Layer> layers;
  layers.reserve(count);
  for (uint32_t i = 0; i < count; ++i) {
    const std::string_view key{reinterpret_cast<const char *>(r.take(4)), 4};
    const auto revision = r.integer(), offset = r.integer(), size = r.integer();
    require(key.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789") == std::string_view::npos
            && std::none_of(layers.begin(), layers.end(), [&](auto l) { return l.name == key; }), r.code);
    require(offset >= 11 + 16 * count && offset <= length && size <= length - offset,
            "TN_MH_DNA_OFFSET");
    layers.push_back({key, revision, offset, size});
  }
  std::stable_sort(layers.begin(), layers.end(), [](auto a, auto b) { return a.offset < b.offset; });
  for (size_t i = 1; i < layers.size(); ++i)
    require(layers[i - 1].offset + layers[i - 1].size <= layers[i].offset, "TN_MH_DNA_OFFSET");

  auto layer = [&](std::string_view name) {
    const auto match = std::find_if(layers.begin(), layers.end(), [&](auto l) { return l.name == name; });
    require(match != layers.end() && match->revision == 0x10001, "TN_MH_DNA_LAYER");
    return Reader{bytes + match->offset, match->size, dnaFormat};
  };
  const auto desc = layer("desc"), defn = layer("defn"), geom = layer("geom");
  layer("bhvr");
  const auto lods = descriptor(desc);
  geometry(geom, lods, definition(defn, lods));
}

} // namespace

const char *validateInterchange(const uint8_t *bytes, size_t length, std::string_view kind) {
  try {
    if (kind == "dna") {
      dna(bytes, length);
    } else {
      require(length <= 6'000'000, stateFormat);
      Reader r{bytes, length, stateFormat, true};
      if (kind == "body") stateBody(r);
      else if (kind == "face") stateFace(r);
      else return stateFormat;
    }
    return "";
  } catch (const Invalid &error) {
    return error.code;
  }
}

} // namespace mystral::metahuman
