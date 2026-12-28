// A screen of the PC on this TV: its picture and sound, and what the remote and the controllers do on it.
const KEYS_OF_REMOTE = {
  13: "Enter", 37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown", 33: "PageUp", 34: "PageDown",
  415: "Space", 19: "Space", 179: "Space", 413: "Escape", 417: "ArrowRight", 412: "ArrowLeft",
};
const refused = new Set(Store.read("without", [])); // what turned out not to work on this TV

class Stream {
  /** `what`: {game}, {window}, {app} or {} for an empty screen. `ended(text)` when it is over. */
  constructor(what, ended) {
    this.what = what;
    this.kind = what.game ? "game" : what.window ? "window" : "desk";
    this.ended = ended;
    this.window = null;
    this.waiting = what.app ? [what.app.command] : [];
    this.over = false;
    this.tries = 0;
    this.pointer = [0.5, 0.5];
    this.held = new Map(); // arrows that move the pointer: way -> since
    this.pressed = new Set(); // mouse buttons of the remote
    this.bytes = 0;
    this.arrows = Store.read(`arrows-${this.kind}`, this.kind === "game" ? "keys" : "mouse");
    this.speaker = new Speaker(() => (this.picture ? this.picture.delay : 0));
    this.speaker.on = Store.read("sound", true);
    $("status").className = "on";
    fill($("statusart"), what.game && what.game.cover ? make("img", { src: Pc.image(what.game.cover), alt: "" }) : icon(this.kind === "window" ? "app-window" : what.app ? "layout-grid" : "device-desktop"));
    this.status(`Starting ${this.name}…`);
    this.measure = setInterval(() => this.look(), 1000);
    this.connect();
    requestAnimationFrame(() => this.tick());
  }

  get name() {
    const { game, app, window } = this.what;
    return game ? game.name : app ? app.name : window ? window.title || window.app_id : "the screen";
  }

  get title() {
    return (this.kind === "desk" && this.window && this.window.title) || (this.kind === "desk" && !this.what.app ? "Empty screen" : this.name);
  }

  async connect() {
    let height = Number(Settings.get("size"));
    let width = Math.round((height * 16) / 9);
    let found;
    try {
      found = await videoAbilities(Settings.get("way"), width, height, refused);
      if (this.kind === "window") await Pc.api(`/api/windows/${this.what.window.id}/focus`, {});
    } catch (error) {
      if (!this.over && !this.paused) this.finish(error.message);
      return;
    }
    if (this.over || this.paused) return;
    // as large as this TV can draw at once. Without a chip for it, the processor starts with 720p
    if (found.way === "fast") height = Math.min(height, Store.read("fastest", null) || (found.hard ? 1080 : 720));
    width = Math.round((height * 16) / 9);
    this.height = height;
    if (this.way !== found.way) {
      if (this.picture) this.picture.close();
      this.way = found.way;
      const events = { keyframe: () => this.say("keyframe"), refuse: (video) => this.refuse(video), slow: () => this.smaller() };
      this.picture = found.way === "fast" ? new FastPicture($("canvas"), events) : new PlayerPicture($("video"), events);
    }
    const query = new URLSearchParams({ w: width, h: height, fps: Settings.get("fps"), bitrate: Number(Settings.get("rate")) * 1000, video: found.formats.join(",") });
    let path = "/ws/screen";
    if (this.kind === "window") path = `/ws/game/${this.what.window.id}`;
    else if (this.kind === "game") query.set("game", this.what.game.id);
    else query.set("scale", Math.max(100, Math.min(300, Math.round((Number(Settings.get("scale")) * height) / 1080))));
    const socket = new WebSocket(Pc.socketUrl(`${path}?${query}`));
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onmessage = ({ data }) => {
      if (this.socket !== socket) return;
      if (typeof data === "string") return this.told(JSON.parse(data));
      this.bytes += data.byteLength;
      this.picture.frame(data);
      if (this.kind !== "game" || this.window) this.status("");
    };
    socket.onclose = () => {
      if (this.over || this.paused || this.socket !== socket) return;
      if (++this.tries > 5) return this.finish("The connection to the PC was lost");
      this.status("The connection was lost, trying again…");
      setTimeout(() => this.again(), 1500);
    };
  }

