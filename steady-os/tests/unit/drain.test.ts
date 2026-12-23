import { expect, it, vi } from "vitest";

const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", () => ({ after }));
import { drainShared, scheduleDrain } from "@/lib/jobs/drain";

it("runs once more for a request that ends while a run is going, and never drops one", async () => {
  let release = () => {};
  const run = vi.fn(() => new Promise<void>((r) => { release = r; }));
  const first = drainShared(run);
  const others = [drainShared(run), drainShared(run)];
  expect(run).toHaveBeenCalledTimes(1);
  release(); await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  release(); await Promise.all([first, ...others]);
  expect(run).toHaveBeenCalledTimes(2);
});

it("schedules for every request, but not for work a job queues itself", async () => {
  scheduleDrain(); scheduleDrain();
  expect(after).toHaveBeenCalledTimes(2);
  await drainShared(async () => scheduleDrain());
  expect(after).toHaveBeenCalledTimes(2);
});
