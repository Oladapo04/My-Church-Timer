"use strict";
const $ = id => document.getElementById(id);
const hash = new URLSearchParams(location.hash.slice(1));
const key = hash.get("key");
let pin = hash.get("pin") || localStorage.getItem("pin") || "";
let socket;
let state = null;
let ready = false;

// Keep the PIN out of the address bar and the phone's history.
if (hash.has("pin")) history.replaceState(null, "", location.pathname);

const send = data => {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "cmd", ...data }));
};
const setting = (name, value) => send({ cmd: "setting", key: name, value });

function show(screen) {
  $("login").hidden = screen !== "login";
  $("panel").hidden = screen !== "panel";
}

function connect() {
  socket = new WebSocket(`ws://${location.host}`);
  socket.onopen = () => {
    if (key) socket.send(JSON.stringify({ type: "auth", key }));
    else if (pin) socket.send(JSON.stringify({ type: "auth", pin }));
    else show("login");
  };
  socket.onmessage = event => {
    const data = JSON.parse(event.data);
    if (data.type === "auth") signedIn(data.result);
    else if (data.type === "state" && data.role !== "viewer") render(data);
  };
  socket.onclose = () => {
    $("offline").hidden = false;
    $("pinError").textContent = $("login").hidden ? "" : "Connection lost. Trying again…";
    setTimeout(connect, 1000);
  };
}

function signedIn(result) {
  if (result === "ok") {
    if (!key) localStorage.setItem("pin", pin);
    $("pinError").textContent = "";
    $("offline").hidden = true;
    return show("panel");
  }
  if (result === "wrong") {
    pin = "";
    localStorage.removeItem("pin");
  }
  show("login");
  $("pinError").textContent = result === "wait"
    ? "Too many wrong tries. Wait a minute, then try again."
    : "That PIN is not right. Check the timer computer.";
}

// Update a box from the server unless the person is typing in it.
function fill(id, value) {
  const el = $(id);
  if (document.activeElement !== el && el.value !== String(value)) el.value = value;
}

function render(next) {
  state = next;
  const v = window.timerView.view(state);
  $("status").textContent = v.status;
  $("previewTime").textContent = v.text;
  $("previewTop").textContent = v.top;
  $("previewBar").hidden = v.bar === null;
  $("previewFill").style.width = `${(v.bar || 0) * 100}%`;
  $("previewMessage").textContent = v.message;
  const { look } = state;
  $("preview").style.background = look.background;
  $("preview").style.color = look.text;
  $("previewTime").style.color = $("previewTop").style.color = v.tone ? look[v.tone] : "";

  $("previewFill").style.background = v.tone ? look[v.tone] : "";

  $("start").textContent = state.running ? "Pause" : "Start";
  $("start").disabled = !state.running && state.finished && state.kind !== "until";
  $("clock").setAttribute("aria-pressed", state.showClock);
  $("clock").textContent = state.showClock ? "Back to timer" : "Show clock";
  for (const b of document.querySelectorAll("[data-adjust]")) b.disabled = state.kind === "until";
  $("clearMessage").disabled = !state.message;

  fill("amberAt", state.amberAt);
  fill("redAt", state.redAt);
  $("overtime").checked = state.overtime;

  if (!ready) {
    ready = true;
    $("mins").value = Math.floor(state.durationMs / 60000);
    $("secs").value = Math.round(state.durationMs / 1000) % 60;
    $("caption").value = state.caption;
  }

  const local = state.role === "local";
  renderRunSheet(local);
  for (const el of document.querySelectorAll(".local")) el.hidden = !local;
  if (!local) return;

  $("displayClosed").hidden = state.displayOpen;
  $("fullScreen").disabled = !state.displayOpen;
  $("fullScreen").textContent = state.displayFull ? "Leave full screen" : "Full screen";
  fill("timezone", state.timezone);
  fill("corner", look.corner);
  fill("textColour", look.text);
  fill("backgroundColour", look.background);
  fill("amberColour", look.amber);
  fill("redColour", look.red);
  $("removeLogo").disabled = !look.logo;

  const { phone } = state;
  $("phoneOn").checked = phone.on;
  $("phoneError").textContent = phone.error;
  $("phoneInfo").hidden = !phone.urls.length;
  if (phone.urls.length) {
    if ($("qr").getAttribute("src") !== phone.qr) $("qr").src = phone.qr;
    $("urls").textContent = phone.urls.join(" or ");
    $("pinShown").textContent = phone.pin;
    $("connected").textContent = phone.connected === 1 ? "1 phone connected" : `${phone.connected} phones connected`;
  }
}

