// The way to the PC: only to the pinned certificate, only for who knows the key, and with the token.
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const bridge = require("../service/bridge");
const finder = require("../service/finder");
const methods = require("../service/methods");

function certificate() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "jftv-"));
  const [key, cert] = ["key.pem", "cert.pem"].map((name) => path.join(folder, name));
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=test"], { stdio: "ignore" });
  const found = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  found.pin = crypto.createHash("sha256").update(new crypto.X509Certificate(found.cert).raw).digest("hex");
  return found;
}

/** A PC that says what it was asked. */
function pc(files) {
  const asked = [];
  const server = https.createServer(files, (request, response) => {
    let body = "";
    request.on("data", (part) => (body += part));
    request.on("end", () => {
      asked.push({ method: request.method, url: request.url, headers: request.headers, body });
      const reply = request.url === "/web/session" ? { paired: false } : request.url === "/pair" ? { token: "secret", name: "TV" } : { hello: "tv" };
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(reply));
    });
  });
  server.on("upgrade", (request, socket) => {
    asked.push({ method: "UPGRADE", url: request.url, headers: request.headers });
    socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
    socket.on("error", () => {});
    socket.pipe(socket);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ asked, port: server.address().port, close: () => (server.closeAllConnections(), server.close()) })));
}

const get = (port, url, headers = {}) =>
  new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: url, headers, agent: false }, (reply) => {
      let text = "";
      reply.on("data", (part) => (text += part));
      reply.on("end", () => resolve({ status: reply.statusCode, headers: reply.headers, text }));
    }).on("error", reject);
  });

const files = certificate();

test("a request reaches the PC with the token of the TV and nothing of the page", async () => {
  const server = await pc(files);
  const { port, key } = await bridge.open({ host: "127.0.0.1", port: server.port, pin: files.pin, token: "secret" });
  const reply = await get(port, `/${key}/api/games?a=1`, { Origin: "file://", Cookie: "a=b", Authorization: "Bearer other" });
  assert.equal(reply.status, 200);
  assert.equal(reply.text, '{"hello":"tv"}');
  assert.equal(reply.headers["access-control-allow-origin"], "*");
  const [asked] = server.asked;
  assert.equal(asked.url, "/api/games?a=1");
  assert.equal(asked.headers.authorization, "Bearer secret");
  assert.equal(asked.headers.host, `127.0.0.1:${server.port}`);
  assert.equal(asked.headers.origin, undefined);
  assert.equal(asked.headers.cookie, undefined);
  bridge.close();
  server.close();
});

test("nobody gets through without the key", async () => {
  const server = await pc(files);
  const { port, key } = await bridge.open({ host: "127.0.0.1", port: server.port, pin: files.pin, token: "secret" });
  for (const url of ["/api/games", "/", `/${key.slice(1)}/api/games`, `/x/${key}/api/games`]) assert.equal((await get(port, url)).status, 404);
  const closed = await new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => socket.write("GET /ws HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"));
    socket.on("close", () => resolve(true));
    socket.on("data", () => resolve(false));
  });
  assert.equal(closed, true);
  assert.equal(server.asked.length, 0);
  bridge.close();
  server.close();
});

test("another certificate gets nothing, not even the token", async () => {
  const server = await pc(certificate());
  const { port, key } = await bridge.open({ host: "127.0.0.1", port: server.port, pin: files.pin, token: "secret" });
  const reply = await get(port, `/${key}/api/games`);
  assert.equal(reply.status, 502);
  assert.equal(JSON.parse(reply.text).why, "certificate");
  await assert.rejects(methods.pair({ host: "127.0.0.1", port: server.port, pin: files.pin, code: "A", name: "TV" }), { why: "certificate" });
  assert.equal(server.asked.length, 0);
  bridge.close();
  server.close();
});

test("a websocket is carried both ways", async () => {
  const server = await pc(files);
  const { port, key } = await bridge.open({ host: "127.0.0.1", port: server.port, pin: files.pin, token: "secret" });
  const sent = crypto.randomBytes(3000000);
  const got = await new Promise((resolve, reject) => {
    const request = http.get({ host: "127.0.0.1", port, path: `/${key}/ws/screen?w=1`, headers: { Connection: "Upgrade", Upgrade: "websocket", Origin: "file://", "Sec-WebSocket-Key": "abc" } });
    request.on("error", reject);
    request.on("upgrade", (reply, socket, head) => {
      const parts = [head];
      let size = head.length;
      socket.on("data", (part) => {
        parts.push(part);
        size += part.length;
        if (size >= sent.length) {
          socket.destroy();
          resolve(Buffer.concat(parts));
        }
      });
      socket.write(sent);
    });
  });
  assert.ok(got.equals(sent));
  assert.equal(server.asked[0].url, "/ws/screen?w=1");
  assert.equal(server.asked[0].headers.authorization, "Bearer secret");
  assert.equal(server.asked[0].headers["sec-websocket-key"], "abc");
  assert.equal(server.asked[0].headers.origin, undefined);
  bridge.close();
  server.close();
});

test("a PC that is off says so", async () => {
  const { port, key } = await bridge.open({ host: "127.0.0.1", port: 1, pin: files.pin, token: "secret" });
  const reply = await get(port, `/${key}/api/games`);
  assert.equal(reply.status, 502);
  assert.equal(JSON.parse(reply.text).why, "offline");
  bridge.close();
});

test("finds, looks at and pairs with a PC", async () => {
  const server = await pc(files);
  assert.deepEqual(await finder.find(server.port, ["127.0.0.1", "127.0.0.2"]), [{ host: "127.0.0.1", port: server.port }]);
  const { pin } = await methods.look({ host: "127.0.0.1", port: server.port });
  assert.equal(pin, files.pin);
  const paired = await methods.pair({ host: "127.0.0.1", port: server.port, pin, code: "ABCDE23456", name: "LG TV" });
  assert.equal(paired.token, "secret");
  assert.deepEqual(JSON.parse(server.asked.pop().body), { code: "ABCDE23456", name: "LG TV" });
  server.close();
});

test("what is no address is refused", async () => {
  for (const host of ["", "a b", "a/b", "a\r\nX: y"]) await assert.rejects(methods.look({ host }));
  await assert.rejects(methods.open({ host: "a", port: 5000, pin: "zz", token: "x" }));
});

test("only the neighbours of the TV are asked", () => {
  const found = finder.neighbours({ lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }], wlan0: [{ family: "IPv4", address: "192.168.0.103", internal: false }, { family: "IPv6", address: "fe80::1", internal: false }] });
  assert.equal(found.length, 253);
  assert.ok(!found.includes("192.168.0.103") && found.includes("192.168.0.10"));
});
