// The keyboard on the screen, for the remote. A real keyboard writes into it too.
const Keyboard = (() => {
  const LETTERS = ["1234567890", "qwertyuiop", "asdfghjkl'", "zxcvbnm,.?"];
  const ACCENTS = ["áàâãäåæçč", "éèêëíìîïñ", "óòôõöøœßš", "úùûüýÿžłđ"];
  const SIGNS = ["1234567890", "!@#$%&*()=", "-_+/\\|:;\"~", "<>[]{}€£^`"];
  const CODE = ["23456789", "ABCDEFGH", "JKMNPQRS", "TVWXYZ"];
  const ADDRESS = ["123", "456", "789", ".0:"];

  let open = null; // {options, value, page, upper, typed}

  const fits = (letter) => {
    const kind = open.options.kind;
    if (kind === "code") return CODE.join("").includes(letter.toUpperCase());
    if (kind === "address") return /[0-9A-Za-z.:-]/.test(letter);
    return true;
  };

  function add(letters) {
    const { options } = open;
    let value = open.value;
    for (const letter of letters) {
      if (!fits(letter) || value.length >= (options.max || 500)) continue;
      value += options.kind === "code" ? letter.toUpperCase() : open.upper ? letter.toUpperCase() : letter;
    }
    if (value === open.value) return;
    open.value = value;
    if (open.upper) {
      open.upper = false;
      rows();
    }
    changed();
  }

  function remove() {
    open.value = open.value.slice(0, -1);
    changed();
  }

  function changed() {
    const { options, value } = open;
    if (options.changed) options.changed(value);
    show();
    if (options.kind === "code" && value.length === options.max) finish();
  }

  function show() {
    const { options, value } = open;
    if (options.kind === "code") {
      const cells = Array.from({ length: options.max }, (_, n) => make("span", { class: `cell${n === value.length ? " next" : ""}${n === 5 ? " half" : ""}`, text: value[n] || "" }));
      return fill($("kbvalue"), ...cells);
    }
    fill($("kbvalue"), make("span", { text: value }), make("i", { class: "caret" }), !value && make("span", { class: "hint", text: options.hint || "" }), make("b"));
  }

  const key = (label, click, more = {}) => make("button", Object.assign({ class: "key", f: true, text: typeof label === "string" ? label : undefined, click }, more), typeof label === "string" ? null : label);

  function rows() {
    const { options } = open;
    const kind = options.kind;
    const at = Focus.at && Focus.at.dataset.key;
    const page = kind === "code" ? CODE : kind === "address" ? ADDRESS : [LETTERS, SIGNS, ACCENTS][open.page];
    const lines = page.map((line) =>
      make("div", { class: "keys" }, ...Array.from(line).map((letter) => {
        const shown = open.upper && kind === "text" ? letter.toUpperCase() : letter;
        return key(shown, () => add(letter), { "data-key": letter, f: letter === "g" && kind === "text" ? "first" : true });
      }))
    );
    const last = make("div", { class: "keys" });
    if (kind === "text") {
      last.append(
        key(icon("arrow-big-up"), () => { open.upper = !open.upper; rows(); }, { class: `key wide${open.upper ? " on" : ""}`, "data-key": "shift" }),
        key(["#+=", "áé", "abc"][open.page], () => { open.page = (open.page + 1) % 3; rows(); }, { class: "key wide", "data-key": "page" }),
        key(icon("space"), () => add(" "), { class: "key space", "data-key": "space" })
      );
    }
    last.append(key(icon("backspace"), remove, { class: "key wide", "data-key": "backspace" }));
    if (kind !== "code") last.append(key(options.done || "Done", finish, { class: "key wide main", "data-key": "done" }));
    fill($("kbrows"), ...lines, last);
    const same = at && Array.from($("kbrows").querySelectorAll("[data-key]")).find((element) => element.dataset.key === at);
    if (same) Focus.set(same);
    else Focus.settle();
  }

  function finish() {
    const { options, value } = open;
    if (options.kind !== "code") close();
    options.finished(value);
  }

  function close() {
    if (!open) return;
    open = null;
    $("keyboard").classList.remove("on");
    Focus.pop($("keyboard"));
    document.body.classList.remove("typing");
  }

  return {
    get isOpen() {
      return !!open;
    },
    /** kind: "text", "code" or "address". finished(value), changed(value), cancelled(). */
    open(options) {
      close();
      open = { options: Object.assign({ kind: "text" }, options), value: options.value || "", page: 0, upper: false, typed: false };
      $("kbtitle").textContent = options.title || "";
      $("kbtitle").hidden = !options.title;
      $("kbvalue").className = open.options.kind;
      $("keyboard").className = `layer ${open.options.kind}`;
      show();
      Focus.push($("keyboard"), {
        back: () => {
          const { cancelled } = options;
          close();
          if (cancelled) cancelled();
        },
      });
      rows();
      Focus.first();
      document.body.classList.add("typing");
      requestAnimationFrame(() => open && $("keyboard").classList.add("on"));
    },
    /** The code was wrong: from the start. */
    clear() {
      if (!open) return;
      open.value = "";
      show();
    },
    close,
    /** A key of a real keyboard. Says whether it was one for here. */
    typed(event) {
      if (!open) return false;
      if (event.keyCode === 8) remove();
      else if (event.keyCode === 13 && open.typed) finish();
      else if (event.key && Array.from(event.key).length === 1 && !event.ctrlKey && !event.metaKey) add(event.key);
      else {
        open.typed = false;
        return false;
      }
      if (open) open.typed = true;
      return true;
    },
  };
})();
