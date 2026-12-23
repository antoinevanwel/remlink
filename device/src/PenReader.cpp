#include "PenReader.h"
#include "protocol.h"

#include <QDebug>

PenReader::PenReader(const QString &device, QSize screen, const QString &map, QObject *parent)
    : EvdevDevice(device, parent), m_screen(screen), m_map(map, "v,1-u") {
    if (!isOpen()) return;
    m_maxX = absMax(ABS_X, m_maxX);
    m_maxY = absMax(ABS_Y, m_maxY);
    qInfo() << "PenReader:" << device << "max" << m_maxX << m_maxY << "map" << map;
    // The kernel only reports changes: a pen already hovering, or coming
    // back where it left, is known from the state alone.
    readState();
}

void PenReader::readState() {
    m_rawX = absValue(ABS_X, m_rawX);
    m_rawY = absValue(ABS_Y, m_rawY);
    m_pressure = absValue(ABS_PRESSURE, m_pressure);
    m_distance = absValue(ABS_DISTANCE, m_distance);
    m_tiltX = absValue(ABS_TILT_X, m_tiltX);
    m_tiltY = absValue(ABS_TILT_Y, m_tiltY);
    const bool tip = keyDown(BTN_TOOL_PEN, m_inRange && !m_eraser);
    const bool rubber = keyDown(BTN_TOOL_RUBBER, m_inRange && m_eraser);
    m_inRange = tip || rubber;
    if (m_inRange) m_eraser = rubber;
    m_touching = keyDown(BTN_TOUCH, m_touching);
    m_side = keyDown(BTN_STYLUS, m_side);
}

void PenReader::resync() {
    readState();
    m_dirty = true;
    emitSample(nowMs());
}

void PenReader::input(const input_event &e) {
    switch (e.type) {
    case EV_ABS:
        m_dirty = true;
        switch (e.code) {
        case ABS_X: m_rawX = e.value; break;
        case ABS_Y: m_rawY = e.value; break;
        case ABS_PRESSURE: m_pressure = e.value; break;
        case ABS_DISTANCE: m_distance = e.value; break;
        case ABS_TILT_X: m_tiltX = e.value; break;
        case ABS_TILT_Y: m_tiltY = e.value; break;
        default: break;
        }
        break;
    case EV_KEY:
        m_dirty = true;
        switch (e.code) {
        // The eraser flag outlives the range, so the sample that says the
        // pen left still tells which end it was.
        case BTN_TOOL_PEN:
            m_inRange = e.value != 0;
            if (e.value) m_eraser = false;
            break;
        case BTN_TOOL_RUBBER:
            m_inRange = e.value != 0;
            if (e.value) m_eraser = true;
            break;
        case BTN_TOUCH: m_touching = e.value != 0; break;
        case BTN_STYLUS: m_side = e.value != 0; break;
        default: break;
        }
        break;
    case EV_SYN:
        if (e.code == SYN_REPORT) emitSample(timeMs(e));
        break;
    default:
        break;
    }
}

void PenReader::emitSample(uint32_t tMs) {
    if (!m_dirty) return;
    m_dirty = false;

    const QPointF at = m_map.map(float(m_rawX) / float(m_maxX), float(m_rawY) / float(m_maxY));
    PenSample s;
    s.tMs = tMs;
    s.x = float(at.x()) * float(m_screen.width());
    s.y = float(at.y()) * float(m_screen.height());
    s.pressure = uint16_t(qBound(0, m_pressure, 65535));
    s.tiltX = int16_t(qBound(-32768, m_tiltX, 32767));
    s.tiltY = int16_t(qBound(-32768, m_tiltY, 32767));
    s.distance = uint8_t(qBound(0, m_distance, 255));
    s.flags = (m_touching ? proto::kTouching : 0) | (m_eraser ? proto::kEraser : 0) |
              (m_inRange ? proto::kInRange : 0) | (m_side ? proto::kSideButton : 0);
    emit sample(s);
}