  async again() {
    if (this.over || this.paused) return;
    try {
      await Pc.connect(); // the TV may have ended the service
    } catch (error) { /* the next try says it */ }
    if (!this.over && !this.paused) this.connect();
  }

  told(message) {
    if (message.stream) {
      this.tries = 0;
      this.info = message.stream;
      this.picture.restart(message.stream.video);
      this.waiting.splice(0).forEach((app) => this.say(`open ${app}`));
      if (this.kind === "window") this.speaker.listen(this.what.window.id);
    }
    if ("window" in message) {
      this.window = message.window;
      if (this.kind === "game") this.status(this.window ? "" : `Starting ${this.name}…`);
      this.speaker.listen(this.window ? this.window.id : null);
    }
    if (message.notice) toast(message.notice);
    if (message.ended) this.finish(`${this.name} was closed`);
    if (message.error) this.finish(message.error);
  }

  /** A way to show the picture, or a format, that does not work here: without it from now on. */
  refuse(name) {
    if (name === "h264") {
      if (this.way !== "fast") return this.finish("This TV cannot show the picture");
      name = "fast";
    }
    if (refused.has(name)) return;
    refused.add(name);
    Store.write("without", Array.from(refused));
    if (this.socket) this.socket.close();
  }

  /** The TV does not draw this size in time: a smaller one, and only then its player, which reacts late. */
  smaller() {
    const next = [900, 720, 540].find((height) => height < this.height);
    if (!next) {
      toast("This TV is too slow for the fast way, its own player shows the picture now");
      return this.refuse("fast");
    }
    Store.write("fastest", next);
    toast(`${next}p from now on, so that it reacts at once`);
    this.restart();
  }

