// remlink-server: runs on the reMarkable 2 while xochitl is frozen (see run.sh).
// Pen and touch samples go out on stdout, images come in on stdin
// (docs/protocol.md).
#include "Batch.h"
#include "EpaperMode.h"
#include "Evdev.h"
#include "FrameWatch.h"
#include "InkCanvas.h"
#include "PenReader.h"
#include "PowerKey.h"
#include "TouchReader.h"
#include "Wire.h"
#include "XochitlScreen.h"

#include <QFile>
#include <QGuiApplication>
#include <QQuickWindow>
#include <QScreen>
#include <QSocketNotifier>
#include <QTimer>

#include <cerrno>
#include <csignal>
#include <cstring>
#include <functional>
#include <sched.h>
#include <sys/mount.h>
#include <sys/socket.h>
#include <unistd.h>

#ifndef SERVER_VERSION
#define SERVER_VERSION "dev"
#endif

namespace {
QByteArray firmwareVersion() {
    QFile f("/etc/os-release");
    if (!f.open(QIODevice::ReadOnly)) return "unknown";
    for (const QByteArray &line : f.readAll().split('\n')) {
        if (line.startsWith("IMG_VERSION=")) return line.mid(12).replace('"', "");
    }
    return "unknown";
}

// The epaper scene graph takes single-instance locks in /tmp, which the
// frozen xochitl still holds. A private /tmp (own mount namespace, fresh
// tmpfs) gives the server its own. Only ever while xochitl is frozen: the
// locks are what keeps two processes from driving the panel at once.
// Must run before any thread exists (unshare fails in a threaded process).
bool usePrivateTmp() {
    if (unshare(CLONE_NEWNS) != 0 || mount(nullptr, "/", nullptr, MS_REC | MS_PRIVATE, nullptr) != 0 ||
        mount("tmpfs", "/tmp", "tmpfs", 0, nullptr) != 0) {
        qWarning() << "remlink-server: no private /tmp:" << strerror(errno);
        return false;
    }
    return true;
}

// The frozen xochitl's screen, to draw back at the end of the session, or a
// null image when it cannot be had.
QImage frozenScreen(qint64 xochitlPid, QSize size) {
    QString why;
    QImage image = captureXochitlScreen(xochitlPid, size, &why);
    if (image.isNull())
        qWarning() << "remlink-server: cannot restore xochitl's screen at the end (" << why
                   << "); run.sh will restart it instead";
    else
        qInfo() << "remlink-server: captured xochitl's screen";
    return image;
}

int quitPipe[2] = {-1, -1};
void onQuitSignal(int) {
    char c = 1;
    (void)!::write(quitPipe[1], &c, 1);
}

// Calls `quit` on the GUI thread when SIGTERM, SIGHUP or SIGINT arrives
// (run.sh asks a previous server to quit with SIGTERM; a dropped SSH session
// sends SIGHUP), so a signal ends the session the way BYE does.
bool watchQuitSignals(QObject *owner, std::function<void()> quit) {
    if (::socketpair(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0, quitPipe) != 0) {
        qWarning() << "remlink-server: socketpair:" << strerror(errno);
        return false;
    }
    auto *notifier = new QSocketNotifier(quitPipe[0], QSocketNotifier::Read, owner);
    QObject::connect(notifier, &QSocketNotifier::activated, owner, [quit] {
        char c;
        (void)!::read(quitPipe[0], &c, 1);
        quit();
    });
    struct sigaction sa = {};
    sa.sa_handler = onQuitSignal;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = SA_RESTART;
    for (int sig : {SIGTERM, SIGHUP, SIGINT}) sigaction(sig, &sa, nullptr);
    return true;
}
}  // namespace

