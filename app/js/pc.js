// The PC this TV is paired with: the way to it, its lists, and the socket for what the user does.
const Bus = {
  /** Asks the service of jftv. In a browser on the PC, tools/dev.js answers instead. */
  call(method, payload, { uri = "luna://app.jftv.service/", keep = false } = {}) {
    const Bridge = window.PalmServiceBridge || window.WebOSServiceBridge;
    if (!Bridge) {
      if (uri !== "luna://app.jftv.service/") return Promise.reject(new Error("not on a TV"));
      return fetch(`/bus/${method}`, { method: "POST", body: JSON.stringify(payload || {}) }).then((reply) => reply.json()).then(Bus.read);
    }
    return new Promise((resolve, reject) => {
      const bridge = new Bridge();
      const timer = setTimeout(() => reject(new Error("The service of jftv does not answer")), 45000);
      bridge.onservicecallback = (text) => {
        clearTimeout(timer);
        if (!keep) Bus.open.delete(bridge);
        else if (Bus.kept !== bridge) {
          // only now: with none open the service would close the way
          if (Bus.kept) {
            Bus.kept.cancel();
            Bus.open.delete(Bus.kept);
          }
          Bus.kept = bridge;
        }
        try {
          resolve(Bus.read(JSON.parse(text)));
        } catch (error) {
          reject(error);
        }
      };
      Bus.open.add(bridge); // one that is collected gives no answer, and ends its subscription
      bridge.call(uri + method, JSON.stringify(Object.assign(keep ? { subscribe: true } : {}, payload)));
    });
  },
  open: new Set(),
  kept: null,
  read(reply) {
    if (reply.returnValue !== false) return reply;
    const error = new Error(reply.errorText || "The service of jftv failed");
    error.why = reply.why || "";
    throw error;
  },
};

const Store = {
  read(name, other) {
    try {
      const value = JSON.parse(localStorage.getItem(name));
      return value === null ? other : value;
    } catch (error) {
      return other;
    }
  },
  write(name, value) {
    try {
      localStorage.setItem(name, JSON.stringify(value));
    } catch (error) { /* it is asked again next time */ }
  },
};

const Pc = {
  saved: Store.read("pc", null), // {host, port, pin, token, name}
  way: null, // {port, key}
  socket: null,
  on: {}, // theme, rumble, gamepads, dropped
  asked: new Map(), // probes on their way: number -> {sent, done}
  probes: 0,

  async connect() {
    this.way = await Bus.call("open", this.saved, { keep: true });
  },

  url(path) {
    return `http://127.0.0.1:${this.way.port}/${this.way.key}${path}`;
  },

  socketUrl(path) {
    return `ws://127.0.0.1:${this.way.port}/${this.way.key}${path}`;
  },

  /** A picture of the PC, or one that is on the internet. */
  image(path) {
    return /^https?:/.test(path) ? path : this.url(path);
  },

  async api(path, body) {
    let reply;
    try {
      const options = body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
      reply = await fetch(this.url(path), options);
    } catch (error) {
      const lost = new Error("The PC does not answer");
      lost.why = "service"; // the way itself is gone: the TV ended the service
      throw lost;
    }
    const data = await reply.json().catch(() => ({}));
    if (reply.ok) return data;
    const error = new Error(data.error || `The PC answered ${reply.status}`);
    error.why = data.why || (reply.status === 401 ? "unpaired" : /menu access is off/.test(data.error || "") ? "menu" : /address is not allowed/.test(data.error || "") ? "network" : "");
    throw error;
  },

  save(pc) {
    this.saved = pc;
    Store.write("pc", pc);
  },

  /** The control socket: what is pressed goes out, the theme and the rumble come in. */
  listen() {
    this.quiet();
    const socket = new WebSocket(this.socketUrl("/ws"));
    this.socket = socket;
    socket.onopen = () => {
      this.send("client_info", [{ mode: "tv", transport: "network", model: this.saved.name }]);
      this.send("get_config_value");
    };
    socket.onmessage = ({ data }) => {
      let message;
      try {
        message = JSON.parse(data);
      } catch (error) {
        return;
      }
      if ("theme" in message && this.on.theme) this.on.theme(message.theme);
      if (message.rumble && this.on.rumble) this.on.rumble(...message.rumble);
      if (message.gamepads && this.on.gamepads) this.on.gamepads(message.gamepads);
      if ("pong" in message) this.answered(message.pong, {});
      if ("jff_pong" in message) this.answered(message.jff_pong, { server: message.jff_ms, failed: message.failed });
    };
    let opened = false;
    socket.addEventListener("open", () => (opened = true));
    socket.onclose = () => {
      if (this.socket !== socket) return;
      if (opened && this.on.dropped) this.on.dropped();
      this.again = setTimeout(() => this.socket === socket && this.listen(), 2000);
    };
  },

  quiet() {
    clearTimeout(this.again);
    const socket = this.socket;
    this.socket = null;
    if (socket) socket.close();
  },

  get linked() {
    return !!this.socket && this.socket.readyState === WebSocket.OPEN;
  },

  /** `ping` goes to jfremote and back, `jff_ping` on to jff: {ms, server, failed}, null without an answer. */
  ping(command, limit) {
    return new Promise((resolve) => {
      const number = ++this.probes;
      const timer = setTimeout(() => this.answered(number, null), limit);
      const done = (answer) => {
        clearTimeout(timer);
        resolve(answer);
      };
      this.asked.set(number, { sent: performance.now(), done });
      this.send(command, [number]);
    });
  },

  answered(number, answer) {
    const probe = this.asked.get(number);
    if (!probe) return;
    this.asked.delete(number);
    probe.done(answer && Object.assign({ ms: performance.now() - probe.sent }, answer));
  },

  send(command, args = []) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ command, args }));
  },
};

const DEFAULTS = { size: "1080", fps: "60", rate: "25", way: "auto", scale: "150", theme: "pc", stats: "off" };
const Settings = {
  values: Object.assign({}, DEFAULTS, Store.read("settings", {})),
  get(name) {
    return this.values[name];
  },
  set(name, value) {
    this.values[name] = value;
    Store.write("settings", this.values);
  },
};
