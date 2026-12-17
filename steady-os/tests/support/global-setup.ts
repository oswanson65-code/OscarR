import { execFileSync } from "node:child_process";

/** Recreates the steady_test database from the migrations before the suite runs. Set SKIP_DB=1 to run only unit tests. */
export default function setup() {
  if (process.env.SKIP_DB) return;
  execFileSync("bash", ["scripts/db-local.sh", "steady_test", "--reset"], { stdio: "pipe" });
}
