/**
 * Connects a SolidRT app to the tablet. Call the `create...` functions in a
 * component body. They stop when the component unmounts.
 * @module
 */

// remlink/solidrt: the glue a SolidRT app on the tablet needs, on top of
// the rest of remlink. Its link (link.ts), over
// `ssh` or the runtime's own SSH client (ssh.ts), the first login with a
// password (pairing.ts), the tablet's address on WiFi (wifi.ts), the server
// installed or updated over that client (install.ts), an image or a video frame sent
// to it (send.ts), the tablet's gray made on the GPU (gray.ts), a SolidRT
// subtree mirrored to the tablet (mirror.tsx) or captured as an image
// (capture.tsx), the pen's strokes on the app's
// own page (ink.tsx), and the pen and the fingers wired to a page with ink
// and buttons (input.ts).
//
// It imports @solidrt/core and solid-js, optional peers of remlink: an app
// without SolidRT never loads this entry point, and importing it there fails
// at that import.

export { createTabletLink, spawnSshProgram, type TabletLink, type TabletLinkOptions } from "./link.ts"
export { spawnSsh, type SshOptions, type SshOptionsFor } from "./ssh.ts"
export { pairTablet, loginOptions, type PairOptions, type Pairing } from "./pairing.ts"
export { findWifi, type Wifi, type WifiOptions } from "./wifi.ts"
export { installServer, SERVER_VERSION, serverState, updateServer, type InstallOptions, type UpdateOptions } from "./install.ts"
export { SetupError } from "./setup-error.ts"
// What an app's glue around the link names, so it imports from here alone.
export { USB_HOST, type InkArea, type Link, type LinkOptions, type LinkStatus, type ServerProcess, type Spawn, type SpawnTarget } from "../link.ts"
export { grayParams, grayShader, graySize, sendGrayTexture, type GrayLayout, type GrayView } from "./gray.ts"
export { sendPixels, sendTexture, type SendOptions } from "./send.ts"
export { createTabletMirror, type TabletMirror, type TabletMirrorOptions } from "./mirror.tsx"
export { createPageCapture, type CaptureSize, type PageCapture } from "./capture.tsx"
export { createTabletInk, Strokes, type TabletInk } from "./ink.tsx"
export { createTabletInput, type TabletInput, type TabletInputOptions } from "./input.ts"
