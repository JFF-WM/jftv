// The service of jftv on the TV's bus. What it does is in bridge.js and finder.js.
const Service = require("webos-service");
const methods = require("./methods");

const service = new Service("app.jftv.service");
const open = new Set(); // the subscriptions of the app, while it is open
let wanted = false;
let activity = null; // "asked" until the TV has made it

function keep(on) {
  wanted = on;
  if (on && !activity) {
    activity = "asked";
    service.activityManager.create("jftv", (created) => {
      activity = created;
      if (!wanted) keep(false);
    });
  } else if (!on && activity && activity !== "asked") {
    service.activityManager.complete(activity, () => {});
    activity = null;
  }
}

function answer(message, work) {
  work.then(
    (result) => message.respond(Object.assign({ returnValue: true }, result)),
    (error) => message.respond({ returnValue: false, errorCode: 1, errorText: error.message, why: error.why || "" })
  );
}

for (const name of ["find", "look", "pair"]) {
  service.register(name, (message) => answer(message, methods[name](message.payload || {})));
}

service.register(
  "open",
  (message) => {
    if (message.isSubscription) open.add(message.uniqueToken);
    // without an activity the TV ends a service after 5 seconds
    keep(true);
    answer(message, methods.open(message.payload || {}));
  },
  (message) => {
    open.delete(message.uniqueToken);
    if (open.size) return;
    methods.close();
    keep(false);
  }
);
