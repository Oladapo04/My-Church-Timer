"use strict";
// Remembers settings between runs, in the app's own data folder.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { MAX_MS } = require("./timer");

const newPin = () => String(crypto.randomInt(0, 1000000)).padStart(6, "0");

const isColour = v => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);
const isSeconds = v => Number.isInteger(v) && v >= 0 && v <= 86400;
const isZone = v => {
  if (v === "") return true; // this computer's own time zone
  if (typeof v !== "string") return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: v });
    return true;
  } catch {
    return false;
  }
};
// The run sheet: what happens in the service, in order.
const isRunSheet = v =>
  Array.isArray(v) && v.length <= 30 &&
  v.every(item =>
    item !== null && typeof item === "object" && Object.keys(item).length === 3 &&
    typeof item.id === "string" && /^[a-z0-9]{1,16}$/.test(item.id) &&
    typeof item.name === "string" && item.name.trim() !== "" && item.name.length <= 40 &&
    Number.isInteger(item.durationMs) && item.durationMs >= 1000 && item.durationMs <= MAX_MS) &&
  new Set(v.map(item => item.id)).size === v.length;
const CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"];

const FIELDS = {
  durationMs: [300000, v => Number.isFinite(v) && v >= 0 && v <= MAX_MS],
  amberAt: [60, isSeconds],
  redAt: [30, isSeconds],
  overtime: [true, v => typeof v === "boolean"],
  timezone: ["", isZone],
  caption: ["Service starts at", v => typeof v === "string" && v.length <= 60],
  textColour: ["#ffffff", isColour],
  backgroundColour: ["#000000", isColour],
  amberColour: ["#ffb000", isColour],
  redColour: ["#ff0000", isColour],
  logoCorner: ["top-right", v => CORNERS.includes(v)],
  runSheet: [[], isRunSheet],
  phoneControl: [false, v => typeof v === "boolean"],
  pin: [null, v => typeof v === "string" && /^\d{6}$/.test(v)]
};

class Settings {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, "settings.json");
    fs.mkdirSync(dir, { recursive: true });
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(this.file, "utf8")) || {};
    } catch {
      // First run, or a damaged file: start from the defaults.
    }
    this.values = {};
    for (const [key, [fallback, ok]] of Object.entries(FIELDS)) {
      this.values[key] = ok(saved[key]) ? saved[key] : fallback;
    }
    if (!this.values.pin) this.set("pin", newPin());
  }

  set(key, value) {
    if (!Object.hasOwn(FIELDS, key) || !FIELDS[key][1](value)) return false;
    if (this.values[key] === value) return true;
    this.values[key] = value;
    this.save();
    return true;
  }

  save() {
    // Write beside the file and swap, so a power cut cannot leave half a file.
    try {
      fs.writeFileSync(this.file + ".tmp", JSON.stringify(this.values, null, 2));
      fs.renameSync(this.file + ".tmp", this.file);
    } catch (err) {
      console.error("Could not save settings:", err.message);
    }
  }
}

module.exports = { Settings, newPin };
