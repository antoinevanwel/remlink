// Tells when what has been painted is on the panel.
//
// A frame already in flight when something is painted does not carry it:
// only one synchronized afterwards does, and it is on the panel once it has
// been swapped. Both of those signals come from the render thread (the GUI
// thread is blocked for the sync), hence the lock.
#pragma once

#include <QMutex>
#include <QObject>
#include <QVector>

#include <functional>

class QQuickWindow;

class FrameWatch : public QObject {
public:
    // Must outlive `window`, whose render thread calls into it.
    explicit FrameWatch(QQuickWindow *window, QObject *parent = nullptr);

    // Calls `done` on the GUI thread, once: with true when a frame carrying
    // everything painted before this call has been swapped to the panel,
    // with false if none has after `timeoutMs` (a frame that never comes
    // must not hold up whoever waits).
    void whenShown(int timeoutMs, std::function<void(bool shown)> done);

private:
    struct Waiter {
        quint64 id;
        std::function<void(bool)> done;
    };

    void synchronized();
    void swapped();
    void expire(quint64 id);

    QMutex m_lock;
    QVector<Waiter> m_pending;  // painted, not yet in a synchronized frame
    QVector<Waiter> m_synced;   // in the frame being rendered
    quint64 m_nextId = 0;
};
