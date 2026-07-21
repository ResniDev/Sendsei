import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

async function availablePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const address = probe.address();
  const port = typeof address === "object" && address ? address.port : 0;
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
  return port;
}

export async function startNextTestServer() {
  const port = await availablePort();
  const webRoot = fileURLToPath(new URL("..", import.meta.url));
  const nextCli = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
  const child = spawn(process.execPath, [nextCli, "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: webRoot,
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
      SUPABASE_SECRET_KEY: "",
      ANALYSIS_PIPELINE_URL: "",
      ANALYSIS_PIPELINE_TOKEN: "",
      REVIEW_SERVICE_TOKEN: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => { output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { output += chunk.toString(); });
  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Next test server exited early.\n${output}`);
    try {
      const response = await fetch(origin, { redirect: "manual" });
      if (response.status > 0) {
        return {
          origin,
          async close() {
            if (child.exitCode !== null) return;
            child.kill();
            await new Promise((resolve) => child.once("exit", resolve));
          },
        };
      }
    } catch {
      // The server has not opened the port yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  child.kill();
  throw new Error(`Next test server did not become ready.\n${output}`);
}
