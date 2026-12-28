import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const port = Number(process.env.CALIBRATION_PORT ?? "5174");
const outputPath = process.env.CALIBRATION_RESULT_PATH ?? "/tmp/pixel-calibration-result.json";

createServer((request, response) => {
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  };
  if (request.method === "OPTIONS") {
    response.writeHead(204, headers);
    response.end();
    return;
  }
  if (request.method !== "POST" || request.url !== "/calibration-report") {
    response.writeHead(404, headers);
    response.end();
    return;
  }
  const chunks = [];
  let size = 0;
  request.on("data", (chunk) => {
    size += chunk.byteLength;
    if (size > 64 * 1024) {
      request.destroy();
      return;
    }
    chunks.push(chunk);
  });
  request.on("end", () => {
    try {
      const body = Buffer.concat(chunks).toString("utf8");
      JSON.parse(body);
      writeFileSync(outputPath, `${body}\n`);
      response.writeHead(200, { ...headers, "content-type": "application/json" });
      response.end(JSON.stringify({ saved: true }));
    } catch {
      response.writeHead(400, { ...headers, "content-type": "application/json" });
      response.end(JSON.stringify({ saved: false }));
    }
  });
}).listen(port, "127.0.0.1", () => {
  process.stdout.write(`Calibration collector listening on http://127.0.0.1:${port}\n`);
});
