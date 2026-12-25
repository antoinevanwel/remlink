// Reads the Wacom digitizer straight from evdev. The epaper platform plugin
// does not register the pen with Qt (touch only), so this is the only way to
// see it, and it keeps the full data: pressure, tilt, hover distance.
#pragma once

#include "Evdev.h"

#include <QSize>

struct PenSample {
    uint32_t tMs = 0;        // ms since the server started (monotonic)
    float x = 0, y = 0;      // screen pixels
    uint16_t pressure = 0;   // 0..4095
    int16_t tiltX = 0, tiltY = 0;
    uint8_t distance = 0;
    uint8_t flags = 0;       // proto::kTouching | kEraser | kInRange | kSideButton
};

class PenReader : public EvdevDevice {
    Q_OBJECT
public:
    // `map`: an AxisMap spec, the rM2's being "v,1-u".
    PenReader(const QString &device, QSize screen, const QString &map, QObject *parent = nullptr);

signals:
    void sample(const PenSample &s);

protected:
    void input(const input_event &e) override;
    void resync() override;

private:
    void readState();
    void emitSample(uint32_t tMs);

    QSize m_screen;
    AxisMap m_map;
    int m_maxX = 20966, m_maxY = 15725;

    // The pen's state, sent as a sample at every SYN_REPORT that changed it.
    int m_rawX = 0, m_rawY = 0, m_pressure = 0, m_distance = 0, m_tiltX = 0, m_tiltY = 0;
    bool m_touching = false, m_eraser = false, m_inRange = false, m_side = false;
    bool m_dirty = false;
};
