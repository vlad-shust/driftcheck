// tests/integration/stripe-mock.helper.ts
//
// Spawns Stripe's official `stripe-mock` server as a child process for
// integration tests. Returns the live URL + a teardown function. Tests
// can `it.skipIf(!available)` when the binary isn't on PATH (CI without
// stripe-mock pre-installed should skip rather than crash).

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";

export interface StripeMockHandle {
  baseUrl: string;
  port: number;
  stop: () => Promise<void>;
}

/** Resolve `stripe-mock` from PATH; falls back to bare name (PATH lookup). */
export function resolveStripeMock(): string {
  const candidates = [
    "/opt/homebrew/bin/stripe-mock", // Homebrew on Apple Silicon
    "/usr/local/bin/stripe-mock", // Homebrew on Intel / CI install
    "/usr/bin/stripe-mock", // Linux package
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return "stripe-mock"; // defer to PATH
}

export async function startStripeMock(): Promise<StripeMockHandle> {
  const bin = resolveStripeMock();
  // Port 0 → system-assigned; we read stderr to discover it.
  const proc: ChildProcess = spawn(bin, ["-http-port", "0"], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  let port = 0;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("stripe-mock startup timeout")),
      10_000,
    );
    let buffer = "";
    const onChunk = (chunk: Buffer): void => {
      buffer += chunk.toString();
      // stripe-mock logs: "Listening for HTTP at address: [::]:57084"
      const match = buffer.match(/Listening for HTTP at address: \[::\]:(\d+)/);
      if (match) {
        port = Number(match[1]);
        clearTimeout(timer);
        resolve();
      }
    };
    // stripe-mock writes the listening line to stdout; older versions
    // wrote to stderr. Listen on both for robustness.
    proc.stdout?.on("data", onChunk);
    proc.stderr?.on("data", onChunk);
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("exit", (code) => {
      if (port === 0) {
        clearTimeout(timer);
        reject(new Error(`stripe-mock exited with code ${code} before listening`));
      }
    });
  });

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    port,
    stop: () =>
      new Promise<void>((resolve) => {
        proc.once("exit", () => resolve());
        proc.kill("SIGTERM");
        // Hard-kill if it doesn't respond within 2s.
        setTimeout(() => {
          if (proc.exitCode === null) proc.kill("SIGKILL");
        }, 2000);
      }),
  };
}

/** Quick probe: is `stripe-mock` actually runnable on this machine? */
export async function stripeMockAvailable(): Promise<boolean> {
  try {
    const handle = await startStripeMock();
    await handle.stop();
    return true;
  } catch {
    return false;
  }
}
