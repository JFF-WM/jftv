const $ = (id) => document.getElementById(id);

/** make("div", { class: "a", text: "b", f: "", click: … }, child, child) */
function make(name, about, ...children) {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(about || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "text") element.textContent = value;
    else if (key === "class") element.className = value;
    else if (key === "f") element.dataset.f = value === true ? "" : value;
    else if (typeof value === "function") element.addEventListener(key, value);
    else element.setAttribute(key, value);
  }
  for (const child of children) if (child) element.append(child);
  return element;
}

function fill(element, ...children) {
  element.textContent = "";
  for (const child of children) if (child) element.append(child);
}

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("on"), 4500);
}

function untoast() {
  $("toast").classList.remove("on");
}

/** A question over everything. Gives the number of the answer, -1 for Back. */
function ask(title, text, answers) {
  return new Promise((resolve) => {
    const done = (n) => {
      Focus.pop(layer);
      layer.remove();
      resolve(n);
    };
    const layer = make(
      "div",
      { class: "layer dialog" },
      make(
        "div",
        { class: "card" },
        make("h2", { text: title }),
        make("p", { text }),
        make("div", { class: "answers" }, ...answers.map((answer, n) => make("button", { class: n ? "button" : "button main", f: n ? true : "first", text: answer, click: () => done(n) })))
      )
    );
    document.body.append(layer);
    Focus.push(layer, { back: () => done(-1) });
  });
}
