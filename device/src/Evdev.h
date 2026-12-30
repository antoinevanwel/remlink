// An evdev input device, taken for the server alone (EVIOCGRAB). xochitl is
// frozen during a session, not stopped (run.sh), and it keeps its input
// devices open: without the grab, the kernel queues every tap and stroke for
// it and the thawed xochitl replays them into whatever document is open. The
// grab ends when the fd closes, so also when the server dies.
//
// The grab hides changes from xochitl, not only new input. Two of them would
// leave it wrong after the session:
// - A finger that is down at the grab: xochitl never gets its lift, and takes
//   every later tap for a touch with two fingers. So whatever is down is let go
//   before the grab, with events written to the device: xochitl gets them, also
//   while it is frozen. A finger or pen that is really still down, the driver
//   reports again, after the grab and so only to the server.
// - The multi-touch slot that events are about: the kernel only reports it when
//   it changes, so xochitl must find it as it last saw it.
//
// On its own an EvdevDevice discards what it reads. PenReader and TouchReader
// derive from it to make samples of the events, PowerKey to see a press.
#pragma once

#include <QObject>
#include <QPointF>
#include <QString>

#include <cstdint>
#include <linux/input.h>
#include <vector>

class QSocketNotifier;

class EvdevDevice : public QObject {
    Q_OBJECT
public:
    explicit EvdevDevice(const QString &path, QObject *parent = nullptr);
    ~EvdevDevice() override;
    bool isOpen() const { return m_fd >= 0; }

protected:
    // One event, in the order the device sent them; EV_SYN/SYN_REPORT ends
    // a report.
    virtual void input(const input_event &) {}
    // The kernel dropped events (SYN_DROPPED), so changes were missed: read
    // the device's current state again with the functions below.
    virtual void resync() {}

    // The range and current value of an ABS axis; false if it has none.
    bool absInfo(int axis, input_absinfo *info) const;
    int absMax(int axis, int fallback) const;
    int absValue(int axis, int fallback) const;
    // The current value of an ABS_MT axis in every slot; empty if it has none.
    std::vector<int32_t> slotValues(int axis) const;
    bool keyDown(int key, bool fallback) const;
    // When `e` happened, in ms since the server started: PEN and TOUCH share
    // this clock.
    uint32_t timeMs(const input_event &e) const;
    static uint32_t nowMs();

private:
    void grab();
    // The events that let go of every finger, tool and key that is down.
    std::vector<input_event> releases() const;
    // Sends events as if they came from the device.
    void inject(const std::vector<input_event> &events) const;
    void restoreSlot() const;
    void read();

    QString m_path;
    int m_fd = -1;
    int m_slotAtGrab = -1;  // the slot xochitl last saw; -1: no grab
    QSocketNotifier *m_notifier = nullptr;
    bool m_monotonic = false;  // event timestamps are on the monotonic clock
    bool m_dropped = false;    // skipping to the end of a report cut by SYN_DROPPED
};

// How a device's axes become the screen's: two terms, for screen x and
// screen y, each one of u, v, 1-u, 1-v, where u and v are the device's x and
// y as fractions of their range. "v,1-u" is the rM2's pen, "u,1-v" its
// touchscreen.
class AxisMap {
public:
    // A `spec` that does not parse is reported, and `fallback` used instead.
    AxisMap(const QString &spec, const char *fallback);
    // u and v from 0 to 1; the result too (clamped).
    QPointF map(float u, float v) const;

private:
    enum Term { U, V, OneMinusU, OneMinusV };
    static bool parse(const QString &spec, Term *x, Term *y);
    static float term(Term which, float u, float v);

    Term m_x = U, m_y = V;
};
