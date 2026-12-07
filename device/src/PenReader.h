// Reads the Wacom digitizer straight from evdev. The epaper platform plugin
// does not register the pen with Qt (touch only), so this is the only way to
// see it, and it keeps the full data: pressure, tilt, hover distance.
#pragma once

#include <QObject>
#include <QSocketNotifier>
#include <QString>

struct PenSample {
    uint32_t tMs = 0;        // ms since the agent started (monotonic)
    float x = 0, y = 0;      // screen pixels
    uint16_t pressure = 0;   // 0..4095
    int16_t tiltX = 0, tiltY = 0;
    uint8_t distance = 0;
    uint8_t flags = 0;       // proto::kTouching | kEraser | kInRange | kSideButton
};

class PenReader : public QObject {
    Q_OBJECT
public:
    // `map` says how digitizer axes become screen axes: two terms, for screen
    // x and screen y, each one of u, v, 1-u, 1-v, where u = ABS_X / max and
    // v = ABS_Y / max. The rM2 default is "v,1-u".
    PenReader(const QString &device, int screenW, int screenH, const QString &map, QObject *parent = nullptr);
    ~PenReader() override;
    bool isOpen() const { return m_fd >= 0; }

signals:
    void sample(const PenSample &s);

private:
    void readEvents();
    void emitSample();
    float term(int which, float u, float v) const;

    int m_fd = -1;
    QSocketNotifier *m_notifier = nullptr;
    int m_screenW, m_screenH;
    int m_termX = 0, m_termY = 0;
    int m_maxX = 20966, m_maxY = 15725;
    int64_t m_startUs = 0;

    // Current evdev state, applied on every SYN_REPORT.
    int m_rawX = 0, m_rawY = 0, m_pressure = 0, m_distance = 0, m_tiltX = 0, m_tiltY = 0;
    bool m_touching = false, m_eraser = false, m_inRange = false, m_side = false;
    bool m_dirty = false;
    int64_t m_eventUs = 0;
};