int main(int argc, char *argv[]) {
    // Before anything can print: frames get the real stdout, fd 1 becomes stderr.
    int protoOut = Wire::takeStdout();
    std::signal(SIGPIPE, SIG_IGN);  // a dropped link shows up as EPIPE, which Wire handles

    // Set by run.sh when it has frozen xochitl: its pid.
    const qint64 frozenXochitl = qEnvironmentVariableIntValue("REMLINK_FROZEN_XOCHITL");
    if (frozenXochitl > 0 && !usePrivateTmp()) return 2;

    QGuiApplication app(argc, argv);
    const QSize screen = QGuiApplication::primaryScreen()->size();
    qInfo() << "remlink-server" << SERVER_VERSION << "screen" << screen.width() << "x" << screen.height();

    const QImage xochitlScreen = frozenXochitl > 0 ? frozenScreen(frozenXochitl, screen) : QImage();

    QQuickWindow window;
    window.setColor(Qt::white);
    InkCanvas canvas(screen.width(), screen.height(), window.contentItem());
    canvas.setSize(screen);
    // The epaper platform renders a plain shown window at screen size;
    // showFullScreen() never produced a frame.
    window.setGeometry(QRect(QPoint(0, 0), screen));
    window.show();
    int frameCount = 0;
    QObject::connect(&window, &QQuickWindow::frameSwapped, &window, [&frameCount] {
        if (++frameCount <= 3 || frameCount % 100 == 0) qInfo() << "remlink-server: frame" << frameCount;
    }, Qt::DirectConnection);
    auto *frames = new FrameWatch(&window, &app);  // the app's, so it outlives the window

    EpaperMode epaperMode(&window);
    Wire wire(STDIN_FILENO, protoOut);
    PenReader pen(qEnvironmentVariable("REMLINK_PEN_DEVICE", "/dev/input/event1"), screen,
                  qEnvironmentVariable("REMLINK_PEN_MAP", "v,1-u"));
    if (!pen.isOpen()) return 2;
    TouchReader touch(qEnvironmentVariable("REMLINK_TOUCH_DEVICE", "/dev/input/event2"), screen,
                      qEnvironmentVariable("REMLINK_TOUCH_MAP", "u,1-v"));
    if (!touch.isOpen()) qWarning() << "remlink-server: no touchscreen, going on without touch";
    Batch<PenSample> penBatch([&](const QVector<PenSample> &samples) { wire.sendPen(samples); });
    QObject::connect(&pen, &PenReader::sample, [&](const PenSample &s) {
        // Pen mode only where the stroke is drawn: elsewhere (a tap on a
        // button of the PC's page) the switch would only flash the tiles.
        const bool inking = canvas.penSample(s);
        epaperMode.penSample(inking, QPointF(s.x, s.y));
        penBatch.add(s);
    });
    Batch<TouchSample> touchBatch([&](const QVector<TouchSample> &samples) { wire.sendTouch(samples); });
    QObject::connect(&touch, &TouchReader::sample, [&](const TouchSample &s) { touchBatch.add(s); });

    QObject::connect(&wire, &Wire::image, [&](uint32_t seq, const QRect &rect, const QByteArray &gray, uint8_t waveform) {
        epaperMode.fastImage(rect, waveform);
        if (!canvas.blit(rect, gray)) {
            wire.sendAck(seq);  // nothing of it on screen: no frame will carry it
            return;
        }
        // ACKed once it is on the panel, not when it is copied in: the PC
        // then sends at the pace the panel takes images instead of queueing
        // frames it never shows.
        // The pen's samples go first: the PC then knows at the ACK of all
        // ink that the image can have wiped.
        frames->whenShown(1000, [&wire, &penBatch, seq](bool shown) {
            if (!shown) qWarning() << "remlink-server: no frame for image" << seq << "in 1 s, ACKing anyway";
            penBatch.flush();
            wire.sendAck(seq);
        });
    });
    QObject::connect(&wire, &Wire::clear, [&](uint8_t waveform) {
        epaperMode.fastImage(QRect(QPoint(0, 0), screen), waveform);
        canvas.clearAll();
    });
    QObject::connect(&wire, &Wire::setInk, [&](bool on, const QVector<QRect> &area) {
        if (on && !area.isEmpty()) qInfo() << "remlink-server: ink in" << area;
        else qInfo() << "remlink-server: ink" << (on ? "everywhere" : "off");
        canvas.setInk(on, area);
    });

    // Every way the session ends comes here. With xochitl's screen captured,
    // it is drawn back as the last frame and run.sh is told so through the
    // marker file it names (REMLINK_RESTORED_MARKER); without the marker,
    // run.sh restarts xochitl instead of thawing it onto a wrong screen.
    // Pen, touch and PC input are ignored from here on. The epaper shutdown
    // after app.exec() waits for the refresh to finish.
    bool finishing = false;
    QTimer heartbeat;
    auto finish = [&](const char *reason) {
        if (finishing) return;
        finishing = true;
        qInfo() << "remlink-server: ending session:" << reason;
        heartbeat.stop();
        pen.disconnect();
        touch.disconnect();
        wire.disconnect();
        if (xochitlScreen.isNull()) {
            app.quit();
            return;
        }
        canvas.showImage(xochitlScreen);
        frames->whenShown(5000, [&app](bool shown) {
            if (shown) {
                QFile marker(qEnvironmentVariable("REMLINK_RESTORED_MARKER"));
                if (!marker.fileName().isEmpty() && !marker.open(QIODevice::WriteOnly))
                    qWarning() << "remlink-server: cannot write" << marker.fileName();
                qInfo() << "remlink-server: xochitl's screen restored";
            } else {
                qWarning() << "remlink-server: restoring xochitl's screen timed out";
            }
            app.quit();
        });
    };
    QObject::connect(&wire, &Wire::bye, [&] { finish("BYE"); });
    QObject::connect(&wire, &Wire::closed, [&] { finish("link closed"); });

    // The power button ends the session. The PC is told, or it would take the
    // dropped link for an accident and connect again.
    for (const QString &device : qEnvironmentVariable("REMLINK_GRAB_DEVICES", "/dev/input/event0").split(',', Qt::SkipEmptyParts))
        QObject::connect(new PowerKey(device.trimmed(), &app), &PowerKey::pressed, [&] {
            if (finishing) return;
            wire.sendPower();
            finish("power button");
        });

    // Heartbeat: a link that dies without closing (WiFi gone, PC asleep)
    // never gives us EOF on stdin. Once the PC has sent a PING, a silence of
    // 10 s ends the session; run.sh then restores the stock UI.
    heartbeat.setSingleShot(true);
    heartbeat.setInterval(10000);
    QObject::connect(&heartbeat, &QTimer::timeout, [&] { finish("no PING from the PC for 10 s"); });
    QObject::connect(&wire, &Wire::ping, [&] { heartbeat.start(); });

    if (!watchQuitSignals(&app, [&] { finish("signal"); })) return 2;

    wire.sendHello(screen.width(), screen.height(), firmwareVersion(), SERVER_VERSION);
    int rc = app.exec();
    qInfo() << "remlink-server: exiting";
    return rc;
}
