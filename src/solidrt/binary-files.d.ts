// The files that server-files.tsx puts in the app with SolidRT's binary imports.
// TypeScript finds a type for them by their names. server-files.tsx refers to
// this file, so that it also reaches an app that checks its types.

declare module "*/device/bin/remlink-server" {
  const bytes: Uint8Array
  export default bytes
}
declare module "*/device/run.sh" {
  const bytes: Uint8Array
  export default bytes
}
