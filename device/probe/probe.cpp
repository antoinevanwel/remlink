// Prints the Qt meta-information libqsgepaper.so carries about its screen
// modes, so we can call its (header-less) API with the right values.
#include <QMetaEnum>
#include <QMetaMethod>
#include <QMetaObject>
#include <cstdio>

class EPScreenModeMap { public: static const QMetaObject staticMetaObject; };
class EPFramebuffer { public: static const QMetaObject staticMetaObject; };
class EPScreenModeItem { public: static const QMetaObject staticMetaObject; };

static void dump(const QMetaObject &mo) {
    printf("== %s (super %s)\n", mo.className(), mo.superClass() ? mo.superClass()->className() : "-");
    for (int i = mo.enumeratorOffset(); i < mo.enumeratorCount(); ++i) {
        QMetaEnum e = mo.enumerator(i);
        printf("  enum %s%s:", e.name(), e.isFlag() ? " (flags)" : "");
        for (int k = 0; k < e.keyCount(); ++k) printf(" %s=%d", e.key(k), e.value(k));
        printf("\n");
    }
    for (int i = mo.methodOffset(); i < mo.methodCount(); ++i)
        printf("  method %s\n", mo.method(i).methodSignature().constData());
    for (int i = mo.propertyOffset(); i < mo.propertyCount(); ++i)
        printf("  property %s %s\n", mo.property(i).typeName(), mo.property(i).name());
}

int main() {
    dump(EPScreenModeMap::staticMetaObject);
    dump(EPFramebuffer::staticMetaObject);
    dump(EPScreenModeItem::staticMetaObject);
}
