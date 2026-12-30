#include "Wire.h"
#include "protocol.h"

#include <QDebug>

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <unistd.h>
#include <zlib.h>

namespace {
constexpr int kMaxOutBuffer = 4 << 20;  // beyond this, pen and touch frames are dropped

void putU8(QByteArray &b, uint8_t v) { b.append(char(v)); }
void putU16(QByteArray &b, uint16_t v) { b.append(char(v & 0xff)).append(char(v >> 8)); }
void putI16(QByteArray &b, int16_t v) { putU16(b, uint16_t(v)); }
void putU32(QByteArray &b, uint32_t v) {
    for (int i = 0; i < 4; ++i) b.append(char((v >> (8 * i)) & 0xff));
}
void putStr(QByteArray &b, const QByteArray &s) {
    QByteArray t = s.left(255);
    putU8(b, uint8_t(t.size()));
    b.append(t);
}
uint16_t getU16(const char *p) { return uint16_t(uint8_t(p[0]) | (uint8_t(p[1]) << 8)); }
uint32_t getU32(const char *p) {
    return uint32_t(uint8_t(p[0])) | (uint32_t(uint8_t(p[1])) << 8) | (uint32_t(uint8_t(p[2])) << 16) |
           (uint32_t(uint8_t(p[3])) << 24);
}
uint16_t subpixels(float px) { return uint16_t(qBound(0.0f, px * proto::kSubpixel, 65535.0f)); }
void setNonBlocking(int fd) { fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK); }

// The w*h gray bytes of an IMAGE, or a null array when `data` does not hold
// them (said in the log, except for an empty rect).
QByteArray decodeGray(uint8_t encoding, const char *data, uint32_t dataLen, uint64_t expected) {
    if (expected == 0) return {};
    if (expected > proto::kMaxFrame) {
        qWarning() << "Wire: IMAGE of" << expected << "pixels is too large";
        return {};
    }
    if (encoding == proto::kEncodingRaw) {
        if (dataLen == expected) return QByteArray(data, qsizetype(dataLen));
        qWarning() << "Wire: IMAGE raw size" << dataLen << "!=" << expected;
    } else if (encoding == proto::kEncodingZlib) {
        QByteArray gray(qsizetype(expected), Qt::Uninitialized);
        uLongf outLen = uLongf(expected);
        int rc = uncompress(reinterpret_cast<Bytef *>(gray.data()), &outLen, reinterpret_cast<const Bytef *>(data),
                            uLong(dataLen));
        if (rc == Z_OK && outLen == expected) return gray;
        qWarning() << "Wire: IMAGE inflate failed rc" << rc << "len" << outLen << "expected" << expected;
    } else {
        qWarning() << "Wire: IMAGE unknown encoding" << encoding;
    }
    return {};
}
}  // namespace

int Wire::takeStdout() {
    int fd = fcntl(STDOUT_FILENO, F_DUPFD_CLOEXEC, 3);
    dup2(STDERR_FILENO, STDOUT_FILENO);
    return fd;
}

Wire::Wire(int inFd, int outFd, QObject *parent) : QObject(parent), m_in(inFd), m_out(outFd) {
    setNonBlocking(m_in);
    setNonBlocking(m_out);
    m_readN = new QSocketNotifier(m_in, QSocketNotifier::Read, this);
    m_writeN = new QSocketNotifier(m_out, QSocketNotifier::Write, this);
    m_writeN->setEnabled(false);
    connect(m_readN, &QSocketNotifier::activated, this, &Wire::onReadable);
    connect(m_writeN, &QSocketNotifier::activated, this, &Wire::onWritable);
}

void Wire::sendHello(int width, int height, const QByteArray &fw, const QByteArray &serverVersion) {
    QByteArray p;
    p.append("RMKD", 4);
    putU8(p, proto::kVersion);
    putU16(p, uint16_t(width));
    putU16(p, uint16_t(height));
    putStr(p, fw);
    putStr(p, serverVersion);
    queue(proto::kHello, p, false);
}

void Wire::sendPen(const QVector<PenSample> &samples) {
    if (samples.isEmpty()) return;
    QByteArray p;
    p.reserve(2 + samples.size() * 16);
    putU16(p, uint16_t(samples.size()));
    for (const PenSample &s : samples) {
        putU32(p, s.tMs);
        putU16(p, subpixels(s.x));
        putU16(p, subpixels(s.y));
        putU16(p, s.pressure);
        putI16(p, s.tiltX);
        putI16(p, s.tiltY);
        putU8(p, s.distance);
        putU8(p, s.flags);
    }
    queue(proto::kPen, p, true);
}

