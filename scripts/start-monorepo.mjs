import { execFile, spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const isCloud = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RENDER || process.env.PORT);
const shouldOpenBrowser = process.argv.includes("--open");

function checkPortFree(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const tester = net
      .createServer()
      .once("error", () => resolve(false))
      .once("listening", () => tester.close(() => resolve(true)))
      .listen(port, host);
  });
}

async function findFreePort(startPort, maxOffset = 10) {
  for (let offset = 0; offset <= maxOffset; offset += 1) {
    const candidate = startPort + offset;
    if (await checkPortFree(candidate, "127.0.0.1")) {
      return candidate;
    }
  }
  return startPort;
}

async function isToriiHealthy(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.ok && data?.service === "torii-hrms-backend");
  } catch {
    return false;
  }
}

function openUrlInBrowser(url) {
  if (process.platform === "win32") {
    execFile("cmd.exe", ["/c", "start", "", url], { windowsHide: true });
  }
}

async function main() {
  const frontendHost = isCloud ? "0.0.0.0" : "127.0.0.1";
  const preferredFrontendPort = Number(process.env.PORT || process.env.TORII_FRONTEND_PORT || 8080);

  if (!isCloud && (await isToriiHealthy(preferredFrontendPort))) {
    const url = `http://127.0.0.1:${preferredFrontendPort}`;
    console.log(`Toriiminds HRM System is already running at ${url}`);
    if (shouldOpenBrowser) openUrlInBrowser(url);
    return;
  }

  const frontendPort = isCloud ? String(preferredFrontendPort) : String(await findFreePort(preferredFrontendPort));
  const backendPort = isCloud
    ? String(process.env.TORII_BACKEND_PORT || "4000")
    : String(await findFreePort(Number(process.env.TORII_BACKEND_PORT || 4000)));

  const backend = spawn(process.execPath, [path.join(rootDir, "backend", "dist", "server.js")], {
    cwd: path.join(rootDir, "backend"),
    env: { ...process.env, TORII_BACKEND_PORT: backendPort, TORII_BACKEND_HOST: "127.0.0.1" },
    stdio: "inherit",
  });

  // Wait for backend API health before launching Next.js so no proxy ECONNREFUSED occurs on startup
  for (let i = 0; i < 40; i += 1) {
    if (await isToriiHealthy(Number(backendPort))) break;
    await new Promise((r) => setTimeout(r, 250));
  }

  const nextBin = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");
  const frontend = spawn(process.execPath, [nextBin, "start", "-H", frontendHost, "-p", frontendPort], {
    cwd: path.join(rootDir, "frontend"),
    env: { ...process.env, TORII_BACKEND_ORIGIN: `http://127.0.0.1:${backendPort}` },
    stdio: "inherit",
  });

  let shuttingDown = false;
  function shutdown(code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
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

  if (!isCloud) {
    const url = `http://127.0.0.1:${frontendPort}`;
    for (let i = 0; i < 60; i += 1) {
      if (await isToriiHealthy(frontendPort)) {
        console.log(`Toriiminds HRM System ready at ${url}`);
        if (shouldOpenBrowser) openUrlInBrowser(url);
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

main().catch((err) => {
  console.error("[Start Monorepo Error]", err);
  process.exit(1);
});
