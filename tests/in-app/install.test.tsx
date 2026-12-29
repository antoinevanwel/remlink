// Not a test of `sol test tests`: test/app-package.test.ts copies this file to
// an app that has the package of remlink in its node_modules, and runs it there.
// It sets ROOT to the folder of the repository.

import { test } from "@solidrt/test"
import { installServer, loginOptions } from "remlink/solidrt"
import { sh, withSshd } from "../sshd.ts"

const ROOT = "ROOT"

test("the app installs the server of the package", async () => {
  await withSshd(async ({ host, port, dir, pairing }) => {
    await installServer(host, { ...loginOptions(pairing), port }, { remoteCommand: `${dir}/new/run.sh` })
    // It throws when a file is different or not there.
    await sh('cmp "$1/new/remlink-server" "$2/device/bin/remlink-server" && cmp "$1/new/run.sh" "$2/device/run.sh"', dir, ROOT)
  })
})
