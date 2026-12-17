import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// A history edit must never silently reset the cadence or repeat an old milestone.
export function newRegression(before, after) {
  if (before.some((entry, i) => entry.id !== after[i]?.id || entry.regression !== after[i]?.regression)) {
    throw new Error("Lịch sử story phải được bổ sung theo thứ tự merge");
  }
  return after.slice(before.length).some(entry => entry.regression === true);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = "roadmap/story-history.json";
  const previous = execFileSync("git", ["show", process.env.BEFORE + ":" + path], { encoding: "utf8" });
  const due = newRegression(JSON.parse(previous).stories, JSON.parse(readFileSync(path, "utf8")).stories);
  appendFileSync(process.env.GITHUB_OUTPUT, `due=${due}\n`);
}
