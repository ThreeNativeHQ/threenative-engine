/**
 * Canvas 2D Context
 *
 * Provides a browser-compatible CanvasRenderingContext2D implementation
 * backed by Skia for hardware-accelerated 2D graphics.
 *
 * This is the minimal API surface needed for Mystral's UI system:
 * - Text rendering: fillText, measureText, font
 * - Path drawing: beginPath, moveTo, lineTo, quadraticCurveTo, closePath, fill, stroke
 * - State: save, restore, fillStyle, strokeStyle, lineWidth, globalAlpha
 * - Rasterization: clearRect, getImageData
 */

#pragma once

#include <string>
#include <unordered_map>
#include <vector>
#include <memory>
#include <cstdint>

namespace mystral {
namespace canvas {

/**
 * TextMetrics - returned by measureText()
 */
struct TextMetrics {
    float width = 0;
    float actualBoundingBoxLeft = 0;
    float actualBoundingBoxRight = 0;
    float actualBoundingBoxAscent = 0;
    float actualBoundingBoxDescent = 0;
    float fontBoundingBoxAscent = 0;
    float fontBoundingBoxDescent = 0;
};

/**
 * ImageData - returned by getImageData()
 */
struct ImageData {
    int width = 0;
    int height = 0;
    std::vector<uint8_t> data;  // RGBA pixels
};

struct CanvasGradient {
    float x0, y0, x1, y1;
    /** Start and end radii. Meaningful only when `radial`; a linear gradient leaves both at 0. */
    float r0 = 0.0f, r1 = 0.0f;
    /**
     * True for `createRadialGradient`, which is the two-point conical form: colour runs between
     * the (x0,y0,r0) circle and the (x1,y1,r1) circle, and the two circles need not be concentric.
     */
    bool radial = false;
    struct Stop { float offset; uint32_t color; };
    std::vector<Stop> stops;
    bool addColorStop(float offset, const std::string& color);
};

/**
 * Canvas2DContext - CanvasRenderingContext2D implementation
 *
 * Backed by Skia when MYSTRAL_HAS_SKIA is defined,
 * otherwise provides a stub implementation.
 */
class Canvas2DContext {
public:
    Canvas2DContext(int width, int height);
    ~Canvas2DContext();

    // Resize the canvas
    void resize(int width, int height);

    // ========================================================================
    // State Management
    // ========================================================================
    void save();
    void restore();

    // ========================================================================
    // Fill and Stroke Styles
    // ========================================================================
    void setFillStyle(const std::string& color);
    void setStrokeStyle(const std::string& color);
    void setGradient(bool stroke, std::shared_ptr<CanvasGradient> gradient);
    size_t createLinearGradient(float x0, float y0, float x1, float y1);
    size_t createRadialGradient(float x0, float y0, float r0, float x1, float y1, float r1);
    std::shared_ptr<CanvasGradient> getGradient(size_t index) const;
    // Drops the handle's reference. A style that was already set keeps the gradient.
    void releaseGradient(size_t index) { gradients_.erase(index); }
    void setLineWidth(float width);
    void setLineCap(const std::string& cap);
    void setLineJoin(const std::string& join);
    std::string getLineJoin() const;
    /** Canvas `setLineDash`: an empty vector restores a solid line. */
    void setLineDash(const std::vector<float>& segments);
    std::vector<float> getLineDash() const;
    /** Intersect the clip with the current path, scoped by the enclosing save()/restore(). */
    void clip();
    void setGlobalAlpha(float alpha);
    /** Canvas `globalCompositeOperation`: the spec's 26 names; an unknown value is ignored, per spec. */
    void setGlobalCompositeOperation(const std::string& operation);
    std::string getGlobalCompositeOperation() const;

    void setShadowColor(const std::string& color);
    std::string getShadowColor() const;
    void setShadowBlur(float blur);
    float getShadowBlur() const;
    void setShadowOffsetX(float offset);
    float getShadowOffsetX() const;
    void setShadowOffsetY(float offset);
    float getShadowOffsetY() const;

