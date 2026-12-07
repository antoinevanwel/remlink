// Takes an evdev device for the agent alone (EVIOCGRAB) and discards its
// events. xochitl is frozen during a session, not stopped (run.sh), and it
// keeps its input devices open: without the grab, the kernel queues every
// tap and stroke for it and the thawed xochitl replays them into whatever
// document is open. The grab ends when the fd closes, so also when the
// agent dies.
#pragma once

#include <QObject>
#include <QString>

class QSocketNotifier;

class InputGrab : public QObject {
    Q_OBJECT
public:
    InputGrab(const QString &device, QObject *parent = nullptr);
    ~InputGrab() override;

private:
    void drain();

    int m_fd = -1;
    QSocketNotifier *m_notifier = nullptr;
};

// Grabs an already open evdev fd; logs and returns false on failure.
bool grabInput(int fd, const QString &device);
