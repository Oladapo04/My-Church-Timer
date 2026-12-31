"use strict";
// Serves the control and display pages, and carries commands between them.
//
// Two listeners share one state:
//  - a local one, on 127.0.0.1 only, for this computer's own windows
//  - a network one, only while phone control is on, for phones on the Wi-Fi
// Every client may watch. Commands need the secret key (this computer) or the PIN (phones).
const http = require("node:http");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const { WebSocketServer, WebSocket } = require("ws");
const QRCode = require("qrcode");
const { Timer, wallParts } = require("./timer");
const { newPin } = require("./settings");

const PUBLIC = path.join(__dirname, "public");
const PAGES = {
  "/": ["control.html", "text/html; charset=utf-8"],
  "/control.html": ["control.html", "text/html; charset=utf-8"],
  "/display.html": ["display.html", "text/html; charset=utf-8"],
  "/control.js": ["control.js", "text/javascript; charset=utf-8"],
  "/display.js": ["display.js", "text/javascript; charset=utf-8"],
  "/view.js": ["view.js", "text/javascript; charset=utf-8"],
  "/control.css": ["control.css", "text/css; charset=utf-8"]
};
const HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws:; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-cache"
};
const MAX_LOGO = 25 * 1024 * 1024;
const MAX_CLIENTS = 60;
const PIN_TRIES = 5;
const PIN_WAIT_MS = 60000;
const NETWORK_PORT = 3000;

// What a phone may change. Everything else is for this computer only.
const PHONE_SETTINGS = ["amberAt", "redAt", "overtime"];
const LOCAL_SETTINGS = [
  ...PHONE_SETTINGS, "timezone", "caption", "textColour", "backgroundColour",
  "amberColour", "redColour", "logoCorner", "runSheet"
];

