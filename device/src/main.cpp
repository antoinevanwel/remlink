// remlink-agent: runs on the reMarkable 2 while xochitl is frozen (see run.sh).
// Pen samples go out on stdout, images come in on stdin (docs/protocol.md).
#include "EpaperMode.h"
#include "InkCanvas.h"
#include "InputGrab.h"
#include "PenReader.h"
#include "Wire.h"
#include "XochitlScreen.h"
#include "protocol.h"

#include <QFile>
#include <QMutex>
#include <QMutexLocker>
#include <QGuiApplication>
#include <QQuickWindow>
#include <QScreen>
#include <QSocketNotifier>
#include <QTimer>

#include <atomic>
#include <cerrno>
#include <memory>
#include <csignal>
#include <cstring>
#include <sched.h>
#include <sys/mount.h>
#include <sys/socket.h>
#include <unistd.h>

#ifndef AGENT_VERSION
#define AGENT_VERSION "dev"
#endif

static QByteArray firmwareVersion() {
    QFile f("/etc/os-release");
    if (!f.open(QIODevice::ReadOnly)) return "unknown";
    for (const QByteArray &line : f.readAll().split('\n')) {
        if (line.startsWith("IMG_VERSION=")) return line.mid(12).replace('"', "");
    }
    return "unknown";
}

// The epaper scene graph takes single-instance locks in /tmp, which the
// frozen xochitl still holds. A private /tmp (own mount namespace, fresh
// tmpfs) gives the agent its own. Only ever while xochitl is frozen: the
// locks are what keeps two processes from driving the panel at once.
// Must run before any thread exists (unshare fails in a threaded process).
static bool usePrivateTmp() {
    if (unshare(CLONE_NEWNS) != 0 || mount(nullptr, "/", nullptr, MS_REC | MS_PRIVATE, nullptr) != 0 ||
        mount("tmpfs", "/tmp", "tmpfs", 0, nullptr) != 0) {
        qWarning() << "remlink-agent: no private /tmp:" << strerror(errno);
        return false;
    }
    return true;
}

// SIGTERM/SIGHUP/SIGINT end the session through the same path as BYE, so
// xochitl's screen is restored (run.sh asks a previous agent to quit with
// SIGTERM; a dropped SSH session sends SIGHUP).
static int quitPipe[2] = {-1, -1};
static void onQuitSignal(int) {
    char c = 1;
    (void)!::write(quitPipe[1], &c, 1);
}