  open(app) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) this.say(`open ${app.command}`);
    else this.waiting.push(app.command);
  }

  say(text) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) this.socket.send(text);
  }

  status(text) {
    if ($("statustext").textContent !== text) $("statustext").textContent = text || $("statustext").textContent;
    $("status").classList.toggle("on", !!text);
  }

  // --- the remote -------------------------------------------------------------------------------

  /** A key of the remote or of a keyboard. */
  key(event, down) {
    const code = event.keyCode;
    const way = { 37: "left", 38: "up", 39: "right", 40: "down" }[code];
    if (this.arrows === "mouse" && (way || code === 13)) {
      if (event.repeat) return;
      if (way) {
        if (down) this.held.set(way, performance.now());
        else this.held.delete(way);
      } else this.button(0, down);
      return;
    }
    const digit = code >= 48 && code <= 57 ? `Digit${code - 48}` : null;
    const name = KEYS_OF_REMOTE[code] || (event.code && event.code !== "Unidentified" ? event.code : digit);
    if (name && !event.repeat) Pc.send("key_event", [name, down]); // the PC repeats a held key itself
  }

  tap(name) {
    Pc.send("key_event", [name, true]);
    Pc.send("key_event", [name, false]);
  }

  moved(event) {
    const box = this.box();
    this.pointer = [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height].map((n) => Math.min(1, Math.max(0, n)));
    this.turned = true;
  }

  /** Where the picture is: a window need not have the shape of the TV. */
  box() {
    const width = (this.picture && this.picture.width) || 16;
    const height = (this.picture && this.picture.height) || 9;
    const by = Math.min(innerWidth / width, innerHeight / height);
    return { left: (innerWidth - width * by) / 2, top: (innerHeight - height * by) / 2, width: width * by, height: height * by };
  }

  button(number, down) {
    if (!down && !this.pressed.has(number)) return;
    if (down) this.pressed.add(number);
    else this.pressed.delete(number);
    this.point();
    Pc.send("screen_button", [number, down]);
  }

  point() {
    if (!this.turned) return;
    this.turned = false;
    if (this.kind === "window") Pc.send("window_pointer", [this.what.window.id].concat(this.pointer));
    else Pc.send("screen_pointer", this.pointer);
  }

  scroll(event) {
    this.wheel = (this.wheel || 0) + event.deltaY / (event.deltaMode ? 3 : 100);
    const notches = Math.trunc(this.wheel);
    if (!notches) return;
    this.wheel -= notches;
    this.point();
    Pc.send("scroll", [notches > 0 ? "down" : "up", Math.abs(notches)]);
  }

  tick() {
    if (this.over) return;
    requestAnimationFrame(() => this.tick());
    if (this.held.size) {
      const now = performance.now();
      const step = (way) => (this.held.has(way) ? 0.0016 + 0.009 * Math.min(1, (now - this.held.get(way)) / 900) : 0);
      const x = step("right") - step("left");
      const y = (step("down") - step("up")) * (16 / 9);
      this.pointer = [this.pointer[0] + x, this.pointer[1] + y].map((n) => Math.min(1, Math.max(0, n)));
      this.turned = true;
    }
    this.point();
  }

  release() {
    this.held.clear();
    this.pressed.clear();
    Pc.send("release_keys");
    Pads.release();
  }

  setArrows(value) {
    this.release();
    this.arrows = value;
    Store.write(`arrows-${this.kind}`, value);
  }

  toggleSound() {
    const on = this.speaker.toggle();
    Store.write("sound", on);
    return on;
  }

  // ----------------------------------------------------------------------------------------------

  look() {
    if (!this.picture) return;
    const frames = this.picture.frames;
    const bytes = this.bytes;
    this.picture.frames = this.bytes = 0;
    const wanted = Settings.get("stats") === "on";
    // from a press to the picture of it: to the PC and back, and how far the picture is behind
    Pc.ping("ping", 900).then((answer) => (this.trip = answer && answer.ms));
    $("stats").hidden = !wanted;
    if (!wanted) return;
    const names = { h264: "H.264", hevc: "H.265", av1: "AV1" };
    // what came, and what the TV made of it: fewer shown than came is the TV, not the network
    const drawn = this.picture.drawn;
    const shown = typeof drawn === "number" && typeof this.drawn === "number" ? Math.max(0, drawn - this.drawn) : null;
    this.drawn = drawn;
    const stops = this.picture.stops || 0;
    this.picture.stops = 0;
    this.stopped = (this.stopped || 0) + stops;
    const reacts = this.reacts;
    $("stats").textContent = [
      reacts !== null && `reacts in ${reacts} ms`,
      `${this.picture.width}×${this.picture.height}`,
      `${frames} fps${shown === null ? "" : `, ${Math.min(shown, frames)} shown`}`,
      `${((bytes * 8) / 1e6).toFixed(1)} Mbit/s`,
      names[this.picture.video],
      `${this.way === "fast" ? "fast" : "player"}, ${Math.round(this.picture.delay * 1000)} ms`,
      this.way === "player" && `${this.stopped} stops`,
    ].filter(Boolean).join("  ·  ");
  }

  /** About how long it takes from a press to the picture of it, in ms. The PC takes some 30 to draw and pack it. */
  get reacts() {
    if (!this.trip || !this.picture) return null;
    return Math.round((this.trip + this.picture.delay * 1000 + 30) / 5) * 5;
  }

  /** Other settings for the picture: the same screen again, with them. */
  restart() {
    if (this.over || this.paused) return;
    const old = this.socket;
    this.socket = null;
    if (old) old.close();
    if (this.picture) this.picture.stop();
    this.speaker.listen(null);
    this.window = null;
    this.tries = this.stopped = 0;
    this.status("One moment…");
    setTimeout(() => this.again(), 500);
  }

  /** The TV shows something else: the PC need not send what nobody sees. */
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.release();
    if (this.socket) this.socket.close();
    this.socket = null;
    if (this.picture) this.picture.stop();
    this.speaker.listen(null);
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.tries = 0;
    this.window = null;
    this.status("One moment…");
    this.again();
  }

  close() {
    if (this.over) return;
    this.release();
    this.over = true;
    clearInterval(this.measure);
    this.say("leave");
    if (this.socket) this.socket.close();
    if (this.picture) this.picture.close();
    this.speaker.close();
    $("stats").hidden = true;
    $("status").className = "";
  }

  finish(text) {
    if (this.over) return;
    this.close();
    this.ended(text);
  }
}

