#include "Wire.h"
#include "protocol.h"

#include <QDebug>

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <unistd.h>
#include <zlib.h>

namespace {
constexpr int kMaxOutBuffer = 4 << 20;  // beyond this, pen frames are dropped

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
void setNonBlocking(int fd) { fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK); }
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

void Wire::sendHello(int width, int height, const QByteArray &fw, const QByteArray &agentVersion) {
    QByteArray p;
    p.append("RMKD", 4);
    putU8(p, proto::kVersion);
    putU16(p, uint16_t(width));
    putU16(p, uint16_t(height));
    putStr(p, fw);
    putStr(p, agentVersion);
    queue(proto::kHello, p, false);
}

void Wire::sendPen(const QVector<PenSample> &samples) {
    if (samples.isEmpty()) return;
    QByteArray p;
    p.reserve(2 + samples.size() * 16);
    putU16(p, uint16_t(samples.size()));
    for (const PenSample &s : samples) {
        putU32(p, s.tMs);
        putU16(p, uint16_t(qBound(0.0f, s.x * proto::kSubpixel, 65535.0f)));
        putU16(p, uint16_t(qBound(0.0f, s.y * proto::kSubpixel, 65535.0f)));
        putU16(p, s.pressure);
        putI16(p, s.tiltX);
        putI16(p, s.tiltY);
        putU8(p, s.distance);
        putU8(p, s.flags);
    }
    queue(proto::kPen, p, true);
}

void Wire::sendAck(uint32_t seq) {
    QByteArray p;
    putU32(p, seq);
    queue(proto::kAck, p, false);
}

void Wire::queue(uint8_t type, const QByteArray &payload, bool droppable) {
    if (m_closed) return;
    if (droppable && m_outBuf.size() > kMaxOutBuffer) {
        if (m_droppedPen++ % 100 == 0) qWarning() << "Wire: PC is not reading, dropping pen frames";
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
        m_closed = true;
        emit closed();
        return;
    }
    m_writeN->setEnabled(false);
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
        // EOF or a real error: the PC side is gone.
        m_readN->setEnabled(false);
        m_closed = true;
        emit closed();
        return;
    }

    int off = 0;
    while (m_inBuf.size() - off >= 5) {
        const char *p = m_inBuf.constData() + off;
        uint32_t len = getU32(p);
        if (len == 0 || len > proto::kMaxFrame) {
            qWarning() << "Wire: bad frame length" << len << "- closing";
            m_readN->setEnabled(false);
            m_closed = true;
            emit closed();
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
        uint32_t seq = getU32(p);
        QRect rect(getU16(p + 4), getU16(p + 6), getU16(p + 8), getU16(p + 10));
        uint8_t encoding = uint8_t(p[12]);
        uint8_t waveform = uint8_t(p[13]);
        const char *data = p + 14;
        uint32_t dataLen = n - 14;
        qsizetype expected = qsizetype(rect.width()) * rect.height();
        if (rect.isEmpty()) {
            sendAck(seq);
            break;
        }
        QByteArray gray;
        if (encoding == proto::kEncodingRaw) {
            if (qsizetype(dataLen) != expected) {
                qWarning() << "Wire: IMAGE raw size" << dataLen << "!=" << expected;
                break;
            }
            gray = QByteArray(data, int(dataLen));
        } else if (encoding == proto::kEncodingZlib) {
            gray.resize(expected);
            uLongf outLen = uLongf(expected);
            int rc = uncompress(reinterpret_cast<Bytef *>(gray.data()), &outLen,
                                reinterpret_cast<const Bytef *>(data), uLong(dataLen));
            if (rc != Z_OK || qsizetype(outLen) != expected) {
                qWarning() << "Wire: IMAGE inflate failed rc" << rc << "len" << outLen << "expected" << expected;
                break;
            }
        } else {
            qWarning() << "Wire: IMAGE unknown encoding" << encoding;
            break;
        }
        emit image(seq, rect, gray, waveform);
        break;
    }
    case proto::kClear: emit clear(); break;
    case proto::kSetInk:
        if (n >= 1) emit setInk(p[0] != 0);
        break;
    case proto::kBye: emit bye(); break;
    case proto::kPing: emit ping(); break;
    default: break;  // unknown: skip
    }
}
