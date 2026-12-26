/**
 * Whether the desktop shell is the development build. The shell answers and not
 * `import.meta.env.DEV`: a development shell can run a production-bundled
 * renderer. A web, mobile, staging or production build answers false.
 */
export function isDesktopDevBuild(): boolean {
  const host: unknown = Reflect.get(globalThis, "runnerHost");
  return (
    typeof host === "object" &&
    host !== null &&
    Reflect.get(host, "isDevBuild") === true
  );
}
