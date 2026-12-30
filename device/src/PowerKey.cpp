#include "PowerKey.h"

void PowerKey::input(const input_event &e) {
    // Not a repeat (2): its press can be from before the session.
    if (e.type == EV_KEY && e.code == KEY_POWER && e.value != 2) setDown(e.value != 0);
}

void PowerKey::resync() { setDown(keyDown(KEY_POWER, false)); }

void PowerKey::setDown(bool down) {
    const bool released = m_down && !down;
    m_down = down;
    if (released) emit pressed();
}
