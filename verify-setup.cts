import { strictEqual } from "node:assert";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { app, BrowserWindow } from "electron";

const smokeDirectory = join(__dirname, "profile");
mkdirSync(smokeDirectory, { recursive: true });
app.setPath("userData", smokeDirectory);
app.setPath("sessionData", smokeDirectory);

void app.whenReady().then(async () => {
  const databasePath = join(smokeDirectory, "setup.sqlite");
  const database = new DatabaseSync(databasePath);
  database.exec("CREATE TABLE IF NOT EXISTS smoke_check (id INTEGER PRIMARY KEY, value TEXT)");
  database.prepare("INSERT OR REPLACE INTO smoke_check VALUES (1, ?)").run("ready");
  database.close();

  const reopenedDatabase = new DatabaseSync(databasePath, { readOnly: true });
  const result = reopenedDatabase.prepare("SELECT value FROM smoke_check WHERE id = 1").get();
  const sqliteVersion = reopenedDatabase.prepare("SELECT sqlite_version() AS version").get()?.version;
  reopenedDatabase.close();
  strictEqual(result?.value, "ready");

  const window = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  await window.loadURL("data:text/html," + encodeURIComponent("<h1>Fretboard Animator</h1>"));
  strictEqual(await window.webContents.executeJavaScript("document.querySelector('h1').textContent"), "Fretboard Animator");

  console.log(`PASS: Electron ${process.versions.electron} rendered a local test window and SQLite ${sqliteVersion} persisted a row.`);
  app.exit(0);
}).catch((error: unknown) => {
  console.error(error);
  app.exit(1);
});
