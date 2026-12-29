"use strict";
const { app, BrowserWindow, dialog, powerSaveBlocker, screen } = require("electron");
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
const { Settings } = require("./settings");
const { TimerServer } = require("./server");

const smoke = process.argv.includes("--smoke-test");
if (smoke) app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "big-screen-timer-")));

let server;
let controlWindow = null;
let displayWindow = null;
let quitting = false;

const secure = { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false };

function lockDown(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", event => event.preventDefault());
  // If a page crashes mid-service, bring it straight back.
  win.webContents.on("render-process-gone", () => {
    if (!quitting && !win.isDestroyed()) win.reload();
  });
}

function secondDisplay() {
  const primary = screen.getPrimaryDisplay();
  return screen.getAllDisplays().find(d => d.id !== primary.id) || null;
}

function openDisplay() {
  const second = secondDisplay();
  const { bounds } = second || screen.getPrimaryDisplay();
  const old = displayWindow;
  displayWindow = null;
  if (old && !old.isDestroyed()) old.destroy();

  // Always full screen. The smaller size is what it returns to when full screen is left.
  const width = Math.round(bounds.width * 0.6);
  const height = Math.round(bounds.height * 0.6);
  const win = new BrowserWindow({
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y + Math.round((bounds.height - height) / 2),
    width,
    height,
    fullscreen: true,
    title: "Big Screen Timer Display",
    backgroundColor: server.settings.values.backgroundColour,
    autoHideMenuBar: true,
    webPreferences: secure
  });
  win.setMenu(null);
  lockDown(win);
  displayWindow = win;
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    // On a projector, Esc does nothing, so a stray key cannot spoil the screen.
    if (input.key === "Escape" && !secondDisplay()) win.setFullScreen(false);
    if (input.key === "F11") win.setFullScreen(!win.isFullScreen());
  });
  const note = () => {
    if (displayWindow === win) server.displayFull = win.isFullScreen();
  };
  win.on("enter-full-screen", note);
  win.on("leave-full-screen", note);
  win.on("closed", () => {
    if (displayWindow !== win) return;
    displayWindow = null;
    server.displayOpen = false;
  });
  win.once("ready-to-show", () => {
    note();
    keepControlOnTop();
  });
  server.displayOpen = true;
  win.loadURL(`${server.localUrl}/display.html`);
}

// With one screen, the full-screen timer would otherwise hide the controls.
function keepControlOnTop() {
  if (!controlWindow || secondDisplay()) return;
  controlWindow.moveTop();
  controlWindow.focus();
}

function setFullScreen(on) {
  if (!displayWindow) return openDisplay();
  displayWindow.setFullScreen(on);
  if (on) keepControlOnTop();
}

function openControl() {
  controlWindow = new BrowserWindow({
    width: 1040,
    height: 860,
    title: "Big Screen Timer Control",
    backgroundColor: "#0b0b0b",
    autoHideMenuBar: true,
    webPreferences: secure
  });
  controlWindow.setMenu(null);
  lockDown(controlWindow);
  controlWindow.on("close", event => {
    if (quitting || smoke || !server.timer.running) return;
    const choice = dialog.showMessageBoxSync(controlWindow, {
      type: "question",
      buttons: ["Keep running", "Close the app"],
      defaultId: 0,
      cancelId: 0,
      message: "The timer is still running.",
      detail: "Closing the app also clears the big screen."
    });
    if (choice === 0) event.preventDefault();
  });
  controlWindow.on("closed", () => {
    controlWindow = null;
    app.quit();
  });
  controlWindow.loadURL(`${server.localUrl}/control.html#key=${server.key}`);
}

async function smokeTest() {
  const read = (win, id) => win.webContents.executeJavaScript(`document.getElementById("${id}").textContent`);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  await wait(4000);
  await controlWindow.webContents.executeJavaScript(`document.getElementById("start").click()`);
  await wait(2500);
  const wasFull = displayWindow.isFullScreen();
  const press = () => controlWindow.webContents.executeJavaScript(`document.getElementById("fullScreen").click()`);
  await press();
  await wait(1500);
  const leftFull = !displayWindow.isFullScreen();
  await press();
  await wait(1500);
  const backFull = displayWindow.isFullScreen();
  const shown = await read(displayWindow, "time");
  const status = await read(controlWindow, "status");
  console.log(`SMOKE display=${shown} status=${status} full=${wasFull} left=${leftFull} back=${backFull}`);
  return wasFull && leftFull && backFull && /^04:5\d$/.test(shown) && status === "Running";
}

async function run() {
  server = new TimerServer(new Settings(app.getPath("userData")));
  server.on("open_display", openDisplay);
  server.on("full_screen", setFullScreen);
  server.on("exit_app", () => {
    quitting = true;
    app.quit();
  });
  await server.start();
  openDisplay();
  openControl();
  powerSaveBlocker.start("prevent-display-sleep");

  // A projector plugged in or unplugged mid-service: move to the right screen.
  let moving;
  const move = () => {
    clearTimeout(moving);
    moving = setTimeout(() => {
      if (!quitting && displayWindow) openDisplay();
    }, 1000);
  };
  screen.on("display-added", move);
  screen.on("display-removed", move);

  if (smoke) {
    const ok = await smokeTest().catch(err => console.error(err));
    app.exit(ok ? 0 : 1);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!controlWindow) return;
    if (controlWindow.isMinimized()) controlWindow.restore();
    controlWindow.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(run).catch(err => {
    if (!smoke) dialog.showErrorBox("Big Screen Timer could not start", err.message);
    console.error(err);
    app.exit(1);
  });
}