void Wire::sendTouch(const QVector<TouchSample> &samples) {
    if (samples.isEmpty()) return;
    QByteArray p;
    p.reserve(2 + samples.size() * 12);
    putU16(p, uint16_t(samples.size()));
    for (const TouchSample &s : samples) {
        putU32(p, s.tMs);
        putU16(p, subpixels(s.x));
        putU16(p, subpixels(s.y));
        putU8(p, s.pressure);
        putU8(p, s.size);
        putU8(p, s.id);
        putU8(p, s.flags);
    }
    queue(proto::kTouch, p, true);
}

void Wire::sendAck(uint32_t seq) {
    QByteArray p;
    putU32(p, seq);
    queue(proto::kAck, p, false);
}

void Wire::sendPower() { queue(proto::kPower, {}, false); }

void Wire::queue(uint8_t type, const QByteArray &payload, bool droppable) {
    if (m_closed) return;
    if (droppable && m_outBuf.size() > kMaxOutBuffer) {
        if (m_dropped++ % 100 == 0) qWarning() << "Wire: PC is not reading, dropping pen and touch frames";
        return;
    }
    putU32(m_outBuf, uint32_t(payload.size() + 1));
    putU8(m_outBuf, type);
    m_outBuf.append(payload);
    flush();
}

void Wire::flush() {
    while (!m_outBuf.isEmpty()) {
        ssize_t n = ::write(m_out, m_outBuf.constData(), size_t(m_outBuf.size()));
        if (n > 0) {
            m_outBuf.remove(0, int(n));
            continue;
        }
        if (n < 0 && errno == EINTR) continue;
        if (n < 0 && errno == EAGAIN) {
            m_writeN->setEnabled(true);
            return;
        }
        qWarning() << "Wire: stdout write failed" << strerror(errno);
        close();
        return;
    }
    m_writeN->setEnabled(false);
}

// Both notifiers off: a dead fd would keep firing them.
void Wire::close() {
    if (m_closed) return;
    m_closed = true;
    m_readN->setEnabled(false);
    m_writeN->setEnabled(false);
    m_outBuf.clear();
    emit closed();
}

void Wire::onWritable() { flush(); }

void Wire::onReadable() {
    char buf[64 * 1024];
    for (;;) {
        ssize_t n = ::read(m_in, buf, sizeof(buf));
        if (n > 0) {
            m_inBuf.append(buf, int(n));
            continue;
        }
        if (n < 0 && errno == EINTR) continue;
        if (n < 0 && errno == EAGAIN) break;
        close();  // EOF or a real error: the PC side is gone
        return;
    }

    int off = 0;
    while (m_inBuf.size() - off >= 5) {
        const char *p = m_inBuf.constData() + off;
        uint32_t len = getU32(p);
        if (len == 0 || len > proto::kMaxFrame) {
            qWarning() << "Wire: bad frame length" << len << "- closing";
            close();
            return;
        }
        if (uint32_t(m_inBuf.size() - off - 4) < len) break;
        handleFrame(uint8_t(p[4]), p + 5, len - 1);
        off += 4 + int(len);
    }
    if (off > 0) m_inBuf.remove(0, off);
}

void Wire::handleFrame(uint8_t type, const char *p, uint32_t n) {
    switch (type) {
    case proto::kImage: {
        if (n < 14) break;
        const uint32_t seq = getU32(p);
        const QRect rect(getU16(p + 4), getU16(p + 6), getU16(p + 8), getU16(p + 10));
        const uint8_t encoding = uint8_t(p[12]), waveform = uint8_t(p[13]);
        const QByteArray gray = decodeGray(encoding, p + 14, n - 14, uint64_t(rect.width()) * uint64_t(rect.height()));
        // Every IMAGE gets its ACK, or a PC pacing itself on them would
        // wait for ever.
        if (gray.isNull()) sendAck(seq);
        else emit image(seq, rect, gray, waveform);
        break;
    }
    case proto::kClear: emit clear(n >= 1 ? uint8_t(p[0]) : proto::kWaveformAuto); break;
    case proto::kSetInk: {
        if (n < 1) break;
        QVector<QRect> area;
        const uint32_t count = n >= 3 ? getU16(p + 1) : 0;
        if (count > 0 && n < 3 + count * 8) {
            qWarning() << "Wire: SET_INK of" << n << "bytes does not hold" << count << "rectangles";
            break;
        }
        for (const char *r = p + 3, *end = r + count * 8; r != end; r += 8)
            area.append(QRect(getU16(r), getU16(r + 2), getU16(r + 4), getU16(r + 6)));
        emit setInk(p[0] != 0, area);
        break;
    }
    case proto::kBye: emit bye(); break;
    case proto::kPing: emit ping(); break;
    default: break;  // unknown: skip
    }
}
