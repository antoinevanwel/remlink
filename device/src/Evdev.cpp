#include "Evdev.h"

#include <QDebug>
#include <QSocketNotifier>
#include <QStringList>

#include <cerrno>
#include <cstring>
#include <ctime>
#include <fcntl.h>
#include <sys/ioctl.h>
#include <unistd.h>

namespace {
int64_t monotonicUs() {
    timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return int64_t(ts.tv_sec) * 1000000 + ts.tv_nsec / 1000;
}

const int64_t kStartUs = monotonicUs();  // "when the server started"

constexpr int kGrabTries = 20;

input_event makeEvent(int type, int code, int value) {
    input_event e = {};  // the kernel sets the time
    e.type = uint16_t(type);
    e.code = uint16_t(code);
    e.value = value;
    return e;
}
}  // namespace

EvdevDevice::EvdevDevice(const QString &path, QObject *parent) : QObject(parent), m_path(path) {
    m_fd = ::open(path.toLocal8Bit().constData(), O_RDWR | O_NONBLOCK | O_CLOEXEC);
    if (m_fd < 0) {
        qWarning() << "Evdev: cannot open" << path << strerror(errno);
        return;
    }
    // Event timestamps on the clock of kStartUs; without it, events are
    // stamped as they are read.
    int clock = CLOCK_MONOTONIC;
    m_monotonic = ioctl(m_fd, EVIOCSCLOCKID, &clock) == 0;
    grab();

    m_notifier = new QSocketNotifier(m_fd, QSocketNotifier::Read, this);
    connect(m_notifier, &QSocketNotifier::activated, this, &EvdevDevice::read);
}

EvdevDevice::~EvdevDevice() {
    if (m_fd < 0) return;
    restoreSlot();
    ::close(m_fd);
}

void EvdevDevice::grab() {
    bool released = false;
    for (int left = kGrabTries; left > 0; --left) {
        const std::vector<input_event> down = releases();
        if (!down.empty()) {
            inject(down);
            released = true;
        }
        const int slot = absValue(ABS_MT_SLOT, -1);
        if (ioctl(m_fd, EVIOCGRAB, 1) != 0) {
            qWarning() << "Evdev: cannot grab" << m_path << strerror(errno);
            break;
        }
        m_slotAtGrab = slot;
        // Something is down again: from before the grab, and then xochitl
        // knows of it, or from after it. That cannot be told, so try again.
        // Rare: the driver reports every few ms, and the release and the grab
        // are only microseconds apart.
        if (releases().empty()) {
            qInfo() << "Evdev: grabbed" << m_path << (released ? "after letting go of what was down" : "");
            break;
        }
        if (left == 1) {
            qWarning() << "Evdev: grabbed" << m_path << "with something down, xochitl may miss its release";
            break;
        }
        restoreSlot();
        ioctl(m_fd, EVIOCGRAB, 0);
        m_slotAtGrab = -1;
    }
    // This fd got the releases too: they are not input. The readers start
    // from the device's state.
    input_event events[64];
    while (released && ::read(m_fd, events, sizeof(events)) > 0) {}
}

std::vector<input_event> EvdevDevice::releases() const {
    std::vector<input_event> events;
    const std::vector<int32_t> fingers = slotValues(ABS_MT_TRACKING_ID);
    for (size_t i = 0; i < fingers.size(); ++i) {
        if (fingers[i] < 0) continue;
        events.push_back(makeEvent(EV_ABS, ABS_MT_SLOT, int(i)));
        events.push_back(makeEvent(EV_ABS, ABS_MT_TRACKING_ID, -1));
    }
    if (!events.empty()) events.push_back(makeEvent(EV_SYN, SYN_REPORT, 0));

    // From high to low, each in its own report: the pen's tip (BTN_TOUCH)
    // leaves the screen before the pen (BTN_TOOL_*) leaves its range.
    unsigned char keys[KEY_MAX / 8 + 1] = {};
    if (ioctl(m_fd, EVIOCGKEY(sizeof(keys)), keys) < 0) return events;
    for (int key = KEY_MAX; key >= 0; --key) {
        if (!(keys[key / 8] & (1 << (key % 8)))) continue;
        if (key == BTN_TOUCH) events.push_back(makeEvent(EV_ABS, ABS_PRESSURE, 0));
        events.push_back(makeEvent(EV_KEY, key, 0));
        events.push_back(makeEvent(EV_SYN, SYN_REPORT, 0));
    }
    return events;
}

void EvdevDevice::inject(const std::vector<input_event> &events) const {
    // Not through an fd of its own: closing one takes the kernel 10 ms or more
    // (evdev_release waits for RCU), in which the driver reports what is still
    // down again, before the grab.
    const ssize_t size = ssize_t(events.size() * sizeof(input_event));
    if (::write(m_fd, events.data(), size_t(size)) != size)
        qWarning() << "Evdev: cannot write to" << m_path << strerror(errno);
}

