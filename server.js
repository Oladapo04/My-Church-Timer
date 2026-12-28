const express = require("express");
const http = require("http");
const WebSocket = require("ws");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Serve HTML files
app.use(express.static(__dirname));

let state = {
  remainingMs: 5 * 60 * 1000,
  running: false,
  amberAt: 60,
  redAt: 30,
  showClock: false,
  timezone: "UTC",
  fullscreen: false,
  endTime: null
};

// Broadcast state to all connected clients
function broadcast() {
  const message = JSON.stringify({ type: "state", ...state });
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

wss.on("connection", ws => {
  // Send current state on new connection
  ws.send(JSON.stringify({ type: "state", ...state }));

  ws.on("message", message => {
    const data = JSON.parse(message);

    if (data.type !== "cmd") return;

    switch (data.cmd) {
      case "set":
        state.remainingMs = data.remainingMs;
        state.running = false;
        state.endTime = null;
        state.amberAt = data.amberAt;
        state.redAt = data.redAt;
        break;

      case "start":
        if (!state.running) {
          state.running = true;
          state.endTime = Date.now() + state.remainingMs;
        }
        break;

      case "pause":
        if (state.running) {
          state.remainingMs = Math.max(0, state.endTime - Date.now());
          state.running = false;
          state.endTime = null;
        }
        break;

      case "adjust":
        state.remainingMs += data.deltaMs;
        if (state.running) {
          state.endTime = Date.now() + state.remainingMs;
        }
        break;

      case "show_clock":
        state.showClock = true;
        state.running = false;
        state.endTime = null;
        break;

      case "hide_clock":
        state.showClock = false;
        break;

      case "set_timezone":
        state.timezone = data.timezone || "UTC";
        break;

      case "exit_app":
        process.emit("exit_app_request");
        break;
    }

    broadcast();
  });
});

// Update timer or clock every 250ms
setInterval(() => {
  if (state.showClock) {
    state.currentTime = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: state.timezone
    });
    broadcast();
    return;
  }

  if (state.running) {
    state.remainingMs = Math.max(0, state.endTime - Date.now());
    if (state.remainingMs === 0) {
      state.running = false;
      state.endTime = null;
    }
  }

  broadcast();
}, 250);

server.listen(3000, () => {
  console.log("Server running on http://localhost:3000");
});