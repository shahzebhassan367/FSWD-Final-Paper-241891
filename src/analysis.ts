import { parentPort, Worker, workerData } from "node:worker_threads";
import { HttpException } from "@nestjs/common";
import { Atlas, certify, search } from "./logic";
type Task = {
  kind: "certify" | "search";
  atlas: Atlas;
  channel: string;
  amended?: boolean;
};
let active = 0;
/** At most two searches at once; they never run on the request thread. */
export function analyse(task: Task): Promise<any> {
  if (active >= 2)
    throw new HttpException("Two analyses are already running", 429);
  active++;
  return new Promise((ok, no) => {
    const w = new Worker(__filename, {
      workerData: task,
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    w.once("message", ok);
    w.once("error", no);
    w.once("exit", () => {
      active--;
      no(Error("Analysis stopped"));
    });
  });
}
if (parentPort && workerData?.kind) {
  const t = workerData as Task;
  parentPort.postMessage(
    t.kind === "certify"
      ? certify(t.atlas, t.channel, t.amended)
      : search(t.channel, t.atlas),
  );
}
