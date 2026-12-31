"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Timer, nextTimeOfDay } = require("../src/timer");
const { view } = require("../src/public/view");

function make(durationMs = 60000, wallStart = Date.UTC(2026, 0, 4, 9, 0, 0)) {
  const now = { mono: 0, wall: wallStart };
  const timer = new Timer({ durationMs, mono: () => now.mono, wall: () => now.wall });
  const pass = ms => { now.mono += ms; now.wall += ms; timer.tick(); };
  return { timer, now, pass };
}
const show = (timer, extra = {}) => view({ ...timer.snapshot(), amberAt: 60, redAt: 30, ...extra });

test("counts down, pauses and carries on", () => {
  const { timer, pass } = make();
  timer.start();
  pass(20000);
  timer.pause();
  pass(5000);
  assert.equal(timer.remainingMs, 40000);
  timer.start();
  pass(10000);
  assert.equal(timer.remainingMs, 30000);
});

test("a change to the computer's clock does not move the timer", () => {
  const { timer, now } = make();
  timer.start();
  now.wall += 3600000;
  assert.equal(timer.remainingMs, 60000);
});

test("overtime counts up in red", () => {
  const { timer, pass } = make();
  timer.start();
  pass(75000);
  assert.deepEqual([show(timer).text, show(timer).tone, show(timer).status], ["+00:15", "red", "Over time"]);
  timer.adjust(60000);
  assert.equal(show(timer).text, "00:45");
});

test("without overtime it stops at TIME UP!", () => {
  const { timer, pass } = make();
  timer.overtime = false;
  timer.start();
  pass(75000);
  assert.equal(show(timer).text, "TIME UP!");
  assert.equal(timer.running, false);
  timer.reset();
  assert.equal(show(timer).text, "01:00");
});

test("taking off too much time leaves no hidden debt", () => {
  const { timer } = make(20000);
  for (let i = 0; i < 3; i++) timer.adjust(-60000);
  assert.equal(timer.remainingMs, 0);
  timer.adjust(60000);
  assert.equal(show(timer).text, "01:00");
});

test("colours change at the warning times, and the clock has none", () => {
  const { timer } = make(61000);
  assert.equal(show(timer).tone, "");
  timer.set(60000);
  assert.equal(show(timer).tone, "amber");
  timer.set(30000);
  assert.equal(show(timer).tone, "red");
  assert.equal(show(timer, { showClock: true, clock: "10:00:00" }).tone, "");
});

test("counts down to a time of day, ends at 00:00, then Start runs the normal timer", () => {
  const { timer, pass } = make();
  assert.equal(timer.until("09:30", "UTC"), true);
  assert.equal(show(timer, { caption: "Service starts at" }).top, "Service starts at 09:30");
  pass(29 * 60000);
  assert.equal(show(timer).text, "01:00");
  pass(120000);
  assert.deepEqual([show(timer).text, show(timer).tone, timer.running], ["00:00", "", false]);
  timer.start();
  assert.equal(show(timer).text, "01:00");
  assert.equal(timer.running, true);
});

test("next time of day handles tomorrow, zones and clock changes", () => {
  const at = Date.UTC(2026, 0, 4, 10, 2, 30);
  assert.equal(nextTimeOfDay("10:00", "UTC", at), Date.UTC(2026, 0, 5, 10, 0));
  assert.equal(nextTimeOfDay("10:30", "UTC", at), Date.UTC(2026, 0, 4, 10, 30));
  assert.equal(nextTimeOfDay("10:30", "Asia/Dubai", at), Date.UTC(2026, 0, 5, 6, 30));
  // London clocks go forward at 01:00 UTC on 29 March 2026.
  assert.equal(nextTimeOfDay("10:00", "Europe/London", Date.UTC(2026, 2, 28, 22, 0)), Date.UTC(2026, 2, 29, 9, 0));
  assert.equal(nextTimeOfDay("25:00", "UTC", at), null);
});

test("the bar empties with the time and never runs past either end", () => {
  const { timer, pass } = make(100000);
  assert.equal(show(timer).bar, 1);
  timer.start();
  pass(75000);
  assert.equal(show(timer).bar, 0.25);
  timer.adjust(60000); // 85 s left of 160 s
  assert.equal(show(timer).bar.toFixed(3), (85 / 160).toFixed(3));
  pass(100000);
  assert.equal(show(timer).bar, 0);
  timer.reset();
  timer.adjust(60000);
  assert.equal(show(timer).bar, 1);
  assert.equal(show(timer, { showClock: true, clock: "10:00:00" }).bar, null);
  timer.set(0);
  assert.equal(show(timer).bar, null);
  timer.until("09:30", "UTC");
  const left = timer.remainingMs;
  pass(left / 2);
  assert.equal(show(timer).bar.toFixed(3), "0.500");
});

test("long times show hours", () => {
  const { timer } = make(2 * 3600000);
  assert.equal(show(timer).text, "2:00:00");
});
