// Runs jftv in a browser on the PC, with the same service code as on the TV: node tools/dev.js
const fs = require("fs");
const http = require("http");
const path = require("path");
const methods = require("../service/methods");

const app = path.join(__dirname, "../app");
const port = Number(process.env.PORT) || 8099;
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf", ".json": "application/json" };

http
  .createServer((request, response) => {
    const url = decodeURIComponent(request.url.split("?")[0]);
    if (request.method === "POST" && url.startsWith("/bus/")) {
      let text = "";
      request.on("data", (part) => (text += part));
      request.on("end", () => {
        const method = methods[url.slice(5)];
        const reply = (body) => {
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(JSON.stringify(body));
        };
        if (!method) return reply({ returnValue: false, errorText: "no such method" });
        method(JSON.parse(text || "{}")).then(
          (result) => reply(Object.assign({ returnValue: true }, result)),
          (error) => reply({ returnValue: false, errorText: error.message, why: error.why || "" })
        );
      });
      return;
    }
    const file = path.join(app, url === "/" ? "index.html" : url);
    if (!file.startsWith(app) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      response.writeHead(404);
      return response.end();
    }
    response.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(response);
  })
  .listen(port, "127.0.0.1", () => console.log(`jftv on http://localhost:${port}`));
