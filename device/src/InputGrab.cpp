#include "InputGrab.h"

#include <QDebug>
#include <QSocketNotifier>

#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <linux/input.h>
#include <sys/ioctl.h>
#include <unistd.h>

bool grabInput(int fd, const QString &device) {
    if (ioctl(fd, EVIOCGRAB, 1) == 0) return true;
    qWarning() << "InputGrab: cannot grab" << device << strerror(errno);
    return false;
}

InputGrab::InputGrab(const QString &device, QObject *parent) : QObject(parent) {
    m_fd = ::open(device.toLocal8Bit().constData(), O_RDONLY | O_NONBLOCK | O_CLOEXEC);
    if (m_fd < 0) {
        qWarning() << "InputGrab: cannot open" << device << strerror(errno);
        return;
    }
    if (!grabInput(m_fd, device)) return;
    qInfo() << "InputGrab: grabbed" << device;
    m_notifier = new QSocketNotifier(m_fd, QSocketNotifier::Read, this);
    connect(m_notifier, &QSocketNotifier::activated, this, &InputGrab::drain);
}

InputGrab::~InputGrab() {
    if (m_fd >= 0) ::close(m_fd);
}

void InputGrab::drain() {
    input_event evs[64];
    while (::read(m_fd, evs, sizeof(evs)) > 0) {
    }
}