int main(int argc, char *argv[]) {
    // Before anything can print: frames get the real stdout, fd 1 becomes stderr.
    int protoOut = Wire::takeStdout();
    std::signal(SIGPIPE, SIG_IGN);  // a dropped link shows up as EPIPE, handled below

    // Set by run.sh when it has frozen xochitl: its pid.
    const qint64 frozenXochitl = qEnvironmentVariableIntValue("REMLINK_FROZEN_XOCHITL");
    if (frozenXochitl > 0 && !usePrivateTmp()) return 2;

    QGuiApplication app(argc, argv);
    QSize screen = QGuiApplication::primaryScreen()->size();
    const int W = screen.width(), H = screen.height();
    qInfo() << "remlink-agent" << AGENT_VERSION << "screen" << W << "x" << H;

    QImage xochitlScreen;
    if (frozenXochitl > 0) {
        QString why;
        xochitlScreen = captureXochitlScreen(frozenXochitl, QSize(W, H), &why);
        if (xochitlScreen.isNull())
            qWarning() << "remlink-agent: cannot restore xochitl's screen at the end (" << why
                       << "); run.sh will restart it instead";
        else
            qInfo() << "remlink-agent: captured xochitl's screen";
    }

    QQuickWindow window;
    window.setColor(Qt::white);
    InkCanvas canvas(W, H, window.contentItem());
    canvas.setSize(QSizeF(W, H));
    // The epaper platform renders a plain shown window at screen size;
    // showFullScreen() never produced a frame.
    window.setGeometry(0, 0, W, H);
    window.show();
    int frames = 0;
    QObject::connect(&window, &QQuickWindow::frameSwapped, &window, [&frames] {
        if (++frames <= 3 || frames % 100 == 0) qInfo() << "remlink-agent: frame" << frames;
    }, Qt::DirectConnection);

    EpaperMode epaperMode(&window);
    Wire wire(STDIN_FILENO, protoOut);
    PenReader pen(qEnvironmentVariable("REMLINK_PEN_DEVICE", "/dev/input/event1"), W, H,
                  qEnvironmentVariable("REMLINK_PEN_MAP", "v,1-u"));
    if (!pen.isOpen()) return 2;
    // Touch and the power key are not used yet; take them so the frozen
    // xochitl does not replay them when it is thawed.
    QList<InputGrab *> grabs;
    for (const QString &dev : qEnvironmentVariable("REMLINK_GRAB_DEVICES", "/dev/input/event0,/dev/input/event2")
                                  .split(',', Qt::SkipEmptyParts))
        grabs.append(new InputGrab(dev.trimmed(), &app));

    // Pen samples arrive at a few hundred Hz; send them in small batches.
    QVector<PenSample> batch;
    QTimer flushTimer;
    flushTimer.setSingleShot(true);
    flushTimer.setInterval(8);
    auto flush = [&] {
        wire.sendPen(batch);
        batch.clear();
    };
    QObject::connect(&flushTimer, &QTimer::timeout, flush);
    QObject::connect(&pen, &PenReader::sample, [&](const PenSample &s) {
        epaperMode.penSample(s.flags & proto::kTouching, QPointF(s.x, s.y));
        canvas.penSample(s);
        batch.append(s);
        if (batch.size() >= 64) {
            flushTimer.stop();
            flush();
        } else if (!flushTimer.isActive()) {
            flushTimer.start();
        }
    });

    // An image is ACKed once a frame that carries it has been swapped to the
    // panel, not when it is copied in: the PC then sends at the pace the
    // panel takes them instead of queueing frames it never shows. A frame
    // already in flight when the image arrives does not carry it, only one
    // synchronized after it. Both signals come from the render thread (the
    // GUI thread is blocked for the sync), hence the lock.
    struct AckQueue {
        QMutex lock;
        QVector<uint32_t> pending;  // copied in, not yet in a synchronized frame
        QVector<uint32_t> synced;   // in the frame being rendered
    };
    auto acks = std::make_shared<AckQueue>();
    auto sendAcks = [&wire](const QVector<uint32_t> &seqs) {
        for (uint32_t seq : seqs) wire.sendAck(seq);
    };
    QObject::connect(&window, &QQuickWindow::afterSynchronizing, &app, [acks] {
        QMutexLocker l(&acks->lock);
        acks->synced += acks->pending;
        acks->pending.clear();
    }, Qt::DirectConnection);
    QObject::connect(&window, &QQuickWindow::frameSwapped, &app, [&wire, acks, sendAcks] {
        QVector<uint32_t> done;
        {
            QMutexLocker l(&acks->lock);
            done.swap(acks->synced);
        }
        if (!done.isEmpty())
            QMetaObject::invokeMethod(&wire, [sendAcks, done] { sendAcks(done); }, Qt::QueuedConnection);
    }, Qt::DirectConnection);
    // Should a frame never come, the PC would wait on its ACK for ever: after
    // a second without one, ACK whatever is queued.
    QTimer ackWatchdog;
    ackWatchdog.setSingleShot(true);
    ackWatchdog.setInterval(1000);
    QObject::connect(&ackWatchdog, &QTimer::timeout, [acks, sendAcks] {
        QVector<uint32_t> late;
        {
            QMutexLocker l(&acks->lock);
            late = acks->synced + acks->pending;
            acks->synced.clear();
            acks->pending.clear();
        }
        if (!late.isEmpty()) {
            qWarning() << "remlink-agent: no frame for" << late.size() << "image(s) in 1 s, ACKing anyway";
            sendAcks(late);
        }
    });

    QObject::connect(&wire, &Wire::image, [&, acks](uint32_t seq, const QRect &rect, const QByteArray &gray, uint8_t waveform) {
        epaperMode.fastImage(rect, waveform);
        if (!canvas.blit(rect, gray)) {
            wire.sendAck(seq);  // nothing of it on screen: no frame will carry it
            return;
        }
        {
            QMutexLocker l(&acks->lock);
            acks->pending.append(seq);
        }
        ackWatchdog.start();
    });
    QObject::connect(&wire, &Wire::clear, [&] { canvas.clearAll(); });
    QObject::connect(&wire, &Wire::setInk, [&](bool on) { canvas.setInk(on); });
    // Every way the session ends comes here. With xochitl's screen captured,
    // it is drawn back as the last frame and run.sh is told so through the
    // marker file it names (REMLINK_RESTORED_MARKER); without the marker,
    // run.sh restarts xochitl instead of thawing it onto a wrong screen.
    // Pen and PC input are ignored from here on. The epaper shutdown after
    // app.exec() waits for the refresh to finish.
    bool finishing = false;
    QTimer heartbeat;
    auto finish = [&](const char *reason) {
        if (finishing) return;
        finishing = true;
        qInfo() << "remlink-agent: ending session:" << reason;
        heartbeat.stop();
        QObject::disconnect(&pen, nullptr, nullptr, nullptr);
        QObject::disconnect(&wire, nullptr, nullptr, nullptr);
        if (xochitlScreen.isNull()) {
            app.quit();
            return;
        }
        canvas.showImage(xochitlScreen);
        // A frame already in flight could be swapped first: only one
        // synchronized after showImage() carries the image. (Both signals
        // come from the render thread, hence the atomic.)
        auto synced = std::make_shared<std::atomic<bool>>(false);
        QObject::connect(&window, &QQuickWindow::afterSynchronizing, &app, [synced] { *synced = true; },
                         Qt::DirectConnection);
        QObject::connect(&window, &QQuickWindow::frameSwapped, &app, [&, synced] {
            if (!*synced) return;
            QMetaObject::invokeMethod(&app, [&] {
                QFile marker(qEnvironmentVariable("REMLINK_RESTORED_MARKER"));
                if (!marker.fileName().isEmpty() && !marker.open(QIODevice::WriteOnly))
                    qWarning() << "remlink-agent: cannot write" << marker.fileName();
                qInfo() << "remlink-agent: xochitl's screen restored";
                app.quit();
            }, Qt::QueuedConnection);
        }, Qt::DirectConnection);
        QTimer::singleShot(5000, &app, [&] {
            qWarning() << "remlink-agent: restoring xochitl's screen timed out";
            app.quit();
        });
    };
    QObject::connect(&wire, &Wire::bye, [&] { finish("BYE"); });

    // Heartbeat: a link that dies without closing (WiFi gone, PC asleep)
    // never gives us EOF on stdin. Once the PC has sent a PING, a silence of
    // 10 s ends the session; run.sh then restores the stock UI.
    heartbeat.setSingleShot(true);
    heartbeat.setInterval(10000);
    QObject::connect(&heartbeat, &QTimer::timeout, [&] { finish("no PING from the PC for 10 s"); });
    QObject::connect(&wire, &Wire::ping, [&] { heartbeat.start(); });
    QObject::connect(&wire, &Wire::closed, [&] { finish("link closed"); });

    if (::socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, quitPipe) != 0) {
        qWarning() << "remlink-agent: socketpair:" << strerror(errno);
        return 2;
    }
    QSocketNotifier quitNotifier(quitPipe[0], QSocketNotifier::Read);
    QObject::connect(&quitNotifier, &QSocketNotifier::activated, [&] {
        char c;
        (void)!::read(quitPipe[0], &c, 1);
        finish("signal");
    });
    struct sigaction sa = {};
    sa.sa_handler = onQuitSignal;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = SA_RESTART;
    for (int sig : {SIGTERM, SIGHUP, SIGINT}) sigaction(sig, &sa, nullptr);

    wire.sendHello(W, H, firmwareVersion(), AGENT_VERSION);
    int rc = app.exec();
    qInfo() << "remlink-agent: exiting";
    return rc;
}