/** The menu over a running screen. */
const Panel = {
  open(stream, { leave, addApp }) {
    if (Focus.root !== $("screen")) return;
    stream.release();
    clearTimeout(stream.hint);
    untoast();
    const { game } = stream.what;
    const close = () => this.close();
    const choice = (name, label, click, more = {}) => make("button", { class: `choice ${more.class || ""}`, f: more.first ? "first" : true, click }, icon(name), make("span", { text: label }));
    const sound = () => [icon(stream.speaker.on ? "volume" : "volume-off"), make("span", { text: stream.speaker.on ? "Sound on" : "Sound off" })];
    const arrows = () => (stream.arrows === "keys" ? [icon("arrows-move"), make("span", { text: "Arrows: keys" })] : [icon("mouse"), make("span", { text: "Arrows: mouse" })]);
    fill(
      $("panelchoices"),
      choice("player-play", "Continue", close, { first: true }),
      choice("arrows-move", "", (event) => {
        stream.setArrows(stream.arrows === "keys" ? "mouse" : "keys");
        fill(event.currentTarget, ...arrows());
      }, { class: "arrows" }),
      choice("keyboard", "Type", () => {
        close();
        Keyboard.open({ title: "Type on the PC", done: "Send", max: 1000, finished: (text) => text && Pc.send("type_text", [text]) });
      }),
      choice("arrow-back", "Enter", () => { close(); stream.tap("Enter"); }),
      choice("x", "Esc", () => { close(); stream.tap("Escape"); }),
      stream.kind === "desk" && choice("plus", "Open app", () => { close(); addApp(); }),
      choice("volume", "", (event) => {
        stream.toggleSound();
        fill(event.currentTarget, ...sound());
      }, { class: "sound" }),
      choice("settings", "Picture", () => {
        close();
        Options.open({ closed: (changed) => changed && stream.restart() });
      }),
      choice("chart-bar", "Statistics", () => {
        Settings.set("stats", Settings.get("stats") === "on" ? "off" : "on");
        stream.look();
      }),
      game && choice("trash", "Close game", () => { close(); this.end(stream, leave); }),
      choice("door-exit", "Leave", () => { close(); leave(); })
    );
    fill($("panelchoices").querySelector(".arrows"), ...arrows());
    fill($("panelchoices").querySelector(".sound"), ...sound());
    $("paneltitle").textContent = stream.title;
    const late = stream.way === "player" && stream.reacts > 400;
    $("panelnote").textContent = late ? `This TV's player is ${(stream.reacts / 1000).toFixed(1)} s behind: good for films, late for games${"VideoDecoder" in window ? ". Picture, How it is shown: Fast" : ""}` : game ? "Leave, and the game waits on the PC until you come back" : stream.kind === "desk" ? "Leave, and the windows wait on the PC" : "This window stays open on the PC";
    $("panel").classList.add("on");
    Focus.push($("panel"), { back: close });
  },

  close() {
    $("panel").classList.remove("on");
    Focus.pop($("panel"));
  },

  /** Closes the game on the PC, not only here. */
  async end(stream, leave) {
    const path = `/api/games/${encodeURIComponent(stream.what.game.id)}/close`;
    try {
      const { closed } = await Pc.api(path, {});
      if (closed || stream.over) return stream.over || leave();
      const answer = await ask("The game is still open", "It may be asking you something first, like whether to save.", ["Look at it", "Force it to close"]);
      if (answer !== 1) return;
      await Pc.api(path, { force: true });
      if (!stream.over) leave();
    } catch (error) {
      toast(error.message);
    }
  },
};
