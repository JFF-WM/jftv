// The settings of this TV.
const Options = (() => {
  const LIST = [
    ["size", "Picture", "Lower is lighter for the network, the TV and the PC. Above 1080p the TV's player shows it", [["540", "540p"], ["720", "720p"], ["900", "900p"], ["1080", "1080p"], ["1440", "1440p"], ["2160", "4K"]]],
    ["fps", "Frames a second", "30 needs half of everything", [["30", "30"], ["60", "60"], ["120", "120"]]],
    ["rate", "Quality", "The most the picture may use. It follows the network down by itself", [["2", "2 Mbit/s"], ["3", "3 Mbit/s"], ["5", "5 Mbit/s"], ["8", "8 Mbit/s"], ["10", "10 Mbit/s"], ["15", "15 Mbit/s"], ["25", "25 Mbit/s"], ["40", "40 Mbit/s"], ["60", "60 Mbit/s"], ["80", "80 Mbit/s"]]],
    ["way", "How it is shown", "Fast is the one for games. The TV's player can be a second or two late", [["auto", "Choose by itself"], ["fast", "Fast"], ["player", "The TV's player"]]],
    ["scale", "Size of apps", "How large apps are drawn, for reading from the sofa. Games are not changed", [["100", "100 %"], ["125", "125 %"], ["150", "150 %"], ["175", "175 %"], ["200", "200 %"]]],
    ["theme", "Colours", "", [["pc", "Same as the PC"], ["dark", "Dark"], ["light", "Light"]]],
    ["stats", "Statistics", "Frames, network and delay, over the picture", [["off", "Off"], ["on", "On"]]],
  ];

  function row([name, title, text, choices]) {
    const shown = make("span", { class: "value" });
    const line = make("button", { class: "option", f: true, "data-step": "1" }, make("span", { class: "what" }, make("b", { text: title }), text && make("small", { text })), icon("chevron-left"), shown, icon("chevron-right"));
    const at = () => Math.max(0, choices.findIndex(([value]) => value === Settings.get(name)));
    const draw = () => {
      shown.textContent = choices[at()][1];
      line.classList.toggle("least", at() === 0);
      line.classList.toggle("most", at() === choices.length - 1);
    };
    const step = (by, round) => {
      const next = round ? (at() + by) % choices.length : Math.max(0, Math.min(choices.length - 1, at() + by));
      if (next === at()) return;
      Settings.set(name, choices[next][0]);
      if (name === "way") {
        // asked for by hand: what did not work may be tried again
        refused.clear();
        Store.write("without", []);
      }
      if (name === "way" || name === "size") Store.write("fastest", Math.min(1080, Number(Settings.get("size"))));
      if (name === "theme") Theme.draw();
      draw();
    };
    line.addEventListener("step", (event) => step(event.detail));
    line.addEventListener("click", () => step(1, true));
    draw();
    return line;
  }

  // what a screen that runs has to be opened again for
  const picture = () => ["size", "fps", "rate", "way", "scale"].map(Settings.get, Settings).join();
  let before = "";
  let left = null;

  function close() {
    $("options").classList.remove("on");
    Focus.pop($("options"));
    if (left) left(picture() !== before);
    left = null;
  }

  return {
    /** `another()` pairs another PC, `closed(changed)` hears whether the picture has to be another one. */
    open({ another, closed } = {}) {
      before = picture();
      left = closed || null;
      const pc = make("button", { class: "option", f: true }, make("span", { class: "what" }, make("b", { text: "PC" }), make("small", { text: `${Pc.saved.host}, where this TV is called ${Pc.saved.name}` })), make("span", { class: "value", text: "Pair another" }), icon("chevron-right"));
      pc.addEventListener("click", () => { close(); another(); });
      const test = make("button", { class: "option", f: true, click: NetworkTest.open }, make("span", { class: "what" }, make("b", { text: "Network test" }), make("small", { text: "Ping, lost answers and speed between this TV and the PC" })), make("span", { class: "value", text: "Open" }), icon("chevron-right"));
      const list = make("div", { class: "options", "data-scroll": "y" }, ...LIST.map(row), test, another && pc, make("p", { class: "small", id: "about", text: "jftv 0.1.0" }));
      fill($("options"), make("div", { class: "sheet" }, make("h1", { text: "Settings" }), list));
      App.about().then((text) => $("about") && ($("about").textContent = text));
      $("options").classList.add("on");
      Focus.push($("options"), { back: close });
    },
  };
})();
