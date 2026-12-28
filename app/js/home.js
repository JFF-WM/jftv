// What can be opened: the games, the apps and the windows of the PC.
const Home = (() => {
  let tab = "games";
  let lists = {};
  let query = "";
  let windows = null; // the socket of the window list, while it is shown
  let pictures = new Map(); // window id -> url of its picture
  let open = () => {};
  let adding = false; // an app for the screen that is open already

  const box = () => $("content");

  function since(seconds) {
    if (!seconds) return "";
    const days = Math.floor((Date.now() / 1000 - seconds) / 86400);
    return days < 1 ? "Played today" : days < 2 ? "Played yesterday" : days < 30 ? `Played ${days} days ago` : "";
  }

  function about(game) {
    const hours = Math.floor(game.minutes / 60);
    return [game.store, hours ? `${hours} h` : game.minutes ? `${game.minutes} min` : "", since(game.last_played)].filter(Boolean).join("  ·  ");
  }

  function art(item) {
    const holder = make("span", { class: "art" }, make("b", { text: item.name.slice(0, 1).toUpperCase() }));
    const flat = item.command !== undefined ? `/app_icon/${encodeURIComponent(item.icon)}` : item.icon;
    const source = item.cover || flat;
    if (source) {
      const image = make("img", { alt: "", loading: "lazy", class: item.cover ? "" : "flat" });
      image.onload = () => holder.classList.add("drawn");
      image.onerror = () => image.remove();
      image.src = Pc.image(source);
      holder.append(image);
    }
    return holder;
  }

  const gameTile = (game) => {
    const tile = make("button", { class: "tile game", f: true, click: () => open({ game }) }, art(game), game.running && make("span", { class: "badge" }, icon("player-play"), make("span", { text: "Continue" })), make("span", { class: "name", text: game.name }));
    tile.item = game;
    return tile;
  };

  const appTile = (app) => {
    const tile = make("button", { class: "tile app", f: true, click: () => open({ app }) }, art(app), make("span", { class: "name", text: app.name }));
    tile.item = app;
    return tile;
  };

  function windowTile(window) {
    const holder = make("span", { class: "art" }, icon(window.private ? "lock" : "app-window"));
    const picture = pictures.get(window.id);
    if (picture) holder.append(make("img", { src: picture, alt: "" }));
    const click = () => (window.private ? toast("This window is private on the PC") : open({ window }));
    const tile = make("button", { class: "tile window", f: true, click }, holder, make("span", { class: "name", text: window.private ? "Private window" : window.title || window.app_id }), make("span", { class: "sub", text: window.minimized ? "Minimized" : window.output || "" }));
    tile.dataset.window = window.id;
    tile.item = window;
    return tile;
  }

  const section = (title, kind, tiles) => make("section", { class: kind }, make("h2", { text: title }), kind.startsWith("row") ? make("div", { class: "line", "data-scroll": "x" }, ...tiles) : make("div", { class: "grid" }, ...tiles));

  const message = (name, title, text) => make("div", { class: "empty" }, icon(name), make("h2", { text: title }), make("p", { text }));

  function draw() {
    const at = Focus.at && Focus.at.item;
    const content = box();
    const top = content.scrollTop;
    document.body.dataset.tab = tab;
    for (const button of $("tabs").children) button.classList.toggle("on", button.dataset.tab === tab);
    $("search").classList.toggle("on", tab === "search");
    const list = lists[tab];
    if (tab === "search") drawSearch();
    else if (!list) fill(content, make("div", { class: "empty" }, make("span", { class: "spinner" })));
    else if (tab === "games") drawGames(list);
    else if (tab === "apps") {
      const empty = { name: "Empty screen", command: "" };
      const first = make("button", { class: "tile app", f: true, click: () => open({}) }, make("span", { class: "art" }, icon("device-desktop")), make("span", { class: "name", text: empty.name }));
      fill(content, section("Apps on the PC", "wall apps", (adding ? [] : [first]).concat(list.map(appTile))));
    } else if (list.length) fill(content, section("Open on the PC", "wall windows", list.map(windowTile)));
    else fill(content, message("app-window", "No windows to show", `Nothing is open, or this TV may not see the monitor. On the PC: jfremote outputs "${Pc.saved.name}" and the monitor's name, like DP-1.`));
    content.scrollTop = top;
    if (at) {
      const same = Array.from(content.querySelectorAll(".tile")).find((tile) => tile.item && (at.id !== undefined ? tile.item.id === at.id : tile.item.command === at.command));
      if (same && Focus.root === $("home")) Focus.set(same, true);
    }
    if (Focus.root === $("home")) Focus.settle();
    if (tab !== "games") hero(null);
  }

  function drawGames(games) {
    if (!games.length) return fill(box(), message("device-gamepad-2", "No games found", "jfremote looks in Steam, Heroic, Lutris, Bottles, Faugus and the Epic launcher."));
    const recent = games.filter((game) => game.running || game.last_played).slice(0, 14);
    const names = games.slice().sort((a, b) => a.name.localeCompare(b.name));
    fill(box(), recent.length && section("Jump back in", "row recent", recent.map(gameTile)), section(recent.length ? "All games" : "Games", "wall games", names.map(gameTile)));
    const shown = Focus.at && Focus.at.item && Focus.at.item.store ? Focus.at.item : recent[0] || names[0];
    hero(shown);
  }

  function drawSearch() {
    const words = query.trim().toLowerCase();
    const match = (item) => item.name.toLowerCase().includes(words);
    const games = words ? (lists.games || []).filter(match) : [];
    const apps = words ? (lists.apps || []).filter(match).slice(0, 24) : [];
    if (!words) return fill(box(), message("search", "Search", "The games and the apps of the PC"));
    if (!games.length && !apps.length) return fill(box(), message("search", `Nothing called “${query.trim()}”`, "Try fewer letters"));
    fill(box(), games.length && section("Games", "row", games.slice(0, 20).map(gameTile)), apps.length && section("Apps", "row", apps.map(appTile)));
  }

  // --- the large picture behind the games ---------------------------------------------------------

  let heroTimer;
  let heroShown = null;
  function hero(game) {
    clearTimeout(heroTimer);
    if (!game) {
      $("backdrop").classList.remove("on");
      $("heroart").classList.remove("on");
      heroShown = null;
      return;
    }
    if (heroShown === game.id) return;
    heroTimer = setTimeout(() => {
      heroShown = game.id;
      $("herotitle").textContent = game.name;
      $("herotitle").className = game.name.length > 34 ? "long" : "";
      $("heroabout").textContent = about(game);
      fill($("heroaction"), icon("player-play"), make("span", { text: game.running ? "Continue where you left off" : "Play" }));
      const source = game.cover;
      $("heroart").classList.remove("on");
      if (!source) return $("backdrop").classList.remove("on");
      const image = new Image();
      image.onload = () => {
        if (heroShown !== game.id) return;
        // small and drawn large again: a soft picture without a filter, which is slow on a TV
        const small = document.createElement("canvas");
        small.width = 32;
        small.height = 18;
        const high = (image.width * 9) / 16;
        small.getContext("2d").drawImage(image, 0, Math.max(0, (image.height - high) * 0.3), image.width, Math.min(high, image.height), 0, 0, 32, 18);
        const large = $("backdrop").getContext("2d");
        large.imageSmoothingEnabled = true;
        large.imageSmoothingQuality = "high";
        large.drawImage(small, 0, 0, 240, 135);
        $("backdrop").classList.add("on");
        fill($("heroart"), image);
        $("heroart").classList.add("on");
      };
      image.onerror = () => $("backdrop").classList.remove("on");
      image.src = Pc.image(source);
    }, 140);
  }

  function moved(element) {
    if (tab !== "games") return;
    if (element.item && element.item.store) hero(element.item);
    document.body.classList.toggle("deep", !!element.closest(".wall"));
  }

  // ------------------------------------------------------------------------------------------------

  async function load(name) {
    if (name === "windows") return watchWindows();
    const found = await Pc.api(name === "games" ? "/api/games" : "/api/apps");
    if (name === "games") found.sort((a, b) => b.running - a.running || b.last_played - a.last_played || a.name.localeCompare(b.name));
    lists[name] = found;
  }

  function watchWindows() {
    leaveWindows();
    const socket = new WebSocket(Pc.socketUrl("/ws/windows?w=480&h=300&once=1"));
    socket.binaryType = "arraybuffer";
    windows = socket;
    socket.onmessage = ({ data }) => {
      if (windows !== socket) return;
      if (typeof data === "string") {
        const message = JSON.parse(data);
        if (message.windows) {
          lists.windows = message.windows;
          if (tab === "windows") draw();
        } else if (message.error) toast(message.error);
        return;
      }
      const id = new DataView(data).getUint32(0);
      const url = URL.createObjectURL(new Blob([new Uint8Array(data, 4)], { type: "image/jpeg" }));
      if (pictures.has(id)) URL.revokeObjectURL(pictures.get(id));
      pictures.set(id, url);
      const holder = box().querySelector(`[data-window="${id}"] .art`);
      if (!holder) return;
      const old = holder.querySelector("img");
      if (old) old.src = url;
      else holder.append(make("img", { src: url, alt: "" }));
    };
  }

  function leaveWindows() {
    if (windows) windows.close();
    windows = null;
  }

  async function show(name) {
    if (tab !== name) box().scrollTop = 0;
    tab = name;
    document.body.classList.remove("deep");
    if (name !== "windows") leaveWindows();
    draw();
    if (name === "search") return;
    try {
      await load(name);
    } catch (error) {
      if (App.trouble(error)) return;
      toast(error.message);
      if (!lists[name]) lists[name] = [];
    }
    if (tab === name && name !== "windows") draw();
  }

  function search() {
    query = "";
    show("search");
    if (!lists.apps) load("apps").then(() => tab === "search" && draw(), () => {});
    Keyboard.open({
      title: "",
      hint: "Search games and apps",
      done: "Show",
      max: 40,
      changed: (value) => {
        query = value;
        draw();
      },
      finished: () => {
        const first = box().querySelector(".tile");
        Focus.set(first || $("search"));
      },
      cancelled: () => !query && show("games"),
    });
  }

  function back() {
    if (adding) {
      adding = false;
      return App.goOn();
    }
    if (document.body.classList.contains("deep")) {
      const first = box().querySelector(".recent .tile") || box().querySelector(".tile");
      return Focus.set(first);
    }
    if (tab !== "games") return show("games").then(() => Focus.set($("tabs").children[0]));
    App.exit();
  }

  function clock() {
    $("clock").textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  return {
    moved,
    back,
    show,
    start(opener) {
      open = (what) => {
        adding = false;
        opener(what);
      };
      const tabs = [["games", "device-gamepad-2", "Games"], ["apps", "layout-grid", "Apps"], ["windows", "app-window", "On the PC"]];
      fill($("tabs"), ...tabs.map(([name, sign, label]) => make("button", { f: true, "data-tab": name, click: () => show(name) }, icon(sign), make("span", { text: label }))));
      fill($("search"), icon("search"));
      fill($("gear"), icon("settings"));
      $("search").addEventListener("click", search);
      clock();
      setInterval(clock, 10000);
    },
    /** The list of what changed while a screen was open. */
    async enter() {
      adding = false;
      await show(tab === "search" ? "games" : tab);
      if (Focus.root === $("home") && (!Focus.at || !Focus.at.item)) {
        const first = box().querySelector(".tile");
        if (first) Focus.set(first);
      }
    },
    addApp() {
      adding = true;
      show("apps").then(() => Focus.set(box().querySelector(".tile")));
    },
    leave: leaveWindows,
    forget() {
      lists = {};
      pictures.forEach((url) => URL.revokeObjectURL(url));
      pictures = new Map();
    },
  };
})();
