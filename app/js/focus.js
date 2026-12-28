// Moves the focus with the arrows, the way a TV does: to the nearest thing in that direction. What can
// have it is marked data-f, what scrolls data-scroll ("x" or "y"). A layer on top keeps it to itself.
const Focus = (() => {
  const layers = [];
  const top = () => layers[layers.length - 1];

  const seen = (element) => element.getClientRects().length > 0 && !element.disabled;
  const all = () => (top() ? Array.from(top().root.querySelectorAll("[data-f]")).filter(seen) : []);

  /** The box in `boxes` the arrow goes to from `from`, its number or -1. */
  function nearest(from, boxes, way) {
    const across = way === "left" || way === "right";
    const back = way === "left" || way === "up";
    const [near, far, start, end] = across ? ["left", "right", "top", "bottom"] : ["top", "bottom", "left", "right"];
    let best = -1;
    let least = Infinity;
    boxes.forEach((box, n) => {
      const ahead = back ? from[near] - box[far] : box[near] - from[far];
      const slack = Math.min(from[far] - from[near], box[far] - box[near]) * 0.4;
      if (ahead < -slack) return;
      const beside = Math.max(0, box[start] - from[end], from[start] - box[end]);
      if (across && beside > 0) return; // left and right stay in their row
      const middle = Math.abs((box[start] + box[end]) / 2 - (from[start] + from[end]) / 2);
      const score = Math.max(0, ahead) + beside * 2 + middle * (across ? 1 : 0.15);
      if (score < least) {
        least = score;
        best = n;
      }
    });
    return best;
  }

  const running = new Map();

  function scroll(box, axis, to) {
    const name = axis === "x" ? "scrollLeft" : "scrollTop";
    const from = box[name];
    const limit = axis === "x" ? box.scrollWidth - box.clientWidth : box.scrollHeight - box.clientHeight;
    const goal = Math.max(0, Math.min(limit, to));
    if (Math.abs(goal - from) < 1) return running.delete(box);
    const start = performance.now();
    const step = (now) => {
      if (running.get(box) !== step) return;
      const part = Math.min(1, Math.max(0, now - start) / 220);
      box[name] = from + (goal - from) * (1 - Math.pow(1 - part, 3));
      if (part < 1) requestAnimationFrame(step);
      else running.delete(box);
    };
    running.set(box, step);
    requestAnimationFrame(step);
  }

  /** Scrolls what is around the element until it is in the middle part. */
  function reveal(element) {
    for (let box = element.parentElement; box; box = box.parentElement) {
      const axis = box.dataset.scroll;
      if (!axis) continue;
      const outer = box.getBoundingClientRect();
      const inner = element.getBoundingClientRect();
      const [start, size, room, now] = axis === "x" ? ["left", "width", box.clientWidth, box.scrollLeft] : ["top", "height", box.clientHeight, box.scrollTop];
      const at = inner[start] - outer[start];
      const margin = Math.min(room * 0.22, Math.max(0, (room - inner[size]) / 2));
      if (at < margin) scroll(box, axis, now + at - margin);
      else if (at + inner[size] > room - margin) scroll(box, axis, now + at + inner[size] - room + margin);
    }
  }

  function set(element, quiet) {
    const layer = top();
    if (!layer || !element) return;
    if (layer.at && layer.at !== element) layer.at.classList.remove("focus");
    const changed = layer.at !== element;
    layer.at = element;
    element.classList.add("focus");
    if (!quiet) reveal(element);
    if (changed && layer.moved) layer.moved(element);
  }

  const here = () => {
    const layer = top();
    return layer && layer.at && layer.root.contains(layer.at) && seen(layer.at) ? layer.at : null;
  };

  function first() {
    const found = all();
    set(found.find((element) => element.dataset.f === "first") || found[0]);
  }

  document.addEventListener("mouseover", (event) => {
    const element = event.target.closest && event.target.closest("[data-f]");
    if (element && top() && top().root.contains(element) && seen(element)) set(element, true);
  });

  return {
    nearest,
    set,
    first,
    get at() {
      return here();
    },
    get root() {
      return top() ? top().root : null;
    },
    /** `back()` is the Back button there, `moved(element)` hears of every step. */
    push(root, { back, moved } = {}) {
      layers.push({ root, back, moved, at: null });
      first();
    },
    pop(root) {
      const n = layers.findIndex((layer) => layer.root === root);
      if (n < 0) return;
      layers.splice(n).forEach((layer) => layer.at && layer.at.classList.remove("focus"));
      if (top() && here()) here().classList.add("focus");
      else if (top()) first();
    },
    /** After the page was drawn again: keeps the focus, or gives it to the first. */
    settle() {
      if (!here()) first();
    },
    move(way) {
      const from = here();
      if (!from) return first();
      if (from.dataset.step && (way === "left" || way === "right")) return from.dispatchEvent(new CustomEvent("step", { detail: way === "left" ? -1 : 1 }));
      const others = all().filter((element) => element !== from);
      const n = nearest(from.getBoundingClientRect(), others.map((element) => element.getBoundingClientRect()), way);
      if (n < 0) return;
      // into the tabs from outside: to the one that is open
      const group = others[n].closest("[data-enter]");
      set((group && !group.contains(from) && group.querySelector(".on")) || others[n]);
    },
    press() {
      const element = here();
      if (element) element.click();
      else first();
    },
    back() {
      if (top() && top().back) top().back();
    },
  };
})();
