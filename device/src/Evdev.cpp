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
}  // namespace

EvdevDevice::EvdevDevice(const QString &path, QObject *parent) : QObject(parent), m_path(path) {
    m_fd = ::open(path.toLocal8Bit().constData(), O_RDONLY | O_NONBLOCK | O_CLOEXEC);
    if (m_fd < 0) {
        qWarning() << "Evdev: cannot open" << path << strerror(errno);
        return;
    }
    if (ioctl(m_fd, EVIOCGRAB, 1) == 0) qInfo() << "Evdev: grabbed" << path;
    else qWarning() << "Evdev: cannot grab" << path << strerror(errno);
    // Event timestamps on the clock of kStartUs; without it, events are
    // stamped as they are read.
    int clock = CLOCK_MONOTONIC;
    m_monotonic = ioctl(m_fd, EVIOCSCLOCKID, &clock) == 0;

    m_notifier = new QSocketNotifier(m_fd, QSocketNotifier::Read, this);
    connect(m_notifier, &QSocketNotifier::activated, this, &EvdevDevice::read);
}

EvdevDevice::~EvdevDevice() {
    if (m_fd >= 0) ::close(m_fd);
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
