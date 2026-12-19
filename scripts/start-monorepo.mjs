import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const isCloud = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RENDER || process.env.PORT);
const frontendHost = isCloud ? "0.0.0.0" : "127.0.0.1";
const frontendPort = process.env.PORT || "8000";
const backendPort = process.env.TORII_BACKEND_PORT || "4000";

const backend = spawn(process.execPath, [path.join(rootDir, "backend", "dist", "server.js")], {
  cwd: path.join(rootDir, "backend"),
  env: { ...process.env, TORII_BACKEND_PORT: backendPort, TORII_BACKEND_HOST: "127.0.0.1" },
  stdio: "inherit",
});

const nextBin = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");
const frontend = spawn(
  process.execPath,
  [nextBin, "start", "-H", frontendHost, "-p", frontendPort],
  {
    cwd: path.join(rootDir, "frontend"),
    env: { ...process.env, TORII_BACKEND_ORIGIN: `http://127.0.0.1:${backendPort}` },
    stdio: "inherit",
  }
);

function shutdown(code = 0) {
  backend.kill();
  frontend.kill();
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
backend.on("exit", (code) => {
  if (code && code !== 0) shutdown(code);
});
frontend.on("exit", (code) => {
  if (code && code !== 0) shutdown(code);
});
