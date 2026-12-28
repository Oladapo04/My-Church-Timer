const { app, BrowserWindow, screen } = require("electron");
const path = require("path");

// Listen for exit request from server
process.on("exit_app_request", () => {
  app.quit();
});

// Start the server
require("./server.js");

function createWindows() {
  const displays = screen.getAllDisplays();
  const primaryDisplay = screen.getPrimaryDisplay();

  let targetDisplay;

  if (displays.length > 1) {
    // Use second monitor if available
    targetDisplay = displays.find(d => d.id !== primaryDisplay.id);
  } else {
    // Fallback to primary
    targetDisplay = primaryDisplay;
  }

  const { x, y, width, height } = targetDisplay.bounds;

  // Fullscreen display window
  const displayWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    frame: false,
    fullscreen: true,
    backgroundColor: "#000000",
    icon: path.join(__dirname, "icon.ico"),
    webPreferences: { nodeIntegration: false }
  });

  displayWindow.loadURL("http://localhost:3000/display.html");

  // Control panel window
  const controlWindow = new BrowserWindow({
    width: 1000,
    height: 800,
    title: "Big Screen Timer Control",
    webPreferences: { nodeIntegration: false }
  });

  controlWindow.loadURL("http://localhost:3000/control.html");
}

app.whenReady().then(createWindows);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});