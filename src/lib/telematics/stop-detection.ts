/**
 * Pure, DB-free stop/ignition dwell detection (Phase 6) — same "pure module"
 * pattern as lib/gate-events/state-machine.ts and lib/telematics/geofence-engine.ts.
 *
 * "Stopped" is confirmed from a continuous run of near-zero-speed samples,
 * never from a single reading — a lone speed=0 sample is exactly as
 * consistent with a red light as with a real stop. A gap larger than
 * MAX_SAMPLE_GAP_MINUTES between two consecutive stopped samples ends the
 * run rather than extrapolating dwell time across missing data, same
 * "never inferred across an observation gap" rule used by Phase 5's
 * excessive-idling detector in analytics-calculation-repository.ts.
 *
 * Ignition-off is different: TelematicsEvent.ignitionOn is a genuine
 * provider-reported boolean, not something derived from speed — a single
 * true-to-false transition IS a trusted explicit event, so it is allowed to
 * fire on its own (see isIgnitionOffTransition below).
 */

const STOP_SPEED_THRESHOLD_KMH = 2;
const MAX_SAMPLE_GAP_MINUTES = 10;

export interface StopSampleLike {
  recordedAt: Date;
  speedKmh: number | null;
  ignitionOn: boolean | null;
}

function isStoppedSample(sample: StopSampleLike): boolean {
  return sample.speedKmh !== null && sample.speedKmh <= STOP_SPEED_THRESHOLD_KMH;
}

/**
 * How many minutes has the vehicle been continuously stopped right up to
 * the last (most recent) sample in `samplesChronological`? Returns 0 if the
 * most recent sample is not itself a stopped reading, or if it is the only
 * sample in its run (a single sample has no measurable duration).
 * `samplesChronological` must be ordered oldest-first for one vehicle.
 */
export function computeCurrentStopDwellMinutes(samplesChronological: StopSampleLike[]): number {
  if (samplesChronological.length === 0) return 0;
  const current = samplesChronological[samplesChronological.length - 1];
  if (!isStoppedSample(current)) return 0;

  let runStart = current;
  for (let i = samplesChronological.length - 2; i >= 0; i -= 1) {
    const sample = samplesChronological[i];
    const next = samplesChronological[i + 1];
    const gapMinutes = (next.recordedAt.getTime() - sample.recordedAt.getTime()) / 60_000;
    if (!isStoppedSample(sample) || gapMinutes > MAX_SAMPLE_GAP_MINUTES) break;
    runStart = sample;
  }
  if (runStart === current) return 0;
  return (current.recordedAt.getTime() - runStart.recordedAt.getTime()) / 60_000;
}

/** True only on a genuine true -> false transition between two consecutive same-vehicle samples — never inferred from a single reading. */
export function isIgnitionOffTransition(previous: StopSampleLike | null, current: StopSampleLike): boolean {
  return previous?.ignitionOn === true && current.ignitionOn === false;
}
