"use strict";
// Turns the timer's state into what the big screen shows.
// The display and the control panel's preview both use this, so they always match.
(function (root) {
  const pad = n => String(n).padStart(2, "0");

  function clockText(totalSeconds) {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return m >= 100 ? `${h}:${pad(m % 60)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function view(state) {
    const out = { text: "", tone: "", top: "", message: state.message || "", status: "", bar: null };
    const ms = state.remainingMs;
    const item = state.itemName || "";

    if (state.showClock) {
      out.text = state.clock;
    } else if (state.kind === "until") {
      out.text = clockText(Math.max(0, Math.ceil(ms / 1000)));
      out.top = state.caption ? `${state.caption} ${state.target}` : "";
    } else if (ms < 0) {
      out.text = "+" + clockText(Math.floor(-ms / 1000));
      out.tone = "red";
      out.top = item ? `${item}: over time` : "Over time";
    } else if (state.finished) {
      out.text = "TIME UP!";
      out.top = item;
      out.tone = "red";
    } else {
      const left = Math.ceil(ms / 1000);
      out.text = clockText(left);
      out.top = item;
      if (left > 0 && left <= state.redAt) out.tone = "red";
      else if (left > 0 && left <= state.amberAt) out.tone = "amber";
    }

    // The share of the time that is left, from 1 to 0. The clock has no bar.
    if (!state.showClock && state.totalMs > 0) out.bar = Math.min(1, Math.max(0, ms / state.totalMs));

    if (state.running) out.status = !state.showClock && ms < 0 ? "Over time" : "Running";
    else if (state.finished) out.status = "Finished";
    else out.status = ms === state.durationMs ? "Ready" : "Paused";
    return out;
  }

  root.timerView = { view, clockText };
  if (typeof module === "object") module.exports = root.timerView;
})(typeof window === "object" ? window : globalThis);
