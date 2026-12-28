// Looks for jfremote in the TV's own network: every address is asked once, the way a browser would.
const os = require("os");
const http = require("http");
const tls = require("tls");

const AT_ONCE = 64;
const WAIT = 900;

function neighbours(interfaces) {
  const found = [];
  Object.keys(interfaces).forEach((name) => {
    interfaces[name].forEach((address) => {
      if ((address.family !== "IPv4" && address.family !== 4) || address.internal) return;
      const start = address.address.split(".").slice(0, 3).join(".");
      for (let last = 1; last < 255; last++) {
        const host = `${start}.${last}`;
        if (host !== address.address && found.indexOf(host) < 0) found.push(host);
      }
    });
  });
  return found;
}

/** Whether jfremote answers there. It only says that this TV is not paired yet. */
function answers(host, port) {
  return new Promise((resolve) => {
    let socket;
    const end = (yes) => {
      clearTimeout(timer);
      if (socket) socket.destroy();
      resolve(yes);
    };
    const timer = setTimeout(() => end(false), WAIT * 2);
    socket = tls.connect({ host, port, rejectUnauthorized: false, ALPNProtocols: ["http/1.1"] });
    socket.setTimeout(WAIT, () => end(false));
    socket.on("error", () => end(false));
    socket.once("secureConnect", () => {
      socket.setTimeout(WAIT * 2);
      const request = http.request({ createConnection: () => socket, path: "/web/session", headers: { Host: `${host}:${port}` } }, (reply) => {
        let text = "";
        reply.on("data", (part) => (text += part));
        reply.on("end", () => {
          // 403 with an error: jfremote is there, but does not let this network in
          let body = null;
          try {
            body = JSON.parse(text);
          } catch (error) { /* something else listens there */ }
          end(!!body && (typeof body.paired === "boolean" || /not allowed|paused/.test(body.error || "")));
        });
      });
      request.on("error", () => end(false));
      request.end();
    });
  });
}

function find(port, hosts) {
  const left = (hosts || neighbours(os.networkInterfaces())).slice();
  const found = [];
  const next = () => {
    const host = left.shift();
    if (!host) return Promise.resolve();
    return answers(host, port).then((yes) => {
      if (yes) found.push({ host, port });
      return next();
    });
  };
  return Promise.all(Array.from({ length: AT_ONCE }, next)).then(() => found);
}

module.exports = { find, neighbours };
