"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const http = require("node:http");
const { once } = require("node:events");
const { WebSocket } = require("ws");
const { Settings } = require("../src/settings");
const { TimerServer, networkAddresses } = require("../src/server");

const PNG = Buffer.from("89504e470d0a1a0a0000", "hex");

async function setup(t, dir = fs.mkdtempSync(path.join(os.tmpdir(), "timer-test-"))) {
  const server = new TimerServer(new Settings(dir), { networkPort: 0 });
  await server.start();
  t.after(() => server.stop());
  return { server, dir };
}

async function client(url, auth) {
  const ws = new WebSocket(url.replace("http", "ws"));
  const c = { ws, state: null, auth: null };
  ws.on("message", raw => {
    const data = JSON.parse(raw);
    if (data.type === "auth") c.auth = data.result;
    else c.state = data;
  });
  await once(ws, "open");
  // Messages are handled in order, so once the ping is answered, so is everything before it.
  const send = async data => {
    ws.send(JSON.stringify(data));
    ws.ping();
    await once(ws, "pong");
  };
  c.closed = once(ws, "close");
  c.login = async a => { await send({ type: "auth", ...a }); return c.auth; };
  c.cmd = data => send({ type: "cmd", ...data });
  if (auth) await c.login(auth);
  return c;
}
const phoneUrl = server => `http://127.0.0.1:${server.network.address().port}`;

test("junk messages do not crash it or change anything", async t => {
  const { server } = await setup(t);
  const c = await client(server.localUrl, { key: server.key });
  for (const junk of ["hello", "null", "[]", '{"type":"cmd"}', '{"type":"cmd","cmd":"set","durationMs":"x"}',
    '{"type":"cmd","cmd":"setting","key":"__proto__","value":{}}', '{"type":"cmd","cmd":"setting","key":"pin","value":"000000"}',
    '{"type":"cmd","cmd":"until","time":7}', '{"type":"cmd","cmd":"adjust","deltaMs":null}', '{"type":"auth"}']) c.ws.send(junk);
  await c.cmd({ cmd: "start" });
  assert.equal(c.state.running, true);
  assert.equal(c.state.durationMs, 300000);
  assert.notEqual(server.settings.values.pin, "000000");
});

test("showing the clock leaves the countdown running", async t => {
  const { server } = await setup(t);
  const c = await client(server.localUrl, { key: server.key });
  await c.cmd({ cmd: "start" });
  await c.cmd({ cmd: "clock", on: true });
  assert.match(c.state.clock, /^\d\d:\d\d:\d\d$/);
  assert.equal(c.state.running, true);
});

test("someone without the PIN can only watch", async t => {
  const { server } = await setup(t);
  await server.setPhoneControl(true);
  const c = await client(phoneUrl(server));
  await c.cmd({ cmd: "start" });
  assert.equal(server.timer.running, false);
  assert.equal(c.state.phone, undefined);
  assert.equal(await c.login({ key: server.key }), "wrong");
});

test("a phone with the PIN runs the timer but not the app", async t => {
  const { server } = await setup(t);
  await server.setPhoneControl(true);
  const c = await client(phoneUrl(server), { pin: server.settings.values.pin });
  assert.equal(c.auth, "ok");
  let closed = false;
  server.on("exit_app", () => { closed = true; });
  await c.cmd({ cmd: "start" });
  await c.cmd({ cmd: "message", text: " Wrap  up " });
  await c.cmd({ cmd: "exit_app" });
  server.on("full_screen", () => { closed = true; });
  await c.cmd({ cmd: "full_screen", on: false });
  await c.cmd({ cmd: "setting", key: "textColour", value: "#123456" });
  assert.equal(server.timer.running, true);
  assert.equal(c.state.message, "Wrap up");
  assert.equal(closed, false);
  assert.equal(server.settings.values.textColour, "#ffffff");
  assert.equal(c.state.phone, undefined);
  const res = await fetch(`${phoneUrl(server)}/logo`, { method: "POST", headers: { "x-key": server.key }, body: PNG });
  assert.equal(res.status, 403);
});

test("five wrong PINs lock that device out, even with the right one", async t => {
  const { server } = await setup(t);
  await server.setPhoneControl(true);
  const c = await client(phoneUrl(server));
  const bad = server.settings.values.pin === "111111" ? "222222" : "111111";
  for (let i = 0; i < 5; i++) assert.equal(await c.login({ pin: bad }), "wrong");
  assert.equal(await c.login({ pin: server.settings.values.pin }), "wait");
});

test("changing the PIN or switching off disconnects phones", async t => {
  const { server } = await setup(t);
  await server.setPhoneControl(true);
  const old = server.settings.values.pin;
  const local = await client(server.localUrl, { key: server.key });
  const a = await client(phoneUrl(server), { pin: old });
  await local.cmd({ cmd: "new_pin" });
  await a.closed;
  await server.switching;
  assert.notEqual(server.settings.values.pin, old);
  const b = await client(phoneUrl(server), { pin: server.settings.values.pin });
  await local.cmd({ cmd: "phone", on: false });
  await b.closed;
  await server.switching;
  assert.equal(server.network, null);
  assert.equal(local.ws.readyState, WebSocket.OPEN);
});

const SHEET = [
  { id: "a", name: "Welcome", durationMs: 300000 },
  { id: "b", name: "Worship", durationMs: 1200000 },
  { id: "c", name: "Sermon", durationMs: 1800000 }
];

