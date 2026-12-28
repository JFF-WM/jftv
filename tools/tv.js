// Puts jftv on the TV with LG's tools (npm install -g @webos-tools/cli):
//
//   node tools/tv.js run          package it, install it and open it
//   node tools/tv.js install      without opening it
//   node tools/tv.js package      only make dist/*.ipk
//   node tools/tv.js log          the inspector of the running app
//   node tools/tv.js close | uninstall
//
// The TV is the one called `tv` in `ares-setup-device --list`, another one goes last: node tools/tv.js run bedroom
const { spawnSync } = require("child_process");
const path = require("path");

const root = path.join(__dirname, "..");
const { id, version } = require("../app/appinfo.json");
const [what = "help", device = "tv"] = process.argv.slice(2);

function run(command, ...args) {
  console.log(`$ ${command} ${args.join(" ")}`);
  const { status, error } = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (error && error.code === "ENOENT") {
    console.error(`${command} is not installed: npm install -g @webos-tools/cli`);
    process.exit(1);
  }
  if (status !== 0) process.exit(status || 1);
}

const STEPS = {
  package: () => run("ares-package", "--no-minify", "app", "service", "-o", "dist"),
  install: () => {
    STEPS.package();
    run("ares-install", "--device", device, `dist/${id}_${version}_all.ipk`);
  },
  run: () => {
    STEPS.install();
    run("ares-launch", "--device", device, id);
  },
  close: () => run("ares-launch", "--device", device, "--close", id),
  log: () => run("ares-inspect", "--device", device, "--app", id, "--open"),
  uninstall: () => run("ares-install", "--device", device, "--remove", id),
};

if (STEPS[what]) STEPS[what]();
else console.log(`node tools/tv.js ${Object.keys(STEPS).join(" | ")} [device]`);