let rows = "";
const minutes = ms => Math.round(ms / 6000) / 10;
const minutesText = ms => `${minutes(ms)} min`;

function lengthText(ms) {
  const total = Math.round(ms / 60000);
  const h = Math.floor(total / 60);
  return h ? `${h} h ${total % 60} min` : `${total} min`;
}

function make(tag, props) {
  return Object.assign(document.createElement(tag), props);
}

function saveSheet(change) {
  const sheet = state.runSheet.map(item => ({ ...item }));
  change(sheet);
  setting("runSheet", sheet);
}

function move(id, by) {
  saveSheet(sheet => {
    const from = sheet.findIndex(item => item.id === id);
    const to = from + by;
    if (to >= 0 && to < sheet.length) sheet.splice(to, 0, ...sheet.splice(from, 1));
  });
}

function runRow(item, local) {
  const li = make("li", {});
  li.dataset.id = item.id;
  const edit = change => saveSheet(sheet => change(sheet.find(other => other.id === item.id)));
  if (local) {
    const name = make("input", { className: "name", id: `n-${item.id}`, maxLength: 40, value: item.name });
    name.setAttribute("aria-label", "Item name");
    name.onchange = () => {
      const text = name.value.trim();
      if (text) edit(target => { target.name = text; });
      else name.value = item.name;
    };
    const mins = make("input", { className: "mins", id: `m-${item.id}`, type: "number", min: 0.5, max: 1440, step: 0.5, value: minutes(item.durationMs) });
    mins.setAttribute("aria-label", "Minutes");
    mins.onchange = () => {
      const value = Number(mins.value);
      if (value >= 0.5 && value <= 1440) edit(target => { target.durationMs = Math.round(value * 60000); });
    };
    li.append(name, mins);
  } else {
    li.append(make("span", { className: "name", textContent: item.name }), make("span", { className: "mins", textContent: minutesText(item.durationMs) }));
  }
  const button = (text, label, action) => {
    const b = make("button", { type: "button", textContent: text, onclick: action });
    if (label) {
      b.className = "icon";
      b.setAttribute("aria-label", label);
      b.title = label;
    }
    li.append(b);
  };
  button("Start", "", () => send({ cmd: "run_item", id: item.id }));
  if (local) {
    button("↑", "Move up", () => move(item.id, -1));
    button("↓", "Move down", () => move(item.id, 1));
    button("✕", "Remove", () => saveSheet(sheet => sheet.splice(sheet.findIndex(other => other.id === item.id), 1)));
  }
  return li;
}

function renderRunSheet(local) {
  const sheet = state.runSheet;
  // Rebuild the rows only when items come, go or move, so typing is never interrupted.
  const shape = JSON.stringify([local, local ? sheet.map(item => item.id) : sheet]);
  if (shape !== rows) {
    rows = shape;
    $("runList").replaceChildren(...sheet.map(item => runRow(item, local)));
  }
  for (const li of $("runList").children) li.classList.toggle("now", li.dataset.id === state.itemId);
  if (local) {
    for (const item of sheet) {
      fill(`n-${item.id}`, item.name);
      fill(`m-${item.id}`, minutes(item.durationMs));
    }
  }
  $("runCard").hidden = !local && !sheet.length;
  $("runEmpty").hidden = sheet.length > 0;
  $("runTotal").textContent = sheet.length ? `Total ${lengthText(sheet.reduce((sum, item) => sum + item.durationMs, 0))}` : "";

  const at = sheet.findIndex(item => item.id === state.itemId);
  const next = sheet[at + 1];
  $("runBar").hidden = !sheet.length;
  $("runNow").textContent = at >= 0 ? `Now: ${sheet[at].name} (${at + 1} of ${sheet.length})` : "";
  $("runNow").hidden = at < 0;
  $("runNext").textContent = !next ? "Last item" : at < 0 ? `Start run sheet: ${next.name}` : `Next: ${next.name}`;
  $("runNext").disabled = !next || Date.now() < nextAllowedAt;
  $("runStop").hidden = at < 0;
}

