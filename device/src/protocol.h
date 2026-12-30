// The remlink wire protocol, device side. docs/protocol.md is the spec;
// keep this file and src/protocol.ts in step with it.
#pragma once

#include <cstdint>

namespace proto {

constexpr uint8_t kVersion = 5;  // 2 added TOUCH, 3 the rectangles of SET_INK, 4 the pen samples ahead of an ACK, 5 POWER
constexpr uint32_t kMaxFrame = 16u << 20;  // 16 MiB, bytes after the length field

// Device -> PC
constexpr uint8_t kHello = 0x01;
constexpr uint8_t kPen = 0x02;
constexpr uint8_t kAck = 0x03;
constexpr uint8_t kTouch = 0x04;
constexpr uint8_t kPower = 0x05;

// PC -> device
constexpr uint8_t kImage = 0x81;
constexpr uint8_t kClear = 0x82;
constexpr uint8_t kSetInk = 0x83;
constexpr uint8_t kBye = 0x84;
constexpr uint8_t kPing = 0x85;

// PEN sample flags; a TOUCH sample has kTouching alone
constexpr uint8_t kTouching = 1 << 0;
constexpr uint8_t kEraser = 1 << 1;
constexpr uint8_t kInRange = 1 << 2;
constexpr uint8_t kSideButton = 1 << 3;

constexpr int kSubpixel = 16;  // PEN and TOUCH x/y are in 1/16 screen pixel

constexpr uint8_t kEncodingRaw = 0;
constexpr uint8_t kEncodingZlib = 1;

// IMAGE and CLEAR waveform: how the rect is refreshed. Auto is the default
// grays refresh; the others put the rect in that fast black/white screen
// mode while images keep coming (EpaperMode::fastImage).
constexpr uint8_t kWaveformAuto = 0;
constexpr uint8_t kWaveformAnimation = 1;
constexpr uint8_t kWaveformMono = 2;
constexpr uint8_t kWaveformPen = 3;

}  // namespace proto
