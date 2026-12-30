// The tablet's power button. The grab (Evdev.h) keeps it from the frozen
// xochitl, so the server reacts to it: a press ends the session. The next
// press is xochitl's again, and puts the tablet to sleep.
#pragma once

#include "Evdev.h"

class PowerKey : public EvdevDevice {
    Q_OBJECT
public:
    using EvdevDevice::EvdevDevice;

signals:
    // The button was pressed and let go. Not at the press itself: the grab
    // ends with the session, and xochitl would get a release without a press.
    void pressed();

protected:
    void input(const input_event &e) override;
    void resync() override;

private:
    void setDown(bool down);

    bool m_down = false;
};
