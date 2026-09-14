import "server-only";
import { prisma } from "@/lib/db/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { logger, redactForLogging } from "@/lib/observability/logger";

export class JobAlreadyRunningError extends Error {
  constructor(jobName: string) {
    super(`Job "${jobName}" is already running.`);
    this.name = "JobAlreadyRunningError";
  }
}

/**
 * A RUNNING row older than this is treated as abandoned. The process that owned it was killed
 * (deploy drain, out-of-memory, container restart) before it could record SUCCEEDED or FAILED, and
 * the partial unique index would otherwise refuse every later run of that job forever. Every job
 * works in bounded batches and finishes in minutes, so an hour is far past any genuine run.
 */
export const ABANDONED_JOB_RUN_MS = 60 * 60 * 1000;
export const ABANDONED_JOB_RUN_MESSAGE = "Abandoned: the run did not finish within the maximum run time (process stopped or crashed).";

function isUniqueConstraintViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2002";
}

/**
 * Runs one background job (8E-004) with:
 *   - a hard concurrency guarantee (the partial unique index on JobRun —
 *     see schema.prisma's own comment — turns a second overlapping
 *     invocation into a real constraint violation, caught here and raised
 *     as JobAlreadyRunningError, never a silent double-run)
 *   - a JobRun audit record: RUNNING at start, then SUCCEEDED (with the
 *     job's own return value as resultSummary) or FAILED (with the error
 *     message) at the end
 *
 * "Retry" for these jobs means "safe to invoke again on the next scheduled
 * tick" — each job function is itself idempotent (see each one's own
 * comment), so this wrapper does not need to re-invoke `fn` itself; a
 * failed run just leaves whatever was incomplete eligible for the next
 * tick to pick back up.
 */
export async function runJob<T>(jobName: string, fn: () => Promise<T>, now: Date = new Date()): Promise<T> {
  const startedAt = Date.now();
  // Conditional update, so concurrent invocations cannot both "recover" and then both run: the
  // partial unique index below still admits only one new RUNNING row.
  const abandoned = await prisma.jobRun.updateMany({
    where: { jobName, status: "RUNNING", startedAt: { lt: new Date(now.getTime() - ABANDONED_JOB_RUN_MS) } },
    data: { status: "FAILED", finishedAt: now, errorMessage: ABANDONED_JOB_RUN_MESSAGE },
  });
  if (abandoned.count > 0) logger.warn("job.abandoned_run_recovered", { jobName, recoveredCount: abandoned.count });

  let run: { id: string };
  try {
    run = await prisma.jobRun.create({ data: { jobName, status: "RUNNING" } });
  } catch (err) {
    if (isUniqueConstraintViolation(err)) throw new JobAlreadyRunningError(jobName);
    throw err;
  }

  try {
    logger.info("job.started", { jobName, jobRunId: run.id });
    const result = await fn();
    await prisma.jobRun.update({
      where: { id: run.id },
      data: { status: "SUCCEEDED", finishedAt: new Date(), resultSummary: (result ?? null) as Prisma.InputJsonValue },
    });
    logger.info("job.succeeded", { jobName, jobRunId: run.id, durationMs: Date.now() - startedAt });
    return result;
  } catch (err) {
    const safeError = redactForLogging(err instanceof Error ? err.message : "unknown error") as string;
    await prisma.jobRun.update({
      where: { id: run.id },
      data: { status: "FAILED", finishedAt: new Date(), errorMessage: safeError },
    });
    logger.error("job.failed", { jobName, jobRunId: run.id, durationMs: Date.now() - startedAt, error: err });
    throw err;
  }
}
