const { createServer } = require("node:http");

createServer((_req, res) => {
  res.setHeader("content-type", "text/plain");
  res.end("Hello from a Docker app on V\n");
}).listen(8080, "0.0.0.0");
