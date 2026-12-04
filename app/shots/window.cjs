// Electron's main part for the shots run (E-DESIGNSYS.W4): one window, never shown, that loads whatever
// the run's local server serves. Playwright drives it through _electron and takes the pictures. It is
// not the app: no preload, no Node in the page, no app:// scheme, and every navigation off the run's
// loopback origin (and the first about:blank) is refused. Width and height are the shipped window's
// (src/main/window-options.ts), pinned to windowOptions() by test/unit/window-shots.test.ts.
// paintWhenInitiallyHidden keeps a hidden window painting, so a screenshot is the screen and not a
// blank page.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const WIDTH = 760;
const HEIGHT = 560;

// Keel's box lets Electron write only the worktree, a private temp dir and the pnpm home (DEC-88), so its
// profile and cache live in the temp dir the wrapper names, never in ~/Library/Application Support.
const PROFILE = path.join(process.env.MAC_CHROMIUM_TMPDIR || os.tmpdir(), `keel-shots-${process.pid}`);
fs.mkdirSync(PROFILE, { recursive: true });
app.setPath('userData', PROFILE);
app.disableHardwareAcceleration();

function originAllowed(url) {
  if (url === 'about:blank') return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!originAllowed(url)) event.preventDefault();
  });
  win.loadURL('about:blank');
});
