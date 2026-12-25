// Reads the touchscreen straight from evdev (multi-touch protocol B: one
// slot per finger), like PenReader the pen: the server holds the device's
// grab, so Qt's own touch handling sees nothing, and this keeps every
// contact with its pressure and size, on the pen's clock.
//
// Every contact is reported, also a palm resting on the screen while the pen
// writes: telling those apart is left to the PC, which has both streams.
#pragma once

#include "Evdev.h"

#include <QSize>

#include <vector>

struct TouchSample {
    uint32_t tMs = 0;      // ms since the server started (monotonic)
    float x = 0, y = 0;    // screen pixels
    uint8_t pressure = 0;  // 0..255
    uint8_t size = 0;      // the contact's longer axis, 0..255 in the touchscreen's units
    uint8_t id = 0;        // the contact's slot: its own while the finger is down
    uint8_t flags = 0;     // proto::kTouching, cleared in the sample that says the finger lifted
};

class TouchReader : public EvdevDevice {
    Q_OBJECT
public:
    // `map`: an AxisMap spec, the rM2's being "u,1-v".
    TouchReader(const QString &device, QSize screen, const QString &map, QObject *parent = nullptr);

signals:
    void sample(const TouchSample &s);

protected:
    void input(const input_event &e) override;
    void resync() override;

private:
    struct Slot {
        int trackingId = -1;  // -1: no finger
        int x = 0, y = 0, pressure = 0, major = 0;
        bool changed = false;  // since the last report
        bool down = false;     // as last sent
    };

    void readState();
    void report(uint32_t tMs);

    QSize m_screen;
    AxisMap m_map;
    int m_maxX = 1403, m_maxY = 1871;
    std::vector<Slot> m_slots;
    int m_slot = 0;  // the slot the next events are about
};
