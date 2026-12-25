// The screen image of the frozen xochitl, read from its memory, so the server
// can draw it back as its last frame: the thawed xochitl then finds the panel
// as it left it. (Its display driver only repaints what changes, so without
// this the screen keeps the server's last picture until a page turn.)
//
// The image is not an interface: it is where firmware 3.29 happens to keep
// it, the anonymous mapping right after xochitl's /dev/fb0 mapping, as a
// chain of mmapped malloc chunks of which one holds the screen as 32-bit
// pixels. So everything is checked - the mapping, every chunk header, the
// chunk size, an opaque gray image - and any mismatch returns a null image
// with the reason. run.sh then falls back to a cold restart of xochitl: a
// firmware that moves the image costs the passcode prompt, never a wrong
// picture.
#pragma once

#include <QImage>
#include <QString>

// A Grayscale8 image of `size`, or a null image and `why` set.
QImage captureXochitlScreen(qint64 pid, QSize size, QString *why);
