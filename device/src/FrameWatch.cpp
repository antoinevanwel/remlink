#include "FrameWatch.h"

#include <QMutexLocker>
#include <QQuickWindow>
#include <QTimer>

#include <algorithm>

FrameWatch::FrameWatch(QQuickWindow *window, QObject *parent) : QObject(parent) {
    connect(window, &QQuickWindow::afterSynchronizing, this, [this] { synchronized(); }, Qt::DirectConnection);
    connect(window, &QQuickWindow::frameSwapped, this, [this] { swapped(); }, Qt::DirectConnection);
}

void FrameWatch::whenShown(int timeoutMs, std::function<void(bool)> done) {
    const quint64 id = m_nextId++;
    {
        QMutexLocker l(&m_lock);
        m_pending.append({id, std::move(done)});
    }
    QTimer::singleShot(timeoutMs, this, [this, id] { expire(id); });
}

void FrameWatch::synchronized() {
    QMutexLocker l(&m_lock);
    m_synced += m_pending;
    m_pending.clear();
}

void FrameWatch::swapped() {
    QVector<Waiter> shown;
    {
        QMutexLocker l(&m_lock);
        shown.swap(m_synced);
    }
    if (shown.isEmpty()) return;
    QMetaObject::invokeMethod(this, [shown] {
        for (const Waiter &w : shown) w.done(true);
    }, Qt::QueuedConnection);
}

// A waiter leaves the lists either here or in swapped(), so `done` runs once.
void FrameWatch::expire(quint64 id) {
    std::function<void(bool)> done;
    {
        QMutexLocker l(&m_lock);
        for (QVector<Waiter> *list : {&m_pending, &m_synced}) {
            auto it = std::find_if(list->begin(), list->end(), [id](const Waiter &w) { return w.id == id; });
            if (it == list->end()) continue;
            done = std::move(it->done);
            list->erase(it);
            break;
        }
    }
    if (done) done(false);
}