test("the run sheet moves on one item at a time, from the computer or a phone", async t => {
  const { server, dir } = await setup(t);
  await server.setPhoneControl(true);
  const local = await client(server.localUrl, { key: server.key });
  const phone = await client(phoneUrl(server), { pin: server.settings.values.pin });
  await phone.cmd({ cmd: "setting", key: "runSheet", value: SHEET });
  assert.deepEqual(server.settings.values.runSheet, []);
  await local.cmd({ cmd: "setting", key: "runSheet", value: SHEET });
  assert.deepEqual(new Settings(dir).values.runSheet, SHEET);

  await local.cmd({ cmd: "message", text: "Wrap up" });
  await local.cmd({ cmd: "run_next", from: null });
  assert.deepEqual([local.state.itemName, local.state.running, local.state.durationMs, local.state.message], ["Welcome", true, 300000, ""]);
  // Both press Next for the same item: it moves on once.
  await local.cmd({ cmd: "run_next", from: "a" });
  await phone.cmd({ cmd: "run_next", from: "a" });
  assert.equal(phone.state.itemName, "Worship");
  await phone.cmd({ cmd: "run_item", id: "c" });
  await phone.cmd({ cmd: "run_next", from: "c" });
  assert.equal(phone.state.itemName, "Sermon");
  await local.cmd({ cmd: "run_stop" });
  assert.deepEqual([local.state.itemId, local.state.durationMs, local.state.running], [null, 300000, false]);
});

test("changing the run sheet does not disturb the item that is on", async t => {
  const { server } = await setup(t);
  const c = await client(server.localUrl, { key: server.key });
  await c.cmd({ cmd: "setting", key: "runSheet", value: SHEET });
  await c.cmd({ cmd: "run_item", id: "b" });
  await c.cmd({ cmd: "setting", key: "runSheet", value: [SHEET[1], SHEET[2], SHEET[0]] });
  assert.equal(c.state.itemName, "Worship");
  await c.cmd({ cmd: "setting", key: "runSheet", value: [SHEET[0]] });
  assert.deepEqual([c.state.itemId, c.state.running, c.state.durationMs], [null, true, 1200000]);
  for (const bad of [null, "x", [{}], [SHEET[0], SHEET[0]], [{ ...SHEET[0], name: "" }], [{ ...SHEET[0], durationMs: 0 }], [null]]) {
    await c.cmd({ cmd: "setting", key: "runSheet", value: bad });
  }
  assert.deepEqual(server.settings.values.runSheet, [SHEET[0]]);
  await c.cmd({ cmd: "run_item", id: "a" });
  await c.cmd({ cmd: "set", durationMs: 60000 });
  assert.equal(c.state.itemId, null);
});

test("a full run sheet fits in one message", async t => {
  const { server } = await setup(t);
  const c = await client(server.localUrl, { key: server.key });
  const value = Array.from({ length: 30 }, (_, i) => ({ id: `item${i}`, name: "ọ".repeat(40), durationMs: 86400000 }));
  await c.cmd({ cmd: "setting", key: "runSheet", value });
  assert.equal(c.state.runSheet.length, 30);
});

test("other websites and made-up host names are refused", async t => {
  const { server } = await setup(t);
  const ws = new WebSocket(server.localUrl.replace("http", "ws"), { origin: "http://evil.example" });
  const [err] = await once(ws, "error");
  assert.match(err.message, /403/);
  const port = server.local.address().port;
  const [res] = await once(http.get({ host: "127.0.0.1", port, headers: { host: "evil.example" } }), "response");
  assert.equal(res.statusCode, 403);
  res.resume();
  for (const p of ["/server.js", "/../settings.js", "/settings.json", "/constructor"]) {
    assert.equal((await fetch(server.localUrl + p)).status, 404);
  }
});

test("a busy network port moves to the next one", async t => {
  const { server } = await setup(t);
  const busy = net.createServer().listen(0, "0.0.0.0");
  await once(busy, "listening");
  t.after(() => busy.close());
  server.networkPort = busy.address().port;
  await server.setPhoneControl(true);
  assert.equal(server.phone.on, true);
  assert.notEqual(server.network.address().port, busy.address().port);
});

test("settings and the logo survive a restart, and a damaged file does not stop it", async t => {
  const { server, dir } = await setup(t);
  const c = await client(server.localUrl, { key: server.key });
  await c.cmd({ cmd: "set", durationMs: 1200000 });
  await c.cmd({ cmd: "setting", key: "amberAt", value: 120 });
  const post = body => fetch(`${server.localUrl}/logo`, { method: "POST", headers: { "x-key": server.key }, body });
  assert.equal((await post("<svg/>")).status, 415);
  assert.equal((await post(PNG)).status, 200);
  const again = (await setup(t, dir)).server;
  assert.equal(again.state("viewer").durationMs, 1200000);
  assert.equal(again.state("viewer").amberAt, 120);
  assert.ok(again.logoVersion);
  fs.writeFileSync(path.join(dir, "settings.json"), "{broken");
  assert.equal(new Settings(dir).values.amberAt, 60);
});

test("the Wi-Fi address comes before virtual ones", () => {
  const v4 = address => [{ address, family: "IPv4", internal: false }];
  assert.deepEqual(networkAddresses({
    "vEthernet (WSL)": v4("192.168.99.1"), "Wi-Fi": v4("10.0.0.5"), Ethernet: v4("169.254.1.1")
  }), ["10.0.0.5", "192.168.99.1"]);
});
