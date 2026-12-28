// Puts it together: which page shows, and where a key goes.
const App = (() => {
  let stream = null;
  let retry;

  function screen(on) {
    document.body.classList.toggle("playing", on);
    if (on) Focus.push($("screen"), { back: () => Panel.open(stream, { leave: () => leave(), addApp }) });
    else Focus.pop($("screen"));
  }

  function open(what) {
    if (stream && what.app && stream.kind === "desk") {
      stream.open(what.app);
      return goOn();
    }
    if (stream) stream.close();
    Home.leave();
    stream = new Stream(what, leave);
    screen(true);
    const told = Store.read("told", 0);
    if (told > 4) return; // known by now
    Store.write("told", told + 1);
    stream.hint = setTimeout(() => toast(Pads.count ? "Back, or Select and Start held, opens the menu" : "Back opens the menu"), 2500);
  }

  function leave(text) {
    if (!stream) return;
    clearTimeout(stream.hint);
    untoast();
    stream.close();
    stream = null;
    Panel.close();
    Keyboard.close();
    screen(false);
    if (text) toast(text);
    Home.enter();
  }

  function addApp() {
    screen(false);
    Home.addApp();
  }

  function goOn() {
    if (!stream) return Home.enter();
    Home.leave();
    screen(true);
  }

  // --- the PC -------------------------------------------------------------------------------------

  function blocked(sign, title, text, command, answers) {
    clearTimeout(retry);
    fill($("blocked"), make("div", { class: "card wide" }, make("div", { class: "sign" }, icon(sign)), make("h1", { text: title }), make("p", { text }), command && make("code", { class: "command", text: command }), make("div", { class: "answers" }, ...answers.map(([label, click], n) => make("button", { class: n ? "button" : "button main", f: n ? true : "first", text: label, click })))));
    if (!$("blocked").classList.contains("on")) {
      $("blocked").classList.add("on");
      Focus.push($("blocked"), { back: exit });
    } else Focus.first();
  }

  function unblocked() {
    clearTimeout(retry);
    if (!$("blocked").classList.contains("on")) return;
    $("blocked").classList.remove("on");
    Focus.pop($("blocked"));
  }

  const another = () => {
    unblocked();
    Setup.start(start);
  };

  /** Says what is wrong with the PC and how to put it right. False: nothing that keeps from going on. */
  function trouble(error) {
    const again = ["Try again", start];
    const other = ["Pair another PC", another];
    const name = Pc.saved && Pc.saved.name;
    if (error.why === "menu") {
      blocked("lock", "Allow the menu for this TV", "Games and apps are off for a new device until you allow them. Run this on the PC, or switch it on in jfremote's admin page.", `jfremote menu "${name}" on`, [again]);
      retry = setTimeout(start, 4000);
    } else if (error.why === "unpaired") blocked("shield-lock", "Pair this TV again", "The PC does not know this TV any more.", null, [["Pair", another]]);
    else if (error.why === "certificate") blocked("shield-lock", "This is another PC", error.message, null, [["Pair again", another], again]);
    else if (error.why === "network") blocked("world", "The PC does not let this TV in", "Its network is not one that phones and TVs may connect from. Allow it in jfshell's panel, or in jfremote's config.ini.", "local_network_range", [again]);
    else if (error.why === "offline" || error.why === "service" || /paused/.test(error.message)) {
      const paused = /paused/.test(error.message);
      blocked("plug-connected-x", paused ? "jfremote is paused" : "Waiting for the PC", paused ? "Go on with it on the PC." : `${Pc.saved.host} does not answer. This goes on by itself as soon as it does.`, null, [again, other]);
      retry = setTimeout(start, 4000);
    } else return false;
    return true;
  }

  let starting = 0;
  async function start() {
    const now = ++starting;
    clearTimeout(retry);
    if (!Pc.saved) return Setup.start(start);
    try {
      await Pc.connect();
      await Pc.api("/api/games");
    } catch (error) {
      if (now === starting && !trouble(error)) {
        blocked("plug-connected-x", "Something went wrong", error.message, null, [["Try again", start], ["Pair another PC", another]]);
      }
      return;
    }
    if (now !== starting) return;
    unblocked();
    Home.forget();
    Pc.listen();
    if (!stream) Home.enter();
  }

  // --- the TV -------------------------------------------------------------------------------------

  async function tvName() {
    try {
      const info = await Bus.call("getSystemInfo", { keys: ["modelName"] }, { uri: "luna://com.webos.service.tv.systemproperty/" });
      return info.modelName ? `LG TV ${info.modelName}` : "LG TV";
    } catch (error) {
      return "LG TV";
    }
  }

  /** What this TV is and can, for when something does not work. */
  async function about() {
    const engine = (/Chrome\/(\d+)/.exec(navigator.userAgent) || [])[1];
    const parts = ["jftv 0.1.0"];
    try {
      const info = await Bus.call("getSystemInfo", { keys: ["modelName", "sdkVersion"] }, { uri: "luna://com.webos.service.tv.systemproperty/" });
      parts.push(info.modelName, info.sdkVersion && `webOS ${info.sdkVersion}`);
    } catch (error) { /* not on a TV */ }
    const { way, hard } = await videoAbilities("auto", 1280, 720, new Set()).catch(() => ({}));
    parts.push(engine && `Chromium ${engine}`, way === "fast" ? `fast way: yes, ${hard ? "with a chip" : "on the processor"}` : "fast way: no");
    return parts.filter(Boolean).join("  ·  ");
  }

  async function exit() {
    const answer = await ask("Close jftv?", "Games that wait on the PC stay there.", ["Close", "Stay"]);
    if (answer !== 0) return;
    if (stream) stream.close();
    window.close();
  }

  const onScreen = () => stream && Focus.root === $("screen");

  const WAYS = { 37: "left", 38: "up", 39: "right", 40: "down" };
  const down = new Set(); // keys that went down on the screen: only those come up there

  function pressed(event) {
    const code = event.keyCode;
    // 461 is Back on the remote, Escape stands in for it on a keyboard, but not on the PC's screen
    if (code === 461 || (code === 27 && !onScreen())) {
      event.preventDefault();
      if (!event.repeat) Focus.back();
      return;
    }
    if (onScreen()) {
      event.preventDefault();
      down.add(code);
      return stream.key(event, true);
    }
    if (Keyboard.typed(event)) return event.preventDefault();
    if (WAYS[code]) Focus.move(WAYS[code]);
    else if (code === 13) {
      if (!event.repeat) Focus.press();
    } else return;
    event.preventDefault();
  }

  function let_go(event) {
    if (!down.delete(event.keyCode) || !stream) return;
    event.preventDefault();
    stream.key(event, false);
  }

  function visible() {
    if (document.hidden) {
      NetworkTest.close();
      Home.leave();
      if (stream) stream.pause();
      Pc.quiet();
      return;
    }
    if (!Pc.saved || $("setup").classList.contains("on")) return;
    if (!stream) return start();
    Pc.connect().then(() => {
      Pc.listen();
      stream.resume();
    }, trouble);
  }

  function begin() {
    Theme.draw();
    Home.start(open);
    Focus.push($("home"), { back: Home.back, moved: Home.moved });
    $("gear").addEventListener("click", () => Options.open({ another }));

    addEventListener("keydown", pressed);
    addEventListener("keyup", let_go);
    document.addEventListener("visibilitychange", visible);
    addEventListener("contextmenu", (event) => event.preventDefault());
    $("screen").addEventListener("mousemove", (event) => onScreen() && stream.moved(event));
    $("screen").addEventListener("mousedown", (event) => {
      if (!onScreen()) return;
      event.preventDefault();
      stream.moved(event);
      stream.button(event.button, true);
    });
    addEventListener("mouseup", (event) => stream && stream.button(event.button, false));
    addEventListener("wheel", (event) => {
      if (onScreen()) return stream.scroll(event);
      const box = event.target.closest && event.target.closest("[data-scroll='y']");
      if (box) box.scrollTop += event.deltaY;
    });

    Object.assign(Pads.on, {
      playing: () => !!onScreen(),
      send: (command, args) => Pc.send(command, args),
      menu: () => Focus.back(),
      move: Focus.move,
      press: (what) => (what === "ok" ? Focus.press() : Focus.back()),
      changed: (count) => {
        $("padcount").hidden = !count;
        fill($("padcount"), icon("device-gamepad-2"), make("span", { text: String(count) }));
      },
    });
    Pads.start();
    Pc.on = { theme: Theme.take, rumble: Pads.vibrate, gamepads: Pads.limit, dropped: NetworkTest.dropped };
    start();
  }

  return { begin, exit, tvName, trouble, goOn, about };
})();

App.begin();
