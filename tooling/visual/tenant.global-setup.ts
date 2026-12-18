import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

export function fixture(action: string) {
  return execFileSync(process.execPath, ["--import", "tsx", "scripts/tenant-browser-fixture.ts", action], { cwd: resolve(__dirname, "../../apps/web"), encoding: "utf8" });
}

// Parallel repeats share the read-only EN tenant. Each browser context owns its cookies and cart.
export default function globalSetup() {
  fixture("setup");
  return () => { fixture("cleanup"); };
}
