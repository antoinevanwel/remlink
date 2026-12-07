#include "EpaperMode.h"

#include <QDebug>
#include <QMetaProperty>
#include <QQuickItem>
#include <QQuickWindow>
#include <QTimer>

#include <cstring>
#include <dlfcn.h>
#include <new>

namespace {
constexpr int kModePen = 0;
constexpr const char *kLib = "/usr/lib/plugins/scenegraph/libqsgepaper.so";
// EPScreenModeItem's size is not public. QQuickItem is a vtable pointer and a
// d-pointer; the subclass adds a few fields. 4 KiB is far more than enough.
constexpr size_t kItemStorage = 4096;
// Pen-mode tile size, and how far from the pen tiles are switched (more than
// the widest ink, the eraser's 12 px radius, so a stroke along a tile edge
// is all in Pen mode).
constexpr int kTile = 128;
constexpr qreal kReach = 16;
}  // namespace

EpaperMode::EpaperMode(QQuickWindow *window, QObject *parent) : QObject(parent), m_window(window) {
    QByteArray s = qgetenv("REMLINK_PEN_STRATEGY");
    if (qEnvironmentVariableIsSet("REMLINK_NO_PEN_MODE") || s == "off") m_strategy = Off;
    else if (s == "global") m_strategy = Global;
    else m_strategy = Item;
    if (m_strategy == Off) {
        m_resolved = true;  // available stays false
        qInfo() << "EpaperMode: pen mode off";
    }
    connect(window, &QQuickWindow::frameSwapped, this, &EpaperMode::onFrameSwapped, Qt::QueuedConnection);
}

bool EpaperMode::resolve() {
    if (m_resolved) return m_available;
    m_resolved = true;
    // RTLD_NOLOAD: only the copy Qt already loaded, never a second instance.
    void *lib = dlopen(kLib, RTLD_NOW | RTLD_NOLOAD);
    if (!lib) {
        qWarning() << "EpaperMode: epaper backend not loaded, no pen mode:" << dlerror();
        return false;
    }
    m_available = m_strategy == Item ? resolveItem(lib) : resolveGlobal(lib);
    if (!m_available && m_strategy == Item) {
        qWarning() << "EpaperMode: item strategy unavailable, falling back to global";
        m_strategy = Global;
        m_available = resolveGlobal(lib);
    }
    qInfo() << "EpaperMode: pen mode" << (m_available ? (m_strategy == Item ? "via screen mode item" : "via global mode") : "unavailable");
    return m_available;
}

bool EpaperMode::resolveItem(void *lib) {
    m_ctor = reinterpret_cast<void (*)(void *, QQuickItem *)>(dlsym(lib, "_ZN16EPScreenModeItemC1EP10QQuickItem"));
    if (!m_ctor) return false;
    // Probe with the first tile; it also tells the idle mode.
    QQuickItem *first = tile(0);
    if (!first) return false;
    bool ok = false;
    int mode = first->property("mode").toInt(&ok);
    if (ok) m_idleMode = mode;
    qInfo() << "EpaperMode: screen mode tiles of" << kTile << "px, idle mode" << m_idleMode;
    return true;
}

QQuickItem *EpaperMode::tile(int key) {
    if (QQuickItem *t = m_tiles.value(key)) return t;
    void *mem = ::operator new(kItemStorage);
    std::memset(mem, 0, kItemStorage);
    m_ctor(mem, m_window->contentItem());
    // Single inheritance from QQuickItem: the object starts with it.
    auto *item = static_cast<QQuickItem *>(mem);
    if (qstrcmp(item->metaObject()->className(), "EPScreenModeItem") != 0) {
        qWarning() << "EpaperMode: unexpected class" << item->metaObject()->className();
        return nullptr;  // leak the storage rather than touch an object we do not understand
    }
    int cols = (m_window->width() + kTile - 1) / kTile;
    item->setPosition(QPointF((key % cols) * kTile, (key / cols) * kTile));
    item->setSize(QSizeF(kTile, kTile));
    m_tiles.insert(key, item);
    return item;
}

bool EpaperMode::resolveGlobal(void *lib) {
    auto instance = reinterpret_cast<void *(*)()>(dlsym(lib, "_ZN13EPFramebuffer8instanceEv"));
    m_push = reinterpret_cast<void (*)(void *, int)>(dlsym(lib, "_ZN13EPFramebuffer20pushGlobalScreenModeE12EPScreenMode"));
    m_pop = reinterpret_cast<void (*)(void *)>(dlsym(lib, "_ZN13EPFramebuffer19popGlobalScreenModeEv"));
    if (!instance || !m_push || !m_pop) return false;
    m_fb = instance();
    return m_fb != nullptr;
}

void EpaperMode::enter(QPointF pos) {
    if (m_strategy == Item) cover(pos);
    else m_push(m_fb, kModePen);
    m_active = true;
}

void EpaperMode::cover(QPointF pos) {
    int cols = (m_window->width() + kTile - 1) / kTile;
    int rows = (m_window->height() + kTile - 1) / kTile;
    int c0 = qBound(0, int((pos.x() - kReach) / kTile), cols - 1), c1 = qBound(0, int((pos.x() + kReach) / kTile), cols - 1);
    int r0 = qBound(0, int((pos.y() - kReach) / kTile), rows - 1), r1 = qBound(0, int((pos.y() + kReach) / kTile), rows - 1);
    for (int r = r0; r <= r1; ++r) {
        for (int c = c0; c <= c1; ++c) {
            int key = r * cols + c;
            if (m_penTiles.contains(key)) continue;
            QQuickItem *t = tile(key);
            if (!t) continue;
            // A write through the meta-property converts the int to the item's Mode enum.
            t->setProperty("mode", kModePen);
            m_penTiles.append(key);
        }
    }
}

void EpaperMode::penSample(bool touching, QPointF pos) {
    if (touching) {
        m_leavePending = false;
        if (!m_active) {
            if (resolve()) enter(pos);
        } else if (m_strategy == Item) {
            cover(pos);
        }
    } else if (m_active && !m_leavePending) {
        m_leavePending = true;
        m_framesSinceLift = 0;
        // If no further frame comes (nothing left to repaint), leave anyway.
        QTimer::singleShot(300, this, [this] { leave(); });
    }
}

void EpaperMode::onFrameSwapped() {
    // The frame that carries the final segment may already be in flight when
    // the pen lifts; wait for one more before going back to grayscale.
    if (!m_leavePending || ++m_framesSinceLift < 2) return;
    leave();
}

void EpaperMode::leave() {
    if (!m_leavePending) return;
    m_leavePending = false;
    m_active = false;
    if (m_strategy == Item) {
        for (int key : m_penTiles) m_tiles.value(key)->setProperty("mode", m_idleMode);
        m_penTiles.clear();
    } else {
        m_pop(m_fb);
    }
}
