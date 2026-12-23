// Switches the e-paper refresh mode for pen strokes. Small updates in the
// default mode queue behind overlapping ones still refreshing, so a stroke
// first shows up dashed; the Pen mode (what xochitl uses for ink) is a fast
// black/white waveform without that effect.
//
// libqsgepaper.so ships no header; its Qt meta-info (device/probe) gives the
// modes: Pen=0, Mono=1, Animation=2, UI=3, Content=4, Sleep=5, Overlay=6.
// Two strategies, picked with REMLINK_PEN_STRATEGY:
//   item (default) - EPScreenModeItems in Pen mode under the stroke being
//     drawn. A mode change, and any move or resize of such an item, refreshes
//     the item's WHOLE area (measured with
//     QT_LOGGING_RULES=rm.framebuffer.updates=true: one screen-sized item
//     gave a full-screen pen update at every pen-down and a full-screen grays
//     update at every lift; one item grown along the stroke re-refreshed its
//     whole growing rect at every step). So the screen is a grid of fixed
//     kTile-sized tiles, each an item created on first use and never moved:
//     a tile switches to Pen when the pen reaches it and back to the idle mode
//     after the lift, so every pixel near a stroke is refreshed twice per
//     stroke and nothing else is touched.
//   global - EPFramebuffer::pushGlobalScreenMode / popGlobalScreenMode.
//     Refreshes the whole screen at every push and pop.
//   off - never leave the default mode, for strokes or images.
//
// Images sent with a fast waveform (protocol IMAGE, fastImage()) put their
// on-screen rect in that mode (whatever the strategy, except off) through
// one more such item, kept where it is while the rect stays the same; after
// kFastIdleMs without one it goes back to the idle mode, which refreshes the
// rect once in grays and clears the ghosting the fast modes leave.
// Symbols are looked up at runtime in the copy Qt loaded as its scene graph
// backend, so a firmware that renames them costs only the fast mode.
#pragma once

#include <QHash>
#include <QObject>
#include <QRect>
#include <QRectF>
#include <QTimer>
#include <QVector>

class QQuickItem;
class QQuickWindow;

class EpaperMode : public QObject {
    Q_OBJECT
public:
    explicit EpaperMode(QQuickWindow *window, QObject *parent = nullptr);

    // Call on every pen sample (screen pixels): enters Pen mode on touch, and
    // leaves it once the frame with the last segment has been shown after the
    // pen lifts.
    void penSample(bool touching, QPointF pos);

    // Call before drawing an image into `rect` with a protocol waveform:
    // Auto leaves the screen mode alone, the others switch the rect to
    // that fast mode until images stop coming. `rect` is clipped to the
    // screen; nothing happens with the off strategy.
    void fastImage(const QRect &rect, uint8_t waveform);

private:
    enum Strategy { Off, Item, Global };

    bool resolve();
    bool resolveCtor();
    QQuickItem *newItem();
    bool resolveItem();
    bool resolveGlobal();
    void enter(QPointF pos);
    void cover(QPointF pos);
    QQuickItem *tile(int key);
    void onFrameSwapped();
    void leave();

    QQuickWindow *m_window;
    Strategy m_strategy = Item;
    bool m_resolved = false, m_available = false;
    // item strategy
    void (*m_ctor)(void *, QQuickItem *) = nullptr;
    bool m_ctorTried = false;
    bool m_classMismatch = false;  // the constructor built something else: build no more
    QHash<int, QQuickItem *> m_tiles;  // key: row * kCols + col
    QVector<int> m_penTiles;           // tiles in Pen mode during this stroke
    int m_idleMode = 3;  // restored after a stroke; read from the first tile
    // global strategy
    void *m_fb = nullptr;
    void (*m_push)(void *, int) = nullptr;
    void (*m_pop)(void *) = nullptr;

    // fast images
    QQuickItem *m_fastItem = nullptr;
    QRect m_fastRect;
    int m_fastMode = -1;  // the mode m_fastItem is in; -1 idle
    QTimer m_fastIdle;

    bool m_active = false, m_leavePending = false;
    int m_framesSinceLift = 0;
    QTimer m_leaveTimer;  // leaves Pen mode when no frame follows the lift
};
