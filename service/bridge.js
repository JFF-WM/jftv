// The way to the PC. A web app cannot open jfremote's https, whose certificate the PC made itself, so
// this listens on the TV alone and carries everything over TLS, to the one certificate that was seen
// when the TV was paired. The token of the TV is added here too: a page cannot do that on a websocket.
const crypto = require("crypto");
const http = require("http");
const tls = require("tls");

const TIMEOUT = 6000;
const KEPT_OUT = ["host", "origin", "referer", "cookie", "authorization", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade"];

function failure(why, message) {
  const error = new Error(message);
  error.why = why;
  return error;
}

/** A TLS connection to `pc`, given on only when the certificate is the pinned one. */
function connect(pc, done) {
  let told = false;
  const tell = (error, socket) => {
    if (told) return;
    told = true;
    done(error, socket);
  };
  const socket = tls.connect({ host: pc.host, port: pc.port, rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] });
  socket.setTimeout(TIMEOUT, () => socket.destroy(failure("offline", "The PC does not answer")));
  socket.once("secureConnect", () => {
    const certificate = socket.getPeerCertificate();
    const seen = certificate && certificate.raw ? crypto.createHash("sha256").update(certificate.raw).digest("hex") : "";
    if (pc.pin !== null && (!seen || seen !== pc.pin)) {
      socket.destroy();
      return tell(failure("certificate", "This is not the PC that this TV was paired with: its certificate is another one"));
    }
    socket.setTimeout(0);
    socket.setNoDelay(true);
    socket.pin = seen;
    tell(null, socket);
  });
  socket.on("error", (error) => tell(error.why ? error : failure("offline", "The PC does not answer")));
  socket.once("close", () => tell(failure("offline", "The PC does not answer")));
}

function look(pc) {
  return new Promise((resolve, reject) => {
    connect({ host: pc.host, port: pc.port, pin: null }, (error, socket) => {
      if (error) return reject(error);
      socket.destroy();
      if (!socket.pin) return reject(failure("certificate", "The PC shows no certificate"));
      resolve(socket.pin);
    });
  });
}

const agentTo = (pc) => {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 8 });
  agent.createConnection = (options, done) => connect(pc, done);
  return agent;
};

/** One request of the service itself: {status, body}. */
function ask(pc, method, path, body) {
  return new Promise((resolve, reject) => {
    const agent = agentTo(pc);
    const data = Buffer.from(JSON.stringify(body || {}));
    const headers = { Host: `${pc.host}:${pc.port}`, "Content-Type": "application/json", "Content-Length": data.length };
    const request = http.request({ agent, method, path, headers }, (reply) => {
      const parts = [];
      reply.on("data", (part) => parts.push(part));
      reply.on("end", () => {
        agent.destroy();
        let found = {};
        try {
          found = JSON.parse(Buffer.concat(parts).toString()) || {};
        } catch (error) { /* no JSON */ }
        resolve({ status: reply.statusCode, body: found });
      });
    });
    request.setTimeout(TIMEOUT, () => request.abort());
    request.on("error", (error) => {
      agent.destroy();
      reject(error.why ? error : failure("offline", "The PC does not answer"));
    });
    request.end(data);
  });
}

let running = null; // {server, port, key, pc, agent, sockets}

function same(a, b) {
  return a.host === b.host && a.port === b.port && a.pin === b.pin && a.token === b.token;
}

function open(pc) {
  if (!/^[0-9a-f]{64}$/.test(pc.pin) || !pc.token) return Promise.reject(new Error("This TV is not paired"));
  if (running && same(running.pc, pc)) return Promise.resolve({ port: running.port, key: running.key });
  close();
  return new Promise((resolve, reject) => {
    // other apps of the TV can reach the port too: only who knows the key gets through
    const now = { pc, key: crypto.randomBytes(24).toString("hex"), agent: agentTo(pc), sockets: new Set() };
    now.server = http.createServer((request, response) => carry(now, request, response));
    now.server.on("upgrade", (request, socket, head) => carrySocket(now, request, socket, head));
    now.server.on("connection", (socket) => {
      now.sockets.add(socket);
      socket.on("close", () => now.sockets.delete(socket));
    });
    now.server.once("error", reject);
    now.server.listen(0, "127.0.0.1", () => {
      now.port = now.server.address().port;
      running = now;
      resolve({ port: now.port, key: now.key });
    });
  });
}

function close() {
  if (!running) return;
  running.server.close();
  running.agent.destroy();
  running.sockets.forEach((socket) => socket.destroy());
  running = null;
}

/** The path on the PC, null for somebody who does not know the key. */
function inner(now, url) {
  const start = `/${now.key}/`;
  return url.slice(0, start.length) === start ? url.slice(start.length - 1) : null;
}

function headersFor(now, request) {
  const headers = {};
  Object.keys(request.headers).forEach((name) => {
    if (KEPT_OUT.indexOf(name) < 0) headers[name] = request.headers[name];
  });
  headers.host = `${now.pc.host}:${now.pc.port}`;
  headers.authorization = `Bearer ${now.pc.token}`;
  return headers;
}

const OPEN_TO_APP = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST",
  "Access-Control-Max-Age": "86400",
};

function carry(now, request, response) {
  const path = inner(now, request.url);
  if (path === null) {
    response.writeHead(404);
    return response.end();
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204, OPEN_TO_APP);
    return response.end();
  }
  const outgoing = http.request({ agent: now.agent, method: request.method, path, headers: headersFor(now, request) }, (reply) => {
    const headers = Object.assign({}, reply.headers, OPEN_TO_APP);
    delete headers.connection;
    delete headers["keep-alive"];
    response.writeHead(reply.statusCode, headers);
    reply.pipe(response);
  });
  outgoing.on("error", (error) => {
    if (response.headersSent) return response.destroy ? response.destroy() : response.end();
    response.writeHead(502, Object.assign({ "Content-Type": "application/json" }, OPEN_TO_APP));
    response.end(JSON.stringify({ error: error.why ? error.message : "The PC does not answer", why: error.why || "offline" }));
  });
  request.on("aborted", () => outgoing.abort());
  request.pipe(outgoing);
}

function carrySocket(now, request, socket, head) {
  socket.on("error", () => socket.destroy());
  const path = inner(now, request.url);
  if (path === null) return socket.destroy();
  connect(now.pc, (error, pc) => {
    if (error || socket.destroyed) {
      if (pc) pc.destroy();
      return socket.destroy();
    }
    const headers = Object.assign(headersFor(now, request), { connection: "Upgrade", upgrade: "websocket" });
    pc.write([`GET ${path} HTTP/1.1`].concat(Object.keys(headers).map((name) => `${name}: ${headers[name]}`), "", "").join("\r\n"));
    if (head && head.length) pc.write(head);
    socket.setNoDelay(true);
    socket.setTimeout(0);
    pc.on("error", () => socket.destroy());
    pc.on("close", () => socket.destroy());
    socket.on("close", () => pc.destroy());
    pc.pipe(socket);
    socket.pipe(pc);
  });
}

module.exports = { connect, look, ask, open, close };
