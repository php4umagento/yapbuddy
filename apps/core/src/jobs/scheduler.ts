import type { Env } from "@yapbuddy/config";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import type { ProactiveService } from "../services/proactive.js";

const TICK_LOCK_KEY = "yapbuddy:proactive:tick_lock";
const TICK_LOCK_TTL_SEC = 120;

export function startProactiveScheduler(opts: {
  env: Env;
  proactive: ProactiveService;
  /** Extra work each tick (e.g. ledger 30-day prune). */
  onTick?: () => Promise<void>;
}) {
  const connection = new Redis(opts.env.REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue("proactive", { connection });

  // Stable jobId so two blue/green Cores do not register duplicate repeatables.
  void queue
    .add(
      "tick",
      {},
      {
        jobId: "proactive-tick",
        repeat: { every: 30 * 60 * 1000 },
        removeOnComplete: true,
        removeOnFail: 50,
      },
    )
    .catch((err) =>
      console.warn(JSON.stringify({ msg: "proactive_repeat_register", error: String(err) })),
    );

  const worker = new Worker(
    "proactive",
    async () => {
      // Belt-and-suspenders during blue/green overlap: only one Core runs the tick.
      const got = await connection.set(TICK_LOCK_KEY, String(process.pid), "EX", TICK_LOCK_TTL_SEC, "NX");
      if (got !== "OK") {
        console.log(JSON.stringify({ msg: "proactive_tick_skipped", reason: "lock" }));
        return;
      }
      try {
        const sent = await opts.proactive.runTick();
        if (sent > 0) {
          console.log(JSON.stringify({ msg: "proactive_tick", sent }));
        }
        await opts.onTick?.();
      } finally {
        const held = await connection.get(TICK_LOCK_KEY);
        if (held === String(process.pid)) {
          await connection.del(TICK_LOCK_KEY);
        }
      }
    },
    { connection },
  );

  worker.on("failed", (job, err) => {
    console.error(JSON.stringify({ msg: "proactive_failed", jobId: job?.id, error: String(err) }));
  });

  return { queue, worker };
}
