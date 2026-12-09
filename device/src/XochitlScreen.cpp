#include "XochitlScreen.h"

#include <QByteArray>
#include <QFile>
#include <QList>

#include <cstring>

namespace {
struct Mapping {
    quint64 start = 0, end = 0;
    QByteArray perms, inode, path;
};

bool parseMapping(const QByteArray &line, Mapping *m) {
    // "start-end perms offset dev inode [path]"
    QList<QByteArray> f = line.simplified().split(' ');
    if (f.size() < 5) return false;
    QList<QByteArray> range = f[0].split('-');
    if (range.size() != 2) return false;
    bool ok1, ok2;
    m->start = range[0].toULongLong(&ok1, 16);
    m->end = range[1].toULongLong(&ok2, 16);
    m->perms = f[1];
    m->inode = f[4];
    m->path = f.size() > 5 ? f[5] : QByteArray();
    return ok1 && ok2 && m->end > m->start;
}

bool readAt(QFile &mem, quint64 addr, char *dst, qint64 len) {
    return mem.seek(qint64(addr)) && mem.read(dst, len) == len;
}
}  // namespace

QImage captureXochitlScreen(qint64 pid, QSize size, QString *why) {
    auto fail = [why](const QString &reason) {
        *why = reason;
        return QImage();
    };

    QFile maps(QStringLiteral("/proc/%1/maps").arg(pid));
    if (!maps.open(QIODevice::ReadOnly)) return fail("cannot read " + maps.fileName());
    QList<QByteArray> lines = maps.readAll().split('\n');
    Mapping fb, heap;
    int fbLine = -1;
    for (int i = 0; i < lines.size(); ++i) {
        if (lines[i].endsWith("/dev/fb0") && parseMapping(lines[i], &fb)) {
            fbLine = i;
            break;
        }
    }
    if (fbLine < 0) return fail("no /dev/fb0 mapping");
    if (fbLine + 1 >= lines.size() || !parseMapping(lines[fbLine + 1], &heap))
        return fail("no mapping after /dev/fb0");
    if (heap.start != fb.end || heap.perms != "rw-p" || heap.inode != "0" || !heap.path.isEmpty())
        return fail("the mapping after /dev/fb0 is not adjacent anonymous memory: " + lines[fbLine + 1]);

    QFile mem(QStringLiteral("/proc/%1/mem").arg(pid));
    if (!mem.open(QIODevice::ReadOnly | QIODevice::Unbuffered)) return fail("cannot read " + mem.fileName());

    // Walk the chunks: [u32 prev_size][u32 size | IS_MMAPPED(2)][data],
    // each one's mapping 8 bytes longer than its size.
    const quint64 need = quint64(size.width()) * quint64(size.height()) * 4;
    quint64 at = heap.start, data = 0;
    while (at + 8 <= heap.end) {
        quint32 hdr[2];
        if (!readAt(mem, at, reinterpret_cast<char *>(hdr), 8)) return fail("cannot read chunk header");
        const quint64 chunk = hdr[1] & ~7u;
        if ((hdr[1] & 7u) != 2u || chunk == 0)
            return fail(QStringLiteral("no screen-sized chunk (header %1 at +%2 is not an mmapped chunk)")
                            .arg(hdr[1], 0, 16).arg(at - heap.start, 0, 16));
        if (chunk >= need && chunk < need + 8192) {
            data = at + 8;
            break;
        }
        at += chunk + 8;
    }
    if (!data) return fail("no screen-sized chunk after /dev/fb0");
    if (data + need > heap.end) return fail("screen chunk runs past its mapping");

    QByteArray px(qsizetype(need), Qt::Uninitialized);
    if (!readAt(mem, data, px.data(), qint64(need))) return fail("cannot read the screen chunk");

    // Opaque everywhere, and gray: the panel has no color, so R = G = B. The
    // check is what tells this chunk is the screen and not some other buffer.
    // Document thumbnails come through RGB565, whose 6-bit green rounds a
    // gray differently from the 5-bit red and blue: R = B and G off by up to
    // 4. Those count as gray (a home screen full of thumbnails has over 1%
    // of them). A few other non-gray pixels are tolerated (and converted),
    // not a sea of them.
    QImage img(size, QImage::Format_Grayscale8);
    const uchar *p = reinterpret_cast<const uchar *>(px.constData());
    qint64 nonGray = 0;
    for (int y = 0; y < size.height(); ++y) {
        uchar *out = img.scanLine(y);
        for (int x = 0; x < size.width(); ++x, p += 4) {
            if (p[3] != 0xff) return fail(QStringLiteral("pixel %1,%2 is not opaque").arg(x).arg(y));
            if (p[0] == p[2] && qAbs(int(p[1]) - int(p[0])) <= 4) {
                out[x] = p[1];
            } else {
                ++nonGray;
                out[x] = uchar((p[0] * 11 + p[1] * 59 + p[2] * 30) / 100);
            }
        }
    }
    if (nonGray > qint64(size.width()) * size.height() / 100)
        return fail(QStringLiteral("%1 pixels are not gray").arg(nonGray));
    return img;
}