    std::string getFillStyle() const;
    std::string getStrokeStyle() const;
    float getLineWidth() const;
    std::string getLineCap() const;
    float getGlobalAlpha() const;

    // ========================================================================
    // Text
    // ========================================================================
    void setFont(const std::string& font);
    void setTextAlign(const std::string& align);
    void setTextBaseline(const std::string& baseline);

    std::string getFont() const;
    std::string getTextAlign() const;
    std::string getTextBaseline() const;

    void fillText(const std::string& text, float x, float y);
    void strokeText(const std::string& text, float x, float y);
    TextMetrics measureText(const std::string& text);

    // ========================================================================
    // Rectangles
    // ========================================================================
    void fillRect(float x, float y, float width, float height);
    void strokeRect(float x, float y, float width, float height);
    void clearRect(float x, float y, float width, float height);

    // ========================================================================
    // Paths
    // ========================================================================
    void beginPath();
    void closePath();
    void moveTo(float x, float y);
    void lineTo(float x, float y);
    void quadraticCurveTo(float cpx, float cpy, float x, float y);
    void bezierCurveTo(float cp1x, float cp1y, float cp2x, float cp2y, float x, float y);
    void arc(float x, float y, float radius, float startAngle, float endAngle, bool counterclockwise = false);
    void ellipse(float x, float y, float radiusX, float radiusY, float rotation,
                 float startAngle, float endAngle, bool counterclockwise = false);
    void arcTo(float x1, float y1, float x2, float y2, float radius);
    void rect(float x, float y, float width, float height);
    void roundRect(float x, float y, float width, float height, float radii);

    void fill();
    void stroke();

    // ========================================================================
    // Transformations
    // ========================================================================
    void scale(float x, float y);
    void rotate(float angle);
    void translate(float x, float y);
    void setTransform(float a, float b, float c, float d, float e, float f);
    void transform(float a, float b, float c, float d, float e, float f);
    void resetTransform();

    // ========================================================================
    // Pixel Manipulation
    // ========================================================================
    ImageData getImageData(int x, int y, int width, int height);
    void putImageData(const ImageData& imageData, int x, int y);
    void drawImage(const Canvas2DContext& source, float sx, float sy, float sw, float sh,
                   float dx, float dy, float dw, float dh);

    // ========================================================================
    // Canvas Dimensions
    // ========================================================================
    int getWidth() const { return width_; }
    int getHeight() const { return height_; }

    // Get raw pixel data pointer (for GPU upload)
    const uint8_t* getPixelData() const;
    size_t getPixelDataSize() const;

    // ========================================================================
    // Pixel-change tracking (for the GPU upload decision)
    // ========================================================================
    // True when pixels have changed since the compositor last uploaded them. Every
    // rasterizing operation sets this; state, transform, measurement and read calls
    // never do. A fresh context is dirty so its first upload always happens.
    bool hasDirtyPixels() const { return dirtyPixels_; }

    // Reports whether an upload is owed and clears the flag. The compositor calls
    // this only after wgpuQueueWriteTexture succeeded, so a skipped frame retries.
    bool consumeDirtyPixels() {
        const bool dirty = dirtyPixels_;
        dirtyPixels_ = false;
        return dirty;
    }

private:
    int width_;
    int height_;
    bool dirtyPixels_ = true;
    std::unordered_map<size_t, std::shared_ptr<CanvasGradient>> gradients_;
    size_t nextGradientIndex_ = 0;

    // Rasterizing operations call this; not exposed so callers cannot force uploads.
    void markDirty() { dirtyPixels_ = true; }

    // Skia implementation details (pimpl pattern)
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

/**
 * Create JS bindings for CanvasRenderingContext2D
 *
 * This function creates a JS object with all the Canvas 2D methods
 * that wraps a native Canvas2DContext instance.
 *
 * @param engine The JS engine to create bindings in
 * @param ctx The native Canvas2DContext to wrap
 * @return JS object representing the CanvasRenderingContext2D
 */
void* createCanvas2DBindings(void* engine, Canvas2DContext* ctx);

}  // namespace canvas
}  // namespace mystral
