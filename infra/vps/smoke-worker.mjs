import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { startDomainServer } from "./domainServer.ts";

await startDomainServer(async host => host === "verified.example.net" && !existsSync("/removed"), "platform.test");
// Upstream giả trả 200 kể cả đường dẫn riêng để phát hiện Caddy chuyển tiếp sai.
for (const [index, app] of ["web", "admin", "console"].entries()) {
  createServer((req, res) => {
    if (req.headers.host === "verified.example.net" && req.url !== "/api/health" && existsSync("/removed")) res.statusCode = 404;
    res.setHeader("X-App", app);
    res.end();
  }).listen(3000 + index);
}
