// Pairs this TV with a PC: find it, look at its certificate, type the code that it shows.
const Setup = (() => {
  let done = () => {};
  let run = 0; // a search or a pairing that was left must not go on

  const step = (sign, title, text, ...rest) => fill($("setup"), make("div", { class: "card wide" }, make("div", { class: "sign" }, icon(sign)), make("h1", { text: title }), make("p", { text }), ...rest));

  function layer(back) {
    $("setup").classList.add("on");
    if (Focus.root !== $("setup")) {
      Focus.pop($("setup"));
      Focus.push($("setup"), { back });
    } else Focus.settle();
  }

  async function find() {
    const now = ++run;
    const other = () => make("button", { class: "button", f: true, text: "Type its address", click: address });
    step("world", "Looking for your PC", "jfremote has to run on it, in the same network as this TV.", make("span", { class: "spinner" }), make("div", { class: "answers" }, other()));
    layer(leave);
    let found = [];
    try {
      found = (await Bus.call("find")).found;
    } catch (error) {
      toast(error.message);
    }
    if (now !== run) return;
    if (!found.length) {
      step("plug-connected-x", "No PC found", "Start jfremote on the PC, and let its firewall pass port 5000. If the PC is in another network, type its address.", make("div", { class: "answers" }, make("button", { class: "button main", f: "first", text: "Look again", click: find }), other()));
    } else {
      const pick = (pc) => make("button", { class: "pick", f: true, click: () => look(pc.host, pc.port) }, icon("device-desktop"), make("span", { text: pc.host }), icon("chevron-right"));
      step("device-desktop", found.length === 1 ? "Found your PC" : "Which one is your PC?", "Choose it to pair this TV.", make("div", { class: "picks" }, ...found.map(pick)), make("div", { class: "answers" }, make("button", { class: "button", f: true, text: "Look again", click: find }), other()));
    }
    layer(leave);
    Focus.first();
  }

  function address() {
    run++;
    Keyboard.open({
      title: "The address of the PC",
      hint: "192.168.0.10",
      kind: "address",
      value: (Pc.saved && Pc.saved.host) || "192.168.",
      done: "Connect",
      max: 60,
      finished: (value) => {
        const [host, port] = value.split(":");
        look(host, Number(port) || 5000);
      },
      cancelled: () => $("setup").classList.contains("on") && find(),
    });
  }

  async function look(host, port) {
    const now = ++run;
    step("shield-lock", "One moment", `Asking ${host}…`, make("span", { class: "spinner" }));
    layer(find);
    try {
      const { pin } = await Bus.call("look", { host, port });
      if (now === run) code({ host, port, pin });
    } catch (error) {
      if (now !== run) return;
      step("plug-connected-x", "The PC does not answer", `Nothing answers on ${host}:${port}. Is jfremote running, and is the port open?`, make("div", { class: "answers" }, make("button", { class: "button main", f: "first", text: "Try again", click: () => look(host, port) }), make("button", { class: "button", f: true, text: "Another PC", click: find })));
      layer(find);
      Focus.first();
    }
  }

  function code(pc) {
    const now = ++run;
    const seen = pc.pin.slice(0, 16);
    step(
      "shield-lock",
      "Type the code of the PC",
      "Run this on the PC. The code it shows works once, for 2 minutes.",
      make("code", { class: "command", text: "jfremote pair" }),
      make("p", { class: "small" }, make("span", { text: "Its certificate must begin with " }), make("b", { text: seen }), make("span", { text: ". If it does not, somebody is in between." })),
      make("p", { id: "codenote", class: "small error" })
    );
    layer(find);
    Keyboard.open({
      kind: "code",
      max: 10,
      changed: (value) => value && ($("codenote").textContent = ""),
      cancelled: find,
      finished: async (value) => {
        $("codenote").textContent = "";
        try {
          const name = await App.tvName();
          const paired = await Bus.call("pair", Object.assign({ code: value, name }, pc));
          if (now !== run) return;
          Pc.save(Object.assign({ token: paired.token, name: paired.name || name }, pc));
          Keyboard.close();
          leave();
          done();
        } catch (error) {
          if (now !== run) return;
          $("codenote").textContent = /not open/.test(error.message) ? "The PC shows no code now: run jfremote pair on it" : error.message;
          Keyboard.clear();
        }
      },
    });
  }

  function leave() {
    if (!Pc.saved) return App.exit();
    run++;
    $("setup").classList.remove("on");
    Focus.pop($("setup"));
  }

  return {
    start(finished) {
      done = finished;
      find();
    },
  };
})();