const same = (a, b) => {
  const hash = v => crypto.createHash("sha256").update(String(v)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
};

function imageType(buf) {
  if (buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (buf.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (/^GIF8[79]a$/.test(buf.toString("latin1", 0, 6))) return "image/gif";
  if (buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}

// The address a phone should use, best guess first. Virtual adapters go last.
function networkAddresses(interfaces = os.networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const item of list || []) {
      if (item.internal || item.family !== "IPv4" || item.address.startsWith("169.254.")) continue;
      let rank = item.address.startsWith("192.168.") ? 0 : 1;
      if (/virtual|vethernet|vmware|docker|wsl|vpn|tailscale|zerotier/i.test(name)) rank += 10;
      found.push({ address: item.address, rank });
    }
  }
  return found.sort((a, b) => a.rank - b.rank).map(f => f.address);
}

class TimerServer extends EventEmitter {
  constructor(settings, { networkPort = NETWORK_PORT } = {}) {
    super();
    this.settings = settings;
    this.networkPort = networkPort;
    this.key = crypto.randomBytes(24).toString("hex");
    this.timer = new Timer({ durationMs: settings.values.durationMs });
    this.timer.overtime = settings.values.overtime;
    this.showClock = false;
    this.message = "";
    this.itemId = null; // the run sheet item now on, if any
    this.displayOpen = true;
    this.displayFull = true;
    this.logoFile = path.join(settings.dir, "logo.bin");
    this.logoVersion = fs.existsSync(this.logoFile) ? Date.now() : 0;
    this.wrongPins = new Map();
    this.phone = { on: false, urls: [], qr: "", error: "" };
    this.network = null;
    this.switching = Promise.resolve();
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16384 });
    this.wss.on("connection", ws => this.connected(ws));
  }

  async start() {
    this.local = this.listener(true);
    await this.listen(this.local, 0, "127.0.0.1");
    this.localUrl = `http://127.0.0.1:${this.local.address().port}`;
    if (this.settings.values.phoneControl) await this.setPhoneControl(true);
    this.ticker = setInterval(() => {
      this.timer.tick();
      this.broadcast();
    }, 200);
  }

  async stop() {
    clearInterval(this.ticker);
    for (const ws of this.wss.clients) ws.terminate();
    for (const s of [this.local, this.network]) if (s) await this.close(s);
    this.network = null;
  }

  listen(server, port, host) {
    return new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.off("error", reject);
        server.on("error", err => console.error("Server:", err.message));
        resolve();
      });
    });
  }

  close(server) {
    return new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }

  listener(isLocal) {
    const server = http.createServer((req, res) => {
      this.request(req, res, isLocal).catch(err => {
        console.error("Request:", err.message);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    });
    server.on("upgrade", (req, socket, head) => {
      socket.on("error", () => {});
      const origin = req.headers.origin;
      // A website open in someone's browser must not be able to reach the timer.
      const foreign = origin && origin !== `http://${req.headers.host}`;
      if (!this.hostOk(req) || foreign || this.wss.clients.size >= MAX_CLIENTS) {
        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      this.wss.handleUpgrade(req, socket, head, ws => {
        ws.isLocal = isLocal;
        ws.ip = req.socket.remoteAddress;
        this.wss.emit("connection", ws);
      });
    });
    return server;
  }

  // Only plain addresses, so a made-up domain name cannot be pointed at us.
  hostOk(req) {
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    return host === "localhost" || net.isIPv4(host);
  }

  async request(req, res, isLocal) {
    const reply = (code, body = "", type = "text/plain; charset=utf-8") => {
      res.writeHead(code, { ...HEADERS, "Content-Type": type });
      res.end(body);
    };
    if (!this.hostOk(req)) return reply(403);
    const pathname = String(req.url).split("?")[0];

    if (pathname === "/logo" && req.method === "POST") {
      if (!isLocal || !same(req.headers["x-key"] || "", this.key)) return reply(403);
      return this.saveLogo(req, reply);
    }
    if (req.method !== "GET") return reply(405);
    if (pathname === "/logo") {
      if (!this.logoVersion) return reply(404);
      const data = await fs.promises.readFile(this.logoFile);
      return reply(200, data, imageType(data) || "application/octet-stream");
    }
    const page = Object.hasOwn(PAGES, pathname) && PAGES[pathname];
    if (!page) return reply(404, "Not found");
    return reply(200, await fs.promises.readFile(path.join(PUBLIC, page[0])), page[1]);
  }

  async saveLogo(req, reply) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size <= MAX_LOGO) chunks.push(chunk);
    }
    if (size > MAX_LOGO) return reply(413, "That picture is larger than 25 MB.");
    const data = Buffer.concat(chunks);
    if (!imageType(data)) return reply(415, "Please choose a PNG, JPG, GIF or WebP picture.");
    await fs.promises.writeFile(this.logoFile + ".tmp", data);
    await fs.promises.rename(this.logoFile + ".tmp", this.logoFile);
    this.logoVersion = Date.now();
    this.broadcast();
    return reply(200, "Saved");
  }

  connected(ws) {
    ws.role = "viewer";
    ws.on("error", () => {});
    ws.on("message", raw => {
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return;
      }
      if (!data || typeof data !== "object") return;
      if (data.type === "auth") this.authorise(ws, data);
      else if (data.type === "cmd" && ws.role !== "viewer") {
        this.command(data, ws.role === "local");
        this.broadcast();
      }
    });
    this.send(ws);
  }

  authorise(ws, { key, pin }) {
    const answer = result => ws.send(JSON.stringify({ type: "auth", result }));
    if (typeof key === "string" && ws.isLocal && same(key, this.key)) {
      ws.role = "local";
      answer("ok");
      return this.send(ws);
    }
    const now = Date.now();
    const record = this.wrongPins.get(ws.ip);
    if (record && now - record.at > PIN_WAIT_MS) this.wrongPins.delete(ws.ip);
    const tries = this.wrongPins.get(ws.ip)?.count || 0;
    if (tries >= PIN_TRIES) return answer("wait");
    if (this.phone.on && typeof pin === "string" && same(pin, this.settings.values.pin)) {
      this.wrongPins.delete(ws.ip);
      ws.role = "phone";
      answer("ok");
      return this.send(ws);
    }
    this.wrongPins.set(ws.ip, { count: tries + 1, at: now });
    answer("wrong");
  }

  command(data, isLocal) {
    const { timer, settings } = this;
    switch (data.cmd) {
      case "set":
        if (!Number.isFinite(data.durationMs) || data.durationMs < 0) return;
        timer.set(data.durationMs);
        settings.set("durationMs", timer.durationMs);
        this.itemId = null;
        this.showClock = false;
        return;
      case "until":
        if (typeof data.time !== "string" || !timer.until(data.time, settings.values.timezone)) return;
        if (typeof data.caption === "string") settings.set("caption", data.caption.trim().slice(0, 60));
        if (this.itemId) timer.durationMs = settings.values.durationMs;
        this.itemId = null;
        this.showClock = false;
        return;
      case "run_item":
        return this.runItem(settings.values.runSheet.find(item => item.id === data.id));
      case "run_next": {
        // "from" is what the sender saw. If someone else has just moved on, do not skip an item.
        if ((data.from ?? null) !== this.itemId) return;
        const sheet = settings.values.runSheet;
        return this.runItem(sheet[sheet.findIndex(item => item.id === this.itemId) + 1]);
      }
      case "run_stop":
        if (!this.itemId) return;
        this.itemId = null;
        return timer.set(settings.values.durationMs);
      case "start":
        return timer.start();
      case "pause":
        return timer.pause();
      case "reset":
        return timer.reset();
      case "adjust":
        if (Number.isFinite(data.deltaMs)) timer.adjust(data.deltaMs);
        return;
      case "clock":
        this.showClock = data.on === true;
        return;
      case "message":
        if (typeof data.text === "string") this.message = data.text.replace(/\s+/g, " ").trim().slice(0, 80);
        return;
      case "setting":
        if (!(isLocal ? LOCAL_SETTINGS : PHONE_SETTINGS).includes(data.key)) return;
        settings.set(data.key, data.value);
        // If the item now on was removed, its time carries on as an ordinary timer.
        if (!this.item()) this.itemId = null;
        timer.overtime = settings.values.overtime;
        return;
    }
    if (!isLocal) return;
    switch (data.cmd) {
      case "remove_logo":
        fs.rmSync(this.logoFile, { force: true });
        this.logoVersion = 0;
        return;
      case "phone":
        this.setPhoneControl(data.on === true);
        return;
      case "new_pin":
        settings.set("pin", newPin());
        this.dropPhones();
        this.setPhoneControl(this.phone.on);
        return;
      case "open_display":
        this.emit("open_display");
        return;
      case "full_screen":
        this.emit("full_screen", data.on === true);
        return;
      case "exit_app":
        this.emit("exit_app");
    }
  }

  item() {
    return this.settings.values.runSheet.find(item => item.id === this.itemId);
  }

  runItem(item) {
    if (!item) return;
    this.itemId = item.id;
    this.timer.set(item.durationMs);
    this.timer.start();
    this.showClock = false;
    this.message = ""; // "Wrap up" was for the last speaker, not this one
  }

  dropPhones() {
    for (const ws of this.wss.clients) if (ws.role === "phone") ws.terminate();
  }

  // Quick on/off clicks are handled one after the other.
  setPhoneControl(on) {
    this.switching = this.switching.then(() => this.switchPhone(on)).catch(err => {
      this.phone = { on: false, urls: [], qr: "", error: err.message };
    }).then(() => this.broadcast());
    return this.switching;
  }

  async switchPhone(on) {
    this.settings.set("phoneControl", on);
    if (!on) {
      for (const ws of this.wss.clients) if (!ws.isLocal) ws.terminate();
      if (this.network) await this.close(this.network);
      this.network = null;
      this.phone = { on: false, urls: [], qr: "", error: "" };
      return;
    }
    if (!this.network) {
      const server = this.listener(false);
      // Another program may already use the usual port, so try the next few.
      for (let i = 0; ; i++) {
        try {
          await this.listen(server, this.networkPort && this.networkPort + i, "0.0.0.0");
          break;
        } catch (err) {
          server.removeAllListeners("error");
          if (i >= 10) throw new Error("Could not open a network port for phones.");
        }
      }
      this.network = server;
    }
    const port = this.network.address().port;
    const urls = networkAddresses().map(a => `http://${a}:${port}`);
    const qr = urls.length
      ? await QRCode.toDataURL(`${urls[0]}/#pin=${this.settings.values.pin}`, { margin: 2, width: 260 })
      : "";
    this.phone = {
      on: true, urls, qr,
      error: urls.length ? "" : "This computer is not on a network yet. Join the Wi-Fi, then switch this off and on."
    };
  }

  state(role) {
    const v = this.settings.values;
    const state = {
      type: "state",
      role,
      ...this.timer.snapshot(),
      showClock: this.showClock,
      clock: "",
      message: this.message,
      itemName: this.item()?.name || "",
      amberAt: v.amberAt,
      redAt: v.redAt,
      overtime: v.overtime,
      caption: v.caption,
      look: {
        text: v.textColour, background: v.backgroundColour, amber: v.amberColour,
        red: v.redColour, corner: v.logoCorner, logo: this.logoVersion
      }
    };
    if (this.showClock) {
      const { h, m, s } = wallParts(Date.now(), v.timezone);
      state.clock = [h, m, s].map(n => String(n).padStart(2, "0")).join(":");
    }
    if (role !== "viewer") {
      state.runSheet = v.runSheet;
      state.itemId = this.itemId;
    }
    if (role === "local") {
      state.timezone = v.timezone;
      state.displayOpen = this.displayOpen;
      state.displayFull = this.displayFull;
      state.phone = { ...this.phone, pin: v.pin, connected: this.count("phone") };
    }
    return state;
  }

  count(role) {
    return [...this.wss.clients].filter(ws => ws.role === role).length;
  }

  send(ws) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(this.state(ws.role)));
  }

  broadcast() {
    for (const ws of this.wss.clients) {
      // Skip a phone that has fallen behind rather than queue old times for it.
      if (ws.bufferedAmount < 65536) this.send(ws);
    }
  }
}

module.exports = { TimerServer, networkAddresses, imageType };
