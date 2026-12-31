"use strict";
const $ = id => document.getElementById(id);
const time = $("time");
let shape = "";

// Make the time as large as fits. Runs only when its length or the screen changes.
function fit() {
  const box = $("middle").getBoundingClientRect();
  time.style.fontSize = "100px";
  const rect = time.getBoundingClientRect();
  const scale = Math.min((box.width * 0.92) / rect.width, (box.height * 0.92) / rect.height);
  time.style.fontSize = `${Math.floor(100 * scale)}px`;

  // A long name above the time shrinks to stay on the screen.
  const top = $("top");
  top.style.fontSize = "";
  const text = document.createRange();
  text.selectNodeContents(top);
  const wide = text.getBoundingClientRect().width / (innerWidth * 0.92);
  if (wide > 1) top.style.fontSize = `${parseFloat(getComputedStyle(top).fontSize) / wide}px`;
}

function render(state) {
  const v = window.timerView.view(state);
  time.textContent = v.text;
  time.className = v.tone;
  $("bar").hidden = v.bar === null;
  $("barFill").style.width = `${(v.bar || 0) * 100}%`;
  $("barFill").className = v.tone;
  $("top").textContent = v.top;
  $("top").className = state.remainingMs < 0 ? v.tone : "";
  $("message").textContent = v.message;
  $("message").className = v.message.length > 30 ? "long" : "";

  const css = document.documentElement.style;
  for (const name of ["text", "background", "amber", "red"]) css.setProperty(`--${name}`, state.look[name]);

  const logo = $("logo");
  logo.hidden = !state.look.logo;
  logo.className = state.look.corner;
  const src = `/logo?v=${state.look.logo}`;
  if (state.look.logo && logo.getAttribute("src") !== src) logo.src = src;

  const now = `${v.text.replace(/\d/g, "0")}|${v.top}`;
  if (now !== shape) {
    shape = now;
    fit();
  }
}

function connect() {
  const socket = new WebSocket(`ws://${location.host}`);
  socket.onmessage = event => {
    const data = JSON.parse(event.data);
    if (data.type === "state") render(data);
  };
  socket.onclose = () => setTimeout(connect, 1000);
}

window.addEventListener("resize", fit);
connect();
