// Frames in and out over the SSH session (docs/protocol.md). Reads stdin and
// writes a private duplicate of stdout, both non-blocking, so a slow or stalled
// PC never blocks the UI thread: pen and touch frames are dropped when the
// outgoing buffer backs up, never queued without bound.
#pragma once

#include "PenReader.h"
#include "TouchReader.h"

#include <QByteArray>
#include <QObject>
#include <QRect>
#include <QSocketNotifier>
#include <QVector>

class Wire : public QObject {
    Q_OBJECT
public:
    // Moves the real stdout to a private fd and points fd 1 at stderr, so a
    // library that prints to stdout cannot corrupt the frame stream. Call
    // before anything else writes output.
    static int takeStdout();

    Wire(int inFd, int outFd, QObject *parent = nullptr);

    void sendHello(int width, int height, const QByteArray &fw, const QByteArray &serverVersion);
    void sendPen(const QVector<PenSample> &samples);
    void sendTouch(const QVector<TouchSample> &samples);
    void sendAck(uint32_t seq);
    void sendPower();

signals:
    // `gray` holds w*h bytes of 8-bit gray for `rect` (already decoded). An
    // IMAGE that cannot be decoded is ACKed here and never gets this far.
    void image(uint32_t seq, const QRect &rect, const QByteArray &gray, uint8_t waveform);
    void clear(uint8_t waveform);
    // Where the server draws the pen's ink: nowhere (off), or in `area`, an
    // empty one being the whole screen.
    void setInk(bool on, const QVector<QRect> &area);
    void bye();
    void ping();
    void closed();  // stdin reached EOF, or either way failed: the PC is gone

private:
    void onReadable();
    void onWritable();
    void handleFrame(uint8_t type, const char *p, uint32_t n);
    void queue(uint8_t type, const QByteArray &payload, bool droppable);
    void flush();
    void close();

    int m_in, m_out;
    QSocketNotifier *m_readN, *m_writeN;
    QByteArray m_inBuf, m_outBuf;
    bool m_closed = false;
    int m_dropped = 0;
};
