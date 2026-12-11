// Opt-in Skia host. Engine-only and Wasm builds need no Skia libraries.
#include "engine/abi/bindings.h"
#include "engine/scene/texture.h"
#include "mystral/canvas/canvas2d.h"

#include <cmath>

namespace tn::binding {
extern void (*registerHostCanvas)(Registry&);

namespace {
using namespace tn::engine;
using Canvas = mystral::canvas::Canvas2DContext;

int extent(const Value& v) {
    const double n = number(v);
    if (!(n >= 1 && n <= 8192 && n == std::floor(n))) throw Unsupported{"canvas dimension outside 1..8192"};
    return int(n);
}

Canvas& canvasArg(const Value& value, Store& store) {
    const Object* object = store.find(value);
    if (!object || (object->cls != "HTMLCanvasElement" && object->cls != "OffscreenCanvas"))
        throw Unsupported{"expected a canvas"};
    return *static_cast<Canvas*>(object->ptr.get());
}

void upload(DataTexture& texture, Canvas& canvas) {
    const auto pixels = canvas.getImageData(0, 0, canvas.getWidth(), canvas.getHeight());
    texture.setImageBytes({reinterpret_cast<const char*>(pixels.data.data()), pixels.data.size()},
                          "Uint8Array", pixels.width, pixels.height, kTextureRGBAFormat, kTextureUnsignedByteType, false);
}

template <typename T>
T argument(const Value& v) {
    if constexpr (std::is_same_v<T, const std::string&>) {
        if (v.kind != Value::Kind::String) throw Unsupported{"expected canvas text"};
        return v.text;
    } else if constexpr (std::is_same_v<T, bool>) {
        if (v.kind == Value::Kind::Undefined) return false;
        if (v.kind != Value::Kind::Bool) throw Unsupported{"expected canvas flag"};
        return v.flag;
    } else return static_cast<T>(number(v));
}

template <typename... T>
Method draw(void (Canvas::*method)(T...)) {
    return [method](void* self, const Args& args, Store&) {
        if (args.size() < sizeof...(T)) throw Unsupported{"missing canvas arguments"};
        if (args.size() > sizeof...(T) && args.at(sizeof...(T)).kind != Value::Kind::Undefined)
            throw Unsupported{"extra canvas parameter is unsupported"};
        [&]<size_t... I>(std::index_sequence<I...>) {
            (static_cast<Canvas*>(self)->*method)(argument<T>(args[I])...);
        }(std::index_sequence_for<T...>{});
        return Value{};
    };
}

template <typename T, typename R>
void property(ClassBinding& b, const char* name, void (Canvas::*set)(T), R (Canvas::*get)() const) {
    b.setters[name] = [set](void* self, const Value& v) { (static_cast<Canvas*>(self)->*set)(argument<T>(v)); };
    b.getters[name] = [get](void* self) {
        const auto value = (static_cast<Canvas*>(self)->*get)();
        if constexpr (std::is_same_v<R, std::string>) return Value{Value::Kind::String, 0, value};
        else return Value::of(double(value));
    };
}

void bindCanvas(Registry& classes) {
    for (const char* name : {"HTMLCanvasElement", "OffscreenCanvas"}) {
        auto& b = classes[name];
        b.ctor = [](const Args& a, Store&) {
            if (a.empty()) return std::make_shared<Canvas>(300, 150);
            if (a.size() != 2) throw Unsupported{"expected width and height"};
            return std::make_shared<Canvas>(extent(a[0]), extent(a[1]));
        };
        b.getters["width"] = [](void* p) { return Value::of(double(static_cast<Canvas*>(p)->getWidth())); };
        b.getters["height"] = [](void* p) { return Value::of(double(static_cast<Canvas*>(p)->getHeight())); };
        b.setters["width"] = [](void* p, const Value& v) {
            auto& c = *static_cast<Canvas*>(p);
            c.resize(extent(v), c.getHeight());
        };
        b.setters["height"] = [](void* p, const Value& v) {
            auto& c = *static_cast<Canvas*>(p);
            c.resize(c.getWidth(), extent(v));
        };
        b.methods["getContext"] = [](void* p, const Args& a, Store& store) {
            if (a.empty() || a[0].text != "2d") return Value{};
            return store.adoptAlias("CanvasRenderingContext2D", p, p);
        };
    }
    auto& b = classes["CanvasRenderingContext2D"];
    property(b, "fillStyle", &Canvas::setFillStyle, &Canvas::getFillStyle);
    property(b, "strokeStyle", &Canvas::setStrokeStyle, &Canvas::getStrokeStyle);
    property(b, "font", &Canvas::setFont, &Canvas::getFont);
    property(b, "textAlign", &Canvas::setTextAlign, &Canvas::getTextAlign);
    property(b, "textBaseline", &Canvas::setTextBaseline, &Canvas::getTextBaseline);
    property(b, "lineWidth", &Canvas::setLineWidth, &Canvas::getLineWidth);
    property(b, "lineCap", &Canvas::setLineCap, &Canvas::getLineCap);
    property(b, "lineJoin", &Canvas::setLineJoin, &Canvas::getLineJoin);
    property(b, "globalAlpha", &Canvas::setGlobalAlpha, &Canvas::getGlobalAlpha);
    b.methods["clearRect"] = draw(&Canvas::clearRect);
    b.methods["fillRect"] = draw(&Canvas::fillRect);
    b.methods["strokeRect"] = draw(&Canvas::strokeRect);
    b.methods["rect"] = draw(&Canvas::rect);
    b.methods["fillText"] = draw(&Canvas::fillText);
    b.methods["strokeText"] = draw(&Canvas::strokeText);
    b.methods["beginPath"] = draw(&Canvas::beginPath);
    b.methods["closePath"] = draw(&Canvas::closePath);
    b.methods["fill"] = draw(&Canvas::fill);
    b.methods["stroke"] = draw(&Canvas::stroke);
    b.methods["clip"] = draw(&Canvas::clip);
    b.methods["save"] = draw(&Canvas::save);
    b.methods["restore"] = draw(&Canvas::restore);
    b.methods["moveTo"] = draw(&Canvas::moveTo);
    b.methods["lineTo"] = draw(&Canvas::lineTo);
    b.methods["translate"] = draw(&Canvas::translate);
    b.methods["scale"] = draw(&Canvas::scale);
    b.methods["rotate"] = draw(&Canvas::rotate);
    b.methods["arc"] = draw(&Canvas::arc);
    b.methods["quadraticCurveTo"] = draw(&Canvas::quadraticCurveTo);
    b.methods["bezierCurveTo"] = draw(&Canvas::bezierCurveTo);

    auto& t = classes.at("CanvasTexture");
    t.ctor = [make = t.ctor](const Args& args, Store& store) {
        if (args.empty() || args[0].kind != Value::Kind::Ref) return make(args, store);
        Canvas& canvas = canvasArg(args[0], store);
        Args init{Value{}, Value::of(double(canvas.getWidth())), Value::of(double(canvas.getHeight()))};
        init.insert(init.end(), args.begin() + 1, args.end());
        auto texture = std::static_pointer_cast<DataTexture>(make(init, store));
        if ((args.size() > 6 && args[6].kind != Value::Kind::Undefined && number(args[6]) != kTextureRGBAFormat) ||
            (args.size() > 7 && args[7].kind != Value::Kind::Undefined && number(args[7]) != kTextureUnsignedByteType))
            throw Unsupported{"CanvasTexture requires RGBA unsigned bytes"};
        if (args.size() > 8 && args[8].kind != Value::Kind::Undefined) texture->anisotropy = number(args[8]);
        upload(*texture, canvas);
        return std::static_pointer_cast<void>(texture);
    };
    auto& base = classes.at("Texture");
    base.ctor = [plain = base.ctor, fromCanvas = t.ctor](const Args& args, Store& store) {
        if (args.empty() || args[0].kind != Value::Kind::Ref) return plain(args, store);
        return fromCanvas(args, store);
    };
    base.getters["image.data"] = t.getters["image.data"] = [](void* p) {
        const auto& bytes = static_cast<Texture*>(p)->data;
        return Value::list({bytes.begin(), bytes.end()});
    };
    base.setters["__canvas"] = t.setters["__canvas"] = [](void* p, const Value& v, Store& store) {
        auto* texture = dynamic_cast<DataTexture*>(static_cast<Texture*>(p));
        if (!texture) throw Unsupported{"Texture has no canvas source"};
        upload(*texture, canvasArg(v, store));
    };
}
} // namespace

extern "C" void script_canvas_install() { registerHostCanvas = bindCanvas; }
} // namespace tn::binding
