// What the app may ask of the service. Each takes the payload and gives a promise.
const bridge = require("./bridge");
const finder = require("./finder");

function target(payload) {
  const host = String(payload.host || "").trim();
  const port = Number(payload.port) || 5000;
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host) || port < 1 || port > 65535) return Promise.reject(new Error("This is not an address"));
  return Promise.resolve({ host, port, pin: String(payload.pin || "").toLowerCase() });
}

module.exports = {
  /** Every jfremote in the network of the TV. */
  find: (payload) => finder.find(Number(payload.port) || 5000).then((found) => ({ found })),

  /** The certificate of a PC, before anything is sent to it. */
  look: (payload) => target(payload).then((pc) => bridge.look(pc)).then((pin) => ({ pin })),

  /** Trades the code that `jfremote pair` shows for this TV's own token. */
  pair: (payload) =>
    target(payload)
      .then((pc) => bridge.ask(pc, "POST", "/pair", { code: String(payload.code || ""), name: String(payload.name || "LG TV") }))
      .then((reply) => {
        if (reply.status !== 200 || !reply.body.token) throw new Error(reply.body.error || `The PC answered ${reply.status}`);
        return reply.body;
      }),

  /** Opens the way to a paired PC: the app talks to `http://127.0.0.1:<port>/<key>`. */
  open: (payload) => target(payload).then((pc) => bridge.open(Object.assign(pc, { token: String(payload.token || "") }))),

  close: () => bridge.close(),
};
