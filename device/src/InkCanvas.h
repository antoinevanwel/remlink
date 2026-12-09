// The whole screen as one 8-bit gray image. Pen strokes are drawn into it
// locally (so ink appears without a round trip to the PC), images from the PC
// are blitted into it, and only the touched region is repainted.
#pragma once

#include "PenReader.h"

#include <QImage>
#include <QQuickPaintedItem>

class InkCanvas : public QQuickPaintedItem {
    Q_OBJECT
public:
    InkCanvas(int width, int height, QQuickItem *parent = nullptr);

    void paint(QPainter *painter) override;

    void penSample(const PenSample &s);
    // `gray` is rect.width() * rect.height() bytes; parts outside the screen
    // are dropped. False when nothing of it is on the screen.
    bool blit(const QRect &rect, const QByteArray &gray);
    void clearAll();
    // Replaces the whole screen with `gray` (Grayscale8, screen-sized).
    void showImage(const QImage &gray);
    void setInk(bool on) { m_ink = on; }

private:
    void markDirty(const QRect &imageRect);

    QImage m_image;
    bool m_ink = true;
    bool m_down = false;
    QPointF m_last;
};
