// The server and its launcher, as SolidRT's bundler puts them in the app.
//
// This must be a .tsx file, although it has no JSX. In a dependency of an app,
// the bundler gives the bytes of a binary import only to a .tsx module. A .ts
// module gets the path of the file, without an error (@solidrt/cli 0.0.99).
// test/app-package.test.ts checks this.

/// <reference path="./binary-files.d.ts" />

import server from "../../device/bin/remlink-server" with { type: "binary" }
import launcher from "../../device/run.sh" with { type: "binary" }

export const SERVER_FILES = { server, launcher }