void EvdevDevice::restoreSlot() const {
    if (m_slotAtGrab < 0 || absValue(ABS_MT_SLOT, m_slotAtGrab) == m_slotAtGrab) return;
    const std::vector<int32_t> xs = slotValues(ABS_MT_POSITION_X);
    if (size_t(m_slotAtGrab) >= xs.size()) return;
    // The kernel changes the slot only together with a value in it: change
    // one, and put it back.
    const int x = xs[size_t(m_slotAtGrab)], max = absMax(ABS_MT_POSITION_X, 1);
    inject({makeEvent(EV_ABS, ABS_MT_SLOT, m_slotAtGrab), makeEvent(EV_ABS, ABS_MT_POSITION_X, x > max / 2 ? 0 : max),
            makeEvent(EV_ABS, ABS_MT_POSITION_X, x), makeEvent(EV_SYN, SYN_REPORT, 0)});
}

bool EvdevDevice::absInfo(int axis, input_absinfo *info) const {
    return m_fd >= 0 && ioctl(m_fd, EVIOCGABS(axis), info) == 0;
}

int EvdevDevice::absMax(int axis, int fallback) const {
    input_absinfo info;
    return absInfo(axis, &info) && info.maximum > 0 ? info.maximum : fallback;
}

int EvdevDevice::absValue(int axis, int fallback) const {
    input_absinfo info;
    return absInfo(axis, &info) ? info.value : fallback;
}

std::vector<int32_t> EvdevDevice::slotValues(int axis) const {
    input_absinfo info;
    if (!absInfo(ABS_MT_SLOT, &info) || info.maximum < 0) return {};
    // EVIOCGMTSLOTS: an event code in, its value in every slot out.
    std::vector<int32_t> request(size_t(info.maximum) + 2);
    request[0] = axis;
    if (ioctl(m_fd, EVIOCGMTSLOTS(request.size() * sizeof(int32_t)), request.data()) < 0) return {};
    request.erase(request.begin());
    return request;
}

bool EvdevDevice::keyDown(int key, bool fallback) const {
    unsigned char keys[KEY_MAX / 8 + 1] = {};
    if (m_fd < 0 || ioctl(m_fd, EVIOCGKEY(sizeof(keys)), keys) < 0) return fallback;
    return keys[key / 8] & (1 << (key % 8));
}

uint32_t EvdevDevice::timeMs(const input_event &e) const {
    if (!m_monotonic) return nowMs();
    return uint32_t((int64_t(e.input_event_sec) * 1000000 + e.input_event_usec - kStartUs) / 1000);
}

uint32_t EvdevDevice::nowMs() { return uint32_t((monotonicUs() - kStartUs) / 1000); }

void EvdevDevice::read() {
    input_event events[64];
    for (;;) {
        ssize_t n = ::read(m_fd, events, sizeof(events));
        if (n < 0 && errno == EINTR) continue;
        if (n < 0 && errno == EAGAIN) return;
        if (n <= 0) {
            // The device is gone: stop, or the notifier fires for ever.
            qWarning() << "Evdev: reading" << m_path << "failed:" << (n < 0 ? strerror(errno) : "end of file");
            m_notifier->setEnabled(false);
            return;
        }
        for (const input_event *e = events, *end = events + n / sizeof(input_event); e != end; ++e) {
            const bool report = e->type == EV_SYN && e->code == SYN_REPORT;
            if (e->type == EV_SYN && e->code == SYN_DROPPED) {
                m_dropped = true;
            } else if (!m_dropped) {
                input(*e);
            } else if (report) {
                // What came between SYN_DROPPED and this is the tail of a
                // report whose head was lost.
                m_dropped = false;
                qWarning() << "Evdev: events of" << m_path << "were dropped, reading its state again";
                resync();
            }
        }
    }
}

AxisMap::AxisMap(const QString &spec, const char *fallback) {
    if (parse(spec, &m_x, &m_y)) return;
    qWarning() << "Evdev: axis map must be two of u, v, 1-u, 1-v, like" << fallback << "- got" << spec;
    parse(QString::fromLatin1(fallback), &m_x, &m_y);
}

bool AxisMap::parse(const QString &spec, Term *x, Term *y) {
    static const QStringList names = {"u", "v", "1-u", "1-v"};  // in the order of Term
    const QStringList parts = spec.split(',');
    if (parts.size() != 2) return false;
    const int tx = names.indexOf(parts[0].trimmed().toLower());
    const int ty = names.indexOf(parts[1].trimmed().toLower());
    if (tx < 0 || ty < 0) return false;
    *x = Term(tx);
    *y = Term(ty);
    return true;
}

float AxisMap::term(Term which, float u, float v) {
    switch (which) {
    case U: return u;
    case V: return v;
    case OneMinusU: return 1.0f - u;
    default: return 1.0f - v;
    }
}

QPointF AxisMap::map(float u, float v) const {
    return QPointF(qBound(0.0f, term(m_x, u, v), 1.0f), qBound(0.0f, term(m_y, u, v), 1.0f));
}
