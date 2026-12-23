#include "TouchReader.h"
#include "protocol.h"

#include <QDebug>

#include <sys/ioctl.h>

namespace {
constexpr int kMaxSlots = 256;  // TOUCH carries the slot in a u8
}

TouchReader::TouchReader(const QString &device, QSize screen, const QString &map, QObject *parent)
    : EvdevDevice(device, parent), m_screen(screen), m_map(map, "u,1-v") {
    if (!isOpen()) return;
    m_maxX = absMax(ABS_MT_POSITION_X, m_maxX);
    m_maxY = absMax(ABS_MT_POSITION_Y, m_maxY);
    m_slots.resize(size_t(qBound(1, absMax(ABS_MT_SLOT, 31) + 1, kMaxSlots)));
    qInfo() << "TouchReader:" << device << "max" << m_maxX << m_maxY << "slots" << m_slots.size() << "map" << map;
    // The kernel only reports changes, and a slot keeps its values from one
    // finger to the next: a finger coming down where the last one lifted
    // sends no position, so start from what the slots hold.
    readState();
}

void TouchReader::readState() {
    // EVIOCGMTSLOTS: an event code in, its value in every slot out.
    std::vector<int32_t> request(1 + m_slots.size());
    auto read = [&](int code, int Slot::*field) {
        request[0] = code;
        if (ioctl(fd(), EVIOCGMTSLOTS(request.size() * sizeof(int32_t)), request.data()) < 0) return;
        for (size_t i = 0; i < m_slots.size(); ++i) m_slots[i].*field = request[1 + i];
    };
    read(ABS_MT_TRACKING_ID, &Slot::trackingId);
    read(ABS_MT_POSITION_X, &Slot::x);
    read(ABS_MT_POSITION_Y, &Slot::y);
    read(ABS_MT_PRESSURE, &Slot::pressure);
    read(ABS_MT_TOUCH_MAJOR, &Slot::major);
    m_slot = absValue(ABS_MT_SLOT, m_slot);
}

void TouchReader::resync() {
    readState();
    // Every finger that is down goes out again, and so does the lift of
    // every one that left unseen.
    for (Slot &s : m_slots) s.changed = true;
    report(nowMs());
}

void TouchReader::input(const input_event &e) {
    if (e.type == EV_SYN && e.code == SYN_REPORT) {
        report(timeMs(e));
        return;
    }
    if (e.type != EV_ABS) return;
    if (e.code == ABS_MT_SLOT) {
        m_slot = e.value;
        return;
    }
    if (m_slot < 0 || size_t(m_slot) >= m_slots.size()) return;
    Slot &s = m_slots[size_t(m_slot)];
    switch (e.code) {
    case ABS_MT_TRACKING_ID: s.trackingId = e.value; break;
    case ABS_MT_POSITION_X: s.x = e.value; break;
    case ABS_MT_POSITION_Y: s.y = e.value; break;
    case ABS_MT_PRESSURE: s.pressure = e.value; break;
    case ABS_MT_TOUCH_MAJOR: s.major = e.value; break;
    default: return;
    }
    s.changed = true;
}

void TouchReader::report(uint32_t tMs) {
    for (size_t i = 0; i < m_slots.size(); ++i) {
        Slot &s = m_slots[i];
        if (!s.changed) continue;
        s.changed = false;
        const bool touching = s.trackingId >= 0;
        if (!touching && !s.down) continue;  // a slot nobody was told is down
        s.down = touching;

        const QPointF at = m_map.map(float(s.x) / float(m_maxX), float(s.y) / float(m_maxY));
        TouchSample t;
        t.tMs = tMs;
        t.x = float(at.x()) * float(m_screen.width());
        t.y = float(at.y()) * float(m_screen.height());
        t.pressure = touching ? uint8_t(qBound(0, s.pressure, 255)) : 0;
        t.size = touching ? uint8_t(qBound(0, s.major, 255)) : 0;
        t.id = uint8_t(i);
        t.flags = touching ? proto::kTouching : 0;
        emit sample(t);
    }
}
