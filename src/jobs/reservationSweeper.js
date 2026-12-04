import { randomUUID } from 'node:crypto';
import { acquireLease, releaseLease } from '../services/lease.service.js';
import { releaseExpiredReservations } from '../services/trip.service.js';

export const SWEEPER_LEASE = 'reservation-sweeper';

// Periodically releases reservations not started within RESERVATION_TTL_MINUTES.
// With several API instances only the holder of the SWEEPER_LEASE lease does the work on a tick;
// the lease outlives two intervals, so a live holder keeps it and a dead one is replaced.
// Runs never overlap within an instance. Returns { tick, stop }: tick() runs one round now,
// stop() cancels the timer, waits for a running round and gives the lease up.
export function startReservationSweeper({ intervalMs, log = console, holder = randomUUID() }) {
  const leaseMs = intervalMs * 2;
  let current = null;

  async function round() {
    if (!(await acquireLease(SWEEPER_LEASE, holder, leaseMs))) return 0;
    const released = await releaseExpiredReservations();
    if (released) log.log(`Released ${released} expired reservation(s)`);
    return released;
  }

  function tick() {
    if (!current) {
      current = round()
        .catch((err) => {
          log.error(`Releasing expired reservations failed: ${err.message}`);
          return 0;
        })
        .finally(() => {
          current = null;
        });
    }
    return current;
  }

  const timer = setInterval(tick, intervalMs);
  timer.unref();

  async function stop() {
    clearInterval(timer);
    await current;
    await releaseLease(SWEEPER_LEASE, holder).catch(() => {});
  }

  return { tick, stop, holder };
}
