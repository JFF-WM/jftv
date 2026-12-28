// The controllers of the TV. In the menus they move the focus, on a screen they are the PC's gamepads.
const Pads = (() => {
  const NAMES = {
    0: "BTN_SOUTH", 1: "BTN_EAST", 2: "BTN_WEST", 3: "BTN_NORTH", 4: "BTN_TL", 5: "BTN_TR",
    8: "BTN_SELECT", 9: "BTN_START", 10: "BTN_THUMBL", 11: "BTN_THUMBR", 16: "BTN_MODE",
  };
  const HOLD_MS = 600;
  const REPEAT_MS = [380, 110];

  const known = new Map(); // index -> {player, down, state, since}
  let most = 4;
  let running = false;
  let held = null; // the direction that is held in the menus: {way, next}

  // set by the app: playing() says whether a screen has the controllers
  const on = { playing: () => false, send: () => {}, menu: () => {}, move: () => {}, press: () => {}, changed: () => {} };

  const list = () => Array.from((navigator.getGamepads && navigator.getGamepads()) || []).filter((pad) => pad && pad.connected);

  function read(pad) {
    const down = pad.buttons.map((button) => button.pressed);
    const stick = (n) => Math.round((pad.axes[n] || 0) * 32767);
    const trigger = (n) => Math.round(((pad.buttons[n] && pad.buttons[n].value) || 0) * 255);
    const cross = (more, less) => (down[more] ? 1 : 0) - (down[less] ? 1 : 0);
    return { down, state: [stick(0), stick(1), stick(2), stick(3), trigger(6), trigger(7), cross(15, 14), cross(13, 12)] };
  }

  function player(pad) {
    const taken = Array.from(known.values()).map((one) => one.player);
    for (let n = 0; n < most; n++) if (taken.indexOf(n) < 0) return n;
    return -1;
  }

  function release(pad) {
    if (pad.player < 0) return;
    on.send("gamepad_reset", [pad.player]);
    pad.down = [];
    pad.state = null;
  }

  function play(pad, now) {
    for (const n of Object.keys(NAMES)) if (!!now.down[n] !== !!pad.down[n]) on.send("gamepad_button", [NAMES[n], now.down[n] ? 1 : 0, pad.player]);
    if (!pad.state || now.state.some((value, n) => value !== pad.state[n])) on.send("gamepad_state", now.state.concat(pad.player));
  }

  function direction({ down, state }) {
    const far = 18000;
    if (down[12] || state[1] < -far) return "up";
    if (down[13] || state[1] > far) return "down";
    if (down[14] || state[0] < -far) return "left";
    if (down[15] || state[0] > far) return "right";
    return null;
  }

  function browse(pad, now, time) {
    if (now.down[0] && !pad.down[0]) on.press("ok");
    if (now.down[1] && !pad.down[1]) on.press("back");
    const way = direction(now);
    if (!way) return false;
    if (!held || held.way !== way) {
      held = { way, next: time + REPEAT_MS[0] };
      on.move(way);
    } else if (time >= held.next) {
      held.next = time + REPEAT_MS[1];
      on.move(way);
    }
    return true;
  }

  function tick(time) {
    if (!running) return;
    requestAnimationFrame(tick);
    const pads = list();
    for (const index of Array.from(known.keys())) {
      if (pads.some((pad) => pad.index === index)) continue;
      release(known.get(index));
      known.delete(index);
      on.changed(known.size);
    }
    let moving = false;
    for (const pad of pads) {
      const now = read(pad);
      if (!known.has(pad.index)) {
        known.set(pad.index, { player: player(pad), down: now.down, state: null, since: 0 });
        on.changed(known.size);
        continue;
      }
      const before = known.get(pad.index);
      const playing = on.playing();
      if (playing) {
        // Select and Start, or the button in the middle, held: jftv's own menu
        const asks = now.down[16] || (now.down[8] && now.down[9]);
        before.since = asks ? before.since || time : 0;
        if (before.since && time - before.since > HOLD_MS) {
          before.since = 0;
          release(before);
          before.down = now.down;
          on.menu();
          continue;
        }
        if (before.player >= 0) play(before, now);
      } else moving = browse(before, now, time) || moving;
      before.down = now.down;
      before.state = playing ? now.state : null;
    }
    if (!moving) held = null;
  }

  return {
    on,
    get count() {
      return known.size;
    },
    start() {
      if (running) return;
      running = true;
      requestAnimationFrame(tick);
    },
    limit(count) {
      most = Math.max(1, count || 1);
    },
    release: () => known.forEach(release),
    vibrate(strong, weak, ms, number) {
      for (const pad of list()) {
        const one = known.get(pad.index);
        const motors = pad.vibrationActuator;
        if (!one || one.player !== (number || 0) || !motors || !motors.playEffect) continue;
        const effect = { duration: strong || weak ? Math.min(ms, 5000) : 0, strongMagnitude: strong / 255, weakMagnitude: weak / 255 };
        const playing = motors.playEffect("dual-rumble", effect);
        if (playing && playing.catch) playing.catch(() => {});
      }
    },
  };
})();
