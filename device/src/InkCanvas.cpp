#include "InkCanvas.h"
#include "protocol.h"

#include <QPainter>
#include <cstring>

InkCanvas::InkCanvas(int width, int height, QQuickItem *parent)
    : QQuickPaintedItem(parent), m_image(width, height, QImage::Format_Grayscale8), m_inkArea(m_image.rect()) {
    m_image.fill(255);
    setOpaquePainting(true);
    setFillColor(Qt::white);
    setAntialiasing(false);
}

void InkCanvas::setInk(bool on, const QVector<QRect> &area) {
    m_inkAll = on && area.isEmpty();
    m_inkArea = m_inkAll ? QRegion(m_image.rect()) : QRegion();
    if (on) {
        for (const QRect &r : area) m_inkArea += r & m_image.rect();
    }
}

void InkCanvas::paint(QPainter *painter) {
    // Item and image are the same size on the device; scale if they ever differ.
    QRectF target = boundingRect();
    if (target.size() == QSizeF(m_image.size())) {
        QRect clip = painter->clipBoundingRect().toAlignedRect();
        if (clip.isEmpty()) clip = m_image.rect();
        clip &= m_image.rect();
        painter->drawImage(clip.topLeft(), m_image, clip);
    } else {
        painter->drawImage(target, m_image);
    }
}

void InkCanvas::markDirty(const QRect &imageRect) {
    QRect r = imageRect & m_image.rect();
    if (r.isEmpty()) return;
    if (width() == m_image.width() && height() == m_image.height()) {
        update(r);
    } else {
        update();
    }
}

bool InkCanvas::penSample(const PenSample &s) {
    QPointF p(s.x, s.y);
    if (!(s.flags & proto::kTouching)) {
        m_down = false;
        return false;
    }
    const bool inside = m_inkAll || m_inkArea.contains(p.toPoint());
    if (!m_down) {
        m_down = true;
        m_strokeInks = inside;
        m_last = p;
    }
    if (!m_strokeInks) return false;

    bool eraser = s.flags & proto::kEraser;
    float pressure = float(s.pressure) / 4095.0f;
    float w = eraser ? kEraserWidth : kInkMinWidth + kInkPressureWidth * pressure;
    const QRect seg = QRectF(m_last, p).normalized().adjusted(-w, -w, w, w).toAlignedRect();
    const QRegion dirty = m_inkArea.intersected(seg);
    if (!dirty.isEmpty()) {
        QPainter painter(&m_image);
        painter.setRenderHint(QPainter::Antialiasing, false);
        if (!m_inkAll) painter.setClipRegion(m_inkArea);
        painter.setPen(QPen(eraser ? Qt::white : Qt::black, w, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
        painter.drawLine(m_last, p);
        painter.end();
        for (const QRect &r : dirty) markDirty(r);
    }
    m_last = p;
    return inside;
}

bool InkCanvas::blit(const QRect &rect, const QByteArray &gray) {
    QRect dst = rect & m_image.rect();
    if (dst.isEmpty()) return false;
    const int srcStride = rect.width();
    for (int y = dst.top(); y <= dst.bottom(); ++y) {
        const char *src = gray.constData() + qsizetype(y - rect.top()) * srcStride + (dst.left() - rect.left());
        std::memcpy(m_image.scanLine(y) + dst.left(), src, size_t(dst.width()));
    }
    markDirty(dst);
    return true;
}

void InkCanvas::showImage(const QImage &gray) {
    m_image = gray.convertToFormat(QImage::Format_Grayscale8).scaled(m_image.size());
    m_down = false;
    markDirty(m_image.rect());
}

void InkCanvas::clearAll() {
    m_image.fill(255);
    m_down = false;
    markDirty(m_image.rect());
}
