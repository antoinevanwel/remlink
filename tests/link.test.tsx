import { test, expect } from "@solidrt/test"
import { createEffect, createSignal, Show, untrack } from "solid-js"
import { createTabletLink, type TabletLink } from "../src/solidrt/index.ts"
import { fakeServer, type FakeServerOptions } from "../src/testing.ts"

/** A component that makes a TabletLink to a fake tablet, and records `isConnected()` at every HELLO its effect sees. */
function harness(options: FakeServerOptions = {}, installHint?: string) {
  let fake = fakeServer(options)
  let link!: TabletLink
  let seen: [hellos: number, connected: boolean][] = []
  function Harness() {
    link = createTabletLink({ hosts: () => ["usb", "wifi"], spawn: fake.spawn, log: () => {}, installHint })
    createEffect(
      () => link.hellos(),
      n => void seen.push([n, untrack(() => link.isConnected())]),
    )
    return <view />
  }
  return { fake, Harness, link: () => link, seen }
}

test("the status is a signal that follows the link, and HELLOs are counted", async app => {
  let { fake, Harness, link, seen } = harness()
  await app.mount(() => <Harness />)
  expect(link().status()).toEqual({ state: "idle" })
  expect(link().hellos()).toBe(0)

  link().connect()
  await app.until(() => link().isConnected())
  let status = link().status()
  expect(status.state === "connected" && [status.host, status.hello.server]).toEqual(["usb", "fake"])
  expect(link().hellos()).toBe(1)

  // A fresh server, a fresh HELLO: the link reconnects after a drop.
  fake.drop()
  await app.until(() => !link().isConnected())
  expect(link().status()).toEqual({ state: "error", message: "usb: connection lost" })
  await app.advance(3000)
  await app.until(() => link().hellos() === 2)
  // The effect on hellos() runs with the "connected" status already in.
  expect(seen).toEqual([
    [0, false],
    [1, true],
    [2, true],
  ])
})

test("the app's install hint is in the error of a tablet without the server", async app => {
  let { Harness, link } = harness({ installed: false }, "run `myapp setup`")
  await app.mount(() => <Harness />)
  link().connect()
  await app.until(() => link().status().state === "error")
  let hint = "remlink server not installed on the tablet: run `myapp setup`"
  expect(link().status()).toEqual({ state: "error", message: `usb: ${hint}; wifi: ${hint}`, code: "not-installed" })
})

test("hosts is read at every connect", async app => {
  let fake = fakeServer({ reachable: host => host !== "usb" })
  let hosts = ["usb"]
  let link!: TabletLink
  function Harness() {
    link = createTabletLink({ hosts: () => hosts, spawn: fake.spawn, log: () => {} })
    return <view />
  }
  await app.mount(() => <Harness />)
  link.connect()
  await app.until(() => link.status().state === "error")
  hosts = ["usb", "wifi"]
  await app.advance(3000)
  await app.until(() => link.isConnected())
  expect(fake.sessions.map(s => s.target.host)).toEqual(["usb", "usb", "wifi"])
})

test("the link is disposed with the component that made it", async app => {
  let { fake, Harness, link } = harness()
  let [shown, setShown] = createSignal(true)
  await app.mount(() => (
    <Show when={shown()}>
      <Harness />
    </Show>
  ))
  link().connect()
  await app.until(() => link().isConnected())
  setShown(false)
  await app.until(() => fake.sessions[0].ended)
  expect(fake.sessions.length).toBe(1)
})
