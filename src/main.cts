import { join } from "node:path";
import { app, BrowserWindow, Menu, nativeTheme, protocol, session } from "electron";

const scheme = "app";
const host = "fretboard";
const appUrl = `${scheme}://${host}/index.html`;
const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join("; ");

protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

app.setName("Fretboard Animator");

let mainWindow: BrowserWindow | null = null;

async function openWindow(): Promise<void> {
  const window = new BrowserWindow({
    title: "Fretboard Animator",
    backgroundColor: "#111113",
    width: 1240,
    height: 830,
    minWidth: 690,
    minHeight: 600,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = window;
  window.once("closed", () => { mainWindow = null; });
  window.once("ready-to-show", () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());

  await window.loadURL(appUrl);
}

void app.whenReady().then(async () => {
  nativeTheme.themeSource = "dark";
  Menu.setApplicationMenu(null);

  protocol.registerSource(scheme, {
    routes: [{
      match: { host },
      source: {
        type: "directory",
        root: join(__dirname, "renderer"),
        headers: { "Content-Security-Policy": contentSecurityPolicy },
      },
    }],
  });

  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["http://*/*", "https://*/*"] },
    (_details, callback) => callback({ cancel: true }),
  );
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  app.on("activate", () => {
    if (!mainWindow) void openWindow().catch(reportStartupError);
  });
  await openWindow();
}).catch(reportStartupError);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

function reportStartupError(error: unknown): void {
  console.error("Could not open Fretboard Animator.", error);
  app.exit(1);
}
