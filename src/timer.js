"use strict";
// The countdown itself. No windows, network or files here, so it is easy to test.
const { performance } = require("node:perf_hooks");

const MAX_MS = 24 * 60 * 60 * 1000;

function wallParts(at, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timeZone || undefined,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).formatToParts(at);
  const get = type => Number(parts.find(p => p.type === type).value);
  return { h: get("hour"), m: get("minute"), s: get("second") };
}

// The next moment at which a clock in `timeZone` reads hh:mm.
function nextTimeOfDay(hhmm, timeZone, now) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!match) return null;
  const want = Number(match[1]) * 60 + Number(match[2]);
  const { h, m } = wallParts(now, timeZone);
  const minuteStart = Math.floor(now / 60000) * 60000;
  const ahead = ((want - (h * 60 + m) + 1440) % 1440) || 1440;
  let at = minuteStart + ahead * 60000;
  // If the clocks change in between, the first guess is off by that change.
  const got = wallParts(at, timeZone);
  let off = want - (got.h * 60 + got.m);
  if (off > 720) off -= 1440;
  if (off < -720) off += 1440;
  at += off * 60000;
  return at;
}

class Timer {
  // `mono` never jumps when Windows corrects its clock; `wall` is the time of day.
  constructor({ durationMs = 300000, mono = () => performance.now(), wall = Date.now } = {}) {
    this.mono = mono;
    this.wall = wall;
    this.overtime = true;
    this.set(durationMs);
  }

  get remainingMs() {
    if (!this.running) return this.heldMs;
    return this.kind === "until"
      ? Math.max(0, this.endAt - this.wall())
      : this.endAt - this.mono();
  }

  set(durationMs) {
    this.kind = "duration";
    this.durationMs = Math.min(MAX_MS, Math.max(0, durationMs));
    this.heldMs = this.durationMs;
    this.totalMs = this.durationMs; // what a full bar stands for
    this.running = false;
    this.finished = false;
    this.endAt = null;
    this.target = null;
  }

  reset() {
    this.set(this.durationMs);
  }

  until(hhmm, timeZone) {
    const at = nextTimeOfDay(hhmm, timeZone, this.wall());
    if (at === null) return false;
    this.kind = "until";
    this.target = hhmm;
    this.endAt = at;
    this.totalMs = at - this.wall();
    this.running = true;
    this.finished = false;
    return true;
  }

  start() {
    if (this.running) return;
    // After a "until 10:00" countdown ends, Start begins the normal timer.
    if (this.kind === "until") this.reset();
    if (this.finished || (this.heldMs <= 0 && !this.overtime)) return;
    this.running = true;
    this.endAt = this.mono() + this.heldMs;
  }

  pause() {
    if (!this.running) return;
    this.heldMs = this.remainingMs;
    this.running = false;
    this.endAt = null;
    this.kind = "duration";
    this.target = null;
  }

  adjust(deltaMs) {
    // A countdown to a time of day always ends at that time.
    if (this.kind === "until") return;
    const before = this.remainingMs;
    // Taking time off stops at zero instead of building up a hidden debt.
    const after = Math.min(MAX_MS, Math.max(Math.min(before, 0), before + deltaMs));
    // Added time makes the whole longer, so the bar still shows the share that is left.
    this.totalMs = Math.max(after, this.totalMs + after - before);
    if (after > 0) this.finished = false;
    if (this.running) this.endAt = this.mono() + after;
    else this.heldMs = after;
  }

  tick() {
    if (!this.running || this.remainingMs > 0) return;
    if (this.kind === "duration" && this.overtime) return;
    this.running = false;
    this.finished = true;
    this.heldMs = 0;
    this.endAt = null;
  }

  snapshot() {
    return {
      kind: this.kind,
      target: this.target,
      running: this.running,
      finished: this.finished,
      remainingMs: Math.round(this.remainingMs),
      durationMs: this.durationMs,
      totalMs: Math.round(this.totalMs)
    };
  }
}

module.exports = { Timer, nextTimeOfDay, wallParts, MAX_MS };
