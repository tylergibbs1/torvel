import type { BrowserWindow, Session } from "electron";

/** Content Security Policy for the renderer. Dev allows Vite's inline preamble and HMR socket. */
export function contentSecurityPolicy(isDev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self'${isDev ? " 'unsafe-inline'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    `connect-src 'self' ws://127.0.0.1:* http://127.0.0.1:*${isDev ? " ws://localhost:*" : ""}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "form-action 'none'",
  ].join("; ");
}

/**
 * Locks a session down: CSP on every response from the app's origin, every
 * permission request (camera, notifications, clipboard, …) denied.
 */
export function hardenSession(session: Session, appOrigin: string, isDev: boolean): void {
  const csp = contentSecurityPolicy(isDev);
  session.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith(`${appOrigin}/`) && details.url !== appOrigin) {
      callback({});
      return;
    }
    const headers = { ...details.responseHeaders };
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === "content-security-policy") delete headers[key];
    }
    callback({ responseHeaders: { ...headers, "Content-Security-Policy": [csp] } });
  });
  session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
}

/**
 * Keeps a window on the app's origin: navigation elsewhere is blocked and
 * window.open is denied. https links open in the user's browser instead.
 */
export function confineWindow(
  win: BrowserWindow,
  appOrigin: string,
  openExternal: (url: string) => void,
): void {
  const external = (url: string) => {
    if (url.startsWith("https://")) openExternal(url);
  };
  win.webContents.on("will-navigate", (event, url) => {
    if (originOf(url) !== appOrigin) {
      event.preventDefault();
      external(url);
    }
  });
  win.webContents.on("will-redirect", (event, url) => {
    if (originOf(url) !== appOrigin) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    external(url);
    return { action: "deny" };
  });
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());
}

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