// A double click must not skip an item.
let nextAllowedAt = 0;

const on = (id, type, action) => $(id).addEventListener(type, event => {
  if (type === "submit") event.preventDefault();
  action(event);
});

on("pinForm", "submit", () => {
  pin = $("pin").value;
  $("pin").value = "";
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "auth", pin }));
});
on("start", "click", () => state && send({ cmd: state.running ? "pause" : "start" }));
on("reset", "click", () => send({ cmd: "reset" }));
on("runNext", "click", () => {
  if (!state || Date.now() < nextAllowedAt) return;
  nextAllowedAt = Date.now() + 1000;
  $("runNext").disabled = true;
  send({ cmd: "run_next", from: state.itemId });
});
on("runStop", "click", () => send({ cmd: "run_stop" }));
on("runForm", "submit", () => {
  const name = $("runName").value.trim();
  if (!name || state.runSheet.length >= 30) return;
  const id = Math.random().toString(36).slice(2, 12) || "a";
  saveSheet(sheet => sheet.push({ id, name, durationMs: Math.round(Number($("runMins").value) * 60000) }));
  $("runName").value = "";
  $("runName").focus();
});
on("clock", "click", () => state && send({ cmd: "clock", on: !state.showClock }));
for (const b of document.querySelectorAll("[data-adjust]")) {
  b.addEventListener("click", () => send({ cmd: "adjust", deltaMs: Number(b.dataset.adjust) * 1000 }));
}
on("setForm", "submit", () => send({ cmd: "set", durationMs: (Number($("mins").value) * 60 + Number($("secs").value)) * 1000 }));
for (const id of ["amberAt", "redAt"]) on(id, "change", () => $(id).value !== "" && setting(id, Number($(id).value)));
on("overtime", "change", () => setting("overtime", $("overtime").checked));
on("messageForm", "submit", () => send({ cmd: "message", text: $("message").value }));
on("clearMessage", "click", () => {
  $("message").value = "";
  send({ cmd: "message", text: "" });
});
for (const b of document.querySelectorAll("#quick button")) {
  b.addEventListener("click", () => send({ cmd: "message", text: b.textContent }));
}
on("untilForm", "submit", () => send({ cmd: "until", time: $("untilTime").value, caption: $("caption").value }));

on("phoneOn", "change", () => send({ cmd: "phone", on: $("phoneOn").checked }));
on("newPin", "click", () => send({ cmd: "new_pin" }));
on("fullScreen", "click", () => state && send({ cmd: "full_screen", on: !state.displayFull }));
on("openDisplay", "click", () => send({ cmd: "open_display" }));
on("moveDisplay", "click", () => send({ cmd: "open_display" }));
on("removeLogo", "click", () => send({ cmd: "remove_logo" }));
on("corner", "change", () => setting("logoCorner", $("corner").value));
on("timezone", "change", () => setting("timezone", $("timezone").value));
for (const id of ["textColour", "backgroundColour", "amberColour", "redColour"]) {
  on(id, "input", () => setting(id, $(id).value));
}
on("defaultColours", "click", () => {
  setting("textColour", "#ffffff");
  setting("backgroundColour", "#000000");
  setting("amberColour", "#ffb000");
  setting("redColour", "#ff0000");
});
on("logoFile", "change", async () => {
  const file = $("logoFile").files[0];
  if (!file) return;
  $("logoError").textContent = "";
  try {
    const res = await fetch("/logo", { method: "POST", headers: { "x-key": key }, body: file });
    if (!res.ok) $("logoError").textContent = await res.text();
  } catch {
    $("logoError").textContent = "The logo could not be saved.";
  }
  $("logoFile").value = "";
});
on("exit", "click", () => {
  if (confirm("Close the app? This also clears the big screen.")) send({ cmd: "exit_app" });
});

for (const zone of new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])) {
  $("timezone").append(new Option(zone.replaceAll("_", " "), zone));
}
connect();
