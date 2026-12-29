/**
 * What goes wrong on the tablet during the setup or an update. The errors of
 * the connection and the login are an `SshError` of `flux:ssh`.
 *
 * | `code` | Meaning |
 * |---|---|
 * | `"pair"` | The tablet did not take the key of the app. |
 * | `"copy"` | The tablet did not take the files of the server, for example because its storage is full. It keeps the server that it had. |
 * | `"start"` | The new server is on the tablet, but the link did not connect to it. |
 */
export class SetupError extends Error {
  readonly code: "pair" | "copy" | "start"

  constructor(code: "pair" | "copy" | "start", message: string) {
    super(message)
    this.name = "SetupError"
    this.code = code
  }
}
