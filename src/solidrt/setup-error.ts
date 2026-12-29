/**
 * What goes wrong on the tablet during the setup. The errors of
 * the connection and the login are an `SshError` of `flux:ssh`.
 *
 * | `code` | Meaning |
 * |---|---|
 * | `"pair"` | The tablet did not take the key of the app. |
 * | `"copy"` | The tablet did not take the files of the server, for example because its storage is full. |
 */
export class SetupError extends Error {
  readonly code: "pair" | "copy"

  constructor(code: "pair" | "copy", message: string) {
    super(message)
    this.name = "SetupError"
    this.code = code
  }
}
