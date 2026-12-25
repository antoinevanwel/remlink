// The whole screen as one 8-bit gray image. Pen strokes are drawn into it
// locally (so ink appears without a round trip to the PC), images from the PC
// are blitted into it, and only the touched region is repainted.
//
// Strokes are drawn in the ink area, at first the whole screen (protocol
// SET_INK). What a stroke is is settled where the pen comes down: one that
// starts in the area is ink, as far as it stays in it, and one that starts
// outside it (on a button of the PC's page, say) leaves no mark anywhere.
#pragma once

#include "PenReader.h"

#include <QImage>
#include <QQuickPaintedItem>
#include <QRegion>

// Stroke widths in pixels, with round caps: a pen stroke is kInkMinWidth +
// kInkPressureWidth * pressure (0..1) wide, the eraser kEraserWidth.
// src/strokes.ts mirrors them (ERASER_WIDTH, inkWidth, MAX_INK_REACH).
constexpr float kInkMinWidth = 1.5f;
constexpr float kInkPressureWidth = 4.5f;
constexpr float kEraserWidth = 24.0f;

class InkCanvas : public QQuickPaintedItem {
    Q_OBJECT
public:
    InkCanvas(int width, int height, QQuickItem *parent = nullptr);

    void paint(QPainter *painter) override;

    // True when the sample inks: the pen is down, in a stroke that is ink,
    // inside the ink area.
    bool penSample(const PenSample &s);
    // `gray` is rect.width() * rect.height() bytes; parts outside the screen
    // are dropped. False when nothing of it is on the screen.
    bool blit(const QRect &rect, const QByteArray &gray);
    void clearAll();
    // Replaces the whole screen with `gray` (Grayscale8, screen-sized).
    void showImage(const QImage &gray);
    // The ink area: nothing (off), or `area`, an empty one being the whole
    // screen. A stroke under way stays ink or not, as it started.
    void setInk(bool on, const QVector<QRect> &area);

private:
    void markDirty(const QRect &imageRect);

    QImage m_image;
    QRegion m_inkArea;        // within the image
    bool m_inkAll = true;     // m_inkArea is the whole image: nothing to clip
    bool m_down = false;
    bool m_strokeInks = false;  // the stroke under way started in the ink area
    QPointF m_last;
};
