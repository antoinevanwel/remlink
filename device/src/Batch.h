// Pen and touch samples arrive at a few hundred Hz: they are sent in small
// batches, a frame when 64 have gathered or 8 ms after the first.
#pragma once

#include <QTimer>
#include <QVector>

#include <functional>

template <typename Sample>
class Batch {
public:
    explicit Batch(std::function<void(const QVector<Sample> &)> send) : m_send(std::move(send)) {
        m_timer.setSingleShot(true);
        m_timer.setInterval(8);
        QObject::connect(&m_timer, &QTimer::timeout, &m_timer, [this] { flush(); });
    }

    void add(const Sample &s) {
        m_samples.append(s);
        if (m_samples.size() >= 64) flush();
        else if (!m_timer.isActive()) m_timer.start();
    }

private:
    void flush() {
        m_timer.stop();
        m_send(m_samples);
        m_samples.clear();
    }

    std::function<void(const QVector<Sample> &)> m_send;
    QVector<Sample> m_samples;
    QTimer m_timer;
};
