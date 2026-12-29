// The setup of a tablet, without a terminal: the user types the password of
// the tablet one time. The app then makes a key, installs the server, finds the
// tablet on WiFi and connects. Later, an "Update" button replaces a server that
// is too old.
//
// Copy this file to your app, and change the texts and the style.

import { createSignal, onSettled, Show } from "solid-js"
import { render } from "@solidrt/core"
import { Button, Checkbox, Text, TextInput, theme, View, Window } from "@solidrt/components"
import { file } from "flux:fs"
import { SshError } from "flux:ssh"
import {
  createTabletLink,
  findWifi,
  installServer,
  pairTablet,
  serverState,
  SetupError,
  spawnSsh,
  loginOptions,
  updateServer,
  USB_HOST,
  type LinkStatus,
  type Pairing,
  type Wifi,
} from "remlink/solidrt"

/** What the app stores. It has a private key, so the file is private. */
type Saved = { pairing: Pairing; useWifi: boolean; wifiAddress: string | null }

const FILE = "tablet.json"

async function load(): Promise<Saved | null> {
  return (await file(FILE).exists()) ? await file(FILE).json() : null
}

async function store(saved: Saved) {
  await file(FILE).write(JSON.stringify(saved), { private: true, atomic: true })
}

/** The text for an error of the setup or of an update. */
function errorText(e: unknown): string {
  if (e instanceof SshError) {
    if (e.code === "auth") return "The password is not correct."
    if (e.code === "host-key") return "This is a different tablet. Set it up again."
    if (e.code === "unreachable" || e.code === "timeout") return "The tablet does not answer. Check the USB cable, and wake the tablet."
    if (e.code === "disconnected") return "The connection stopped. Try again."
  }
  if (e instanceof SetupError) {
    if (e.code === "pair") return "The tablet did not take the key of this app."
    if (e.code === "copy") return "The app could not copy its files to the tablet. Is the storage of the tablet full?"
    if (e.code === "start") return "The update is on the tablet, but the app is not connected yet. It tries again."
  }
  return e instanceof Error ? e.message : String(e)
}

const WIFI_TEXT = {
  "no-wifi": "The tablet is not connected to WiFi, so the app uses USB.",
  unreachable: "The app cannot reach the tablet by WiFi, so it uses USB. Are both on the same network?",
  "not-allowed": "The tablet did not turn on SSH over WiFi, so the app uses USB.",
}

function statusText(s: LinkStatus): string {
  if (s.state === "connected") return s.host === USB_HOST ? "Connected by USB." : "Connected by WiFi."
  if (s.state === "connecting") return "Connecting…"
  return s.state === "error" ? s.message : "Not connected."
}

function App() {
  // Not a signal: the link reads it at each connection.
  let saved: Saved | null = null
  let ssh = () => {
    if (!saved) throw new Error("the app has no tablet")
    return loginOptions(saved.pairing)
  }
  let tablet = createTabletLink({
    // WiFi first. By USB, the app can always find the tablet.
    hosts: () => (saved?.useWifi && saved.wifiAddress ? [`root@${saved.wifiAddress}`, USB_HOST] : [USB_HOST]),
    spawn: spawnSsh(ssh),
    installHint: "set up the tablet again",
  })

  let [screen, setScreen] = createSignal<"start" | "setup" | "ready">("start")
  let [password, setPassword] = createSignal("")
  let [useWifi, setUseWifi] = createSignal(true)
  let [step, setStep] = createSignal<string | null>(null)
  let [message, setMessage] = createSignal("")

  onSettled(() => {
    void load().then(found => {
      saved = found
      setScreen(found ? "ready" : "setup")
      if (found) tablet.connect()
    })
  })

  // The router can give the tablet a different address. Read it again at each
  // connection by USB.
  tablet.onStatus(async s => {
    if (s.state !== "connected" || s.host !== USB_HOST || !saved?.useWifi) return
    let wifi = await findWifi(ssh).catch((): null => null)
    if (wifi?.address && saved) await store((saved = { ...saved, wifiAddress: wifi.address }))
  })

  /** Runs `action`, and shows its steps and its error. */
  async function run(action: () => Promise<string>) {
    if (step()) return
    setMessage("")
    try {
      setMessage(await action())
    } catch (e) {
      setMessage(errorText(e))
    } finally {
      setStep(null)
    }
  }

  let setUp = () =>
    run(async () => {
      setStep("Connecting to the tablet…")
      // With the pairing that the app has, the tablet gets no second key.
      let pairing = await pairTablet({ password: password(), comment: "my app", pairing: saved?.pairing })
      await store((saved = { pairing, useWifi: useWifi(), wifiAddress: null }))
      setStep("Installing…")
      await installServer(USB_HOST, ssh, { signal: AbortSignal.timeout(60_000) })
      let wifi: Wifi | null = null
      if (useWifi()) {
        setStep("Looking for the tablet on WiFi…")
        // Without WiFi the app works by USB, so an error does not stop the setup.
        wifi = await findWifi(ssh, { turnOn: true }).catch((): Wifi => ({ address: null, reason: "unreachable" }))
        await store((saved = { ...saved, wifiAddress: wifi.address }))
      }
      setPassword("")
      setScreen("ready")
      tablet.connect()
      return wifi && wifi.address === null ? WIFI_TEXT[wifi.reason] : "The tablet is ready."
    })

  let update = () =>
    run(async () => {
      setStep("Updating the tablet…")
      await updateServer(tablet, ssh, { signal: AbortSignal.timeout(120_000) })
      return "The tablet is up to date."
    })

  let setUpAgain = () => {
    tablet.disconnect()
    setMessage("")
    setScreen("setup")
  }

  /** An update only for an older server: a newer one is from a different app. */
  let needsUpdate = () => {
    let s = tablet.status()
    return s.state === "connected" && serverState(s.hello) === "older"
  }

  return (
    <View layout={{ flex: 1, padding: 24, gap: 16 }}>
      <Show when={screen() === "setup"}>
        <Text variant="heading">Set up your tablet</Text>
        <Text>1. Connect the reMarkable 2 with its USB cable, and wake it.</Text>
        <Text>2. On the tablet, find the password in Settings, Help, Copyright and licenses.</Text>
        <Text>3. Type the password here. The app uses it one time and does not store it.</Text>
        <TextInput type="password" placeholder="Password of the tablet" value={password()} onInput={setPassword} onSubmit={setUp} disabled={step() !== null} />
        <View layout={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Checkbox checked={useWifi()} onChange={setUseWifi} disabled={step() !== null} />
          <Text>Also use WiFi. This turns on SSH over WiFi on the tablet.</Text>
        </View>
        <Button onPress={setUp} disabled={step() !== null || !password()}>
          Set up
        </Button>
      </Show>
      <Show when={screen() === "ready"}>
        <Text>{statusText(tablet.status())}</Text>
        <Show when={needsUpdate()}>
          <Button onPress={update} disabled={step() !== null}>
            Update
          </Button>
        </Show>
        <Button variant="secondary" onPress={setUpAgain} disabled={step() !== null}>
          Set up again
        </Button>
      </Show>
      <Text color="textMuted">{step() ?? message()}</Text>
    </View>
  )
}

render(() => (
  <Window title="Tablet setup" style={{ backgroundColor: theme.color.background }}>
    <App />
  </Window>
))
