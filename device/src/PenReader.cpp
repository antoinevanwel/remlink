#include "PenReader.h"
#include "InputGrab.h"
#include "protocol.h"

#include <QDebug>
#include <QStringList>

#include <cerrno>
#include <cstring>
#include <ctime>
#include <fcntl.h>
#include <linux/input.h>
#include <sys/ioctl.h>
#include <unistd.h>

namespace {
enum Term { U, V, OneMinusU, OneMinusV };

int parseTerm(const QString &s, int fallback) {
    QString t = s.trimmed().toLower();
    if (t == "u") return U;
    if (t == "v") return V;
    if (t == "1-u") return OneMinusU;
    if (t == "1-v") return OneMinusV;
    qWarning() << "PenReader: bad map term" << s << "- using default";
    return fallback;
}

int64_t monotonicUs() {
    timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return int64_t(ts.tv_sec) * 1000000 + ts.tv_nsec / 1000;
}
}  // namespace

PenReader::PenReader(const QString &device, int screenW, int screenH, const QString &map, QObject *parent)
    : QObject(parent), m_screenW(screenW), m_screenH(screenH) {
    m_termX = V;
    m_termY = OneMinusU;
    QStringList parts = map.split(',');
    if (parts.size() == 2) {
        m_termX = parseTerm(parts[0], V);
        m_termY = parseTerm(parts[1], OneMinusU);
    } else if (!map.isEmpty()) {
        qWarning() << "PenReader: map must be two terms like \"v,1-u\", got" << map;
    }

    m_startUs = monotonicUs();
    m_fd = ::open(device.toLocal8Bit().constData(), O_RDONLY | O_NONBLOCK | O_CLOEXEC);
    if (m_fd < 0) {
        qWarning() << "PenReader: cannot open" << device << strerror(errno);
        return;
    }
    // The pen is ours alone while the agent runs (see InputGrab.h).
    grabInput(m_fd, device);
    // Event timestamps on the same clock as m_startUs.
    int clk = CLOCK_MONOTONIC;
    ioctl(m_fd, EVIOCSCLOCKID, &clk);

    input_absinfo abs;
    if (ioctl(m_fd, EVIOCGABS(ABS_X), &abs) == 0 && abs.maximum > 0) m_maxX = abs.maximum;
    if (ioctl(m_fd, EVIOCGABS(ABS_Y), &abs) == 0 && abs.maximum > 0) m_maxY = abs.maximum;
    qInfo() << "PenReader:" << device << "max" << m_maxX << m_maxY << "map" << m_termX << m_termY;

    m_notifier = new QSocketNotifier(m_fd, QSocketNotifier::Read, this);
    connect(m_notifier, &QSocketNotifier::activated, this, &PenReader::readEvents);
}

PenReader::~PenReader() {
    if (m_fd >= 0) ::close(m_fd);
}

float PenReader::term(int which, float u, float v) const {
    switch (which) {
    case U: return u;
    case V: return v;
    case OneMinusU: return 1.0f - u;
    default: return 1.0f - v;
    }
}

void PenReader::readEvents() {
    input_event evs[64];
    for (;;) {
        ssize_t n = ::read(m_fd, evs, sizeof(evs));
        if (n < 0) {
            if (errno == EINTR) continue;
            if (errno != EAGAIN) qWarning() << "PenReader: read failed" << strerror(errno);
            return;
        }
        if (n == 0) return;
        int count = int(n / sizeof(input_event));
        for (int i = 0; i < count; ++i) {
            const input_event &e = evs[i];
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
                if (e.code == SYN_REPORT) {
                    m_eventUs = int64_t(e.input_event_sec) * 1000000 + e.input_event_usec;
                    emitSample();
                } else if (e.code == SYN_DROPPED) {
                    qWarning() << "PenReader: events dropped";
                }
                break;
            default:
                break;
            }
        }
    }
}

void PenReader::emitSample() {
    if (!m_dirty) return;
    m_dirty = false;

    float u = float(m_rawX) / float(m_maxX);
    float v = float(m_rawY) / float(m_maxY);
    PenSample s;
    s.tMs = uint32_t((m_eventUs - m_startUs) / 1000);
    s.x = qBound(0.0f, term(m_termX, u, v), 1.0f) * float(m_screenW);
    s.y = qBound(0.0f, term(m_termY, u, v), 1.0f) * float(m_screenH);
    s.pressure = uint16_t(qBound(0, m_pressure, 65535));
    s.tiltX = int16_t(qBound(-32768, m_tiltX, 32767));
    s.tiltY = int16_t(qBound(-32768, m_tiltY, 32767));
    s.distance = uint8_t(qBound(0, m_distance, 255));
    s.flags = (m_touching ? proto::kTouching : 0) | (m_eraser ? proto::kEraser : 0) |
              (m_inRange ? proto::kInRange : 0) | (m_side ? proto::kSideButton : 0);
    emit sample(s);
}
