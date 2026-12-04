import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import mongoose from 'mongoose';
import config from '../../src/config/env.js';
import { Car } from '../../src/models/car.model.js';
import { Driver } from '../../src/models/driver.model.js';
import { acquireLease, releaseLease } from '../../src/services/lease.service.js';
import { startReservationSweeper } from '../../src/jobs/reservationSweeper.js';
import { startDb, stopDb, clearDb } from '../setup/db.js';

let seq = 0;
const ttlMs = config.reservationTtlMinutes * 60_000;
const quiet = { log: () => {}, error: () => {} };

// A car reserved by a new driver `ageMs` ago (and that driver).
async function reservedCar(ageMs) {
  const driver = await Driver.create({
    licenseNumber: `SWP-${1000 + seq++}`,
    firstName: 'Ann',
    lastName: 'Lee',
    email: `s${seq++}@example.com`,
    dateOfBirth: new Date('1990-01-01'),
    licenseExpiresAt: new Date('2099-01-01'),
  });
  const car = await Car.create({
    vin: `5HGCM82633A${String(100000 + seq++)}`,
    registrationNumber: `SW-${1000 + seq++}`,
    production: { make: 'Skoda', model: 'Octavia', year: 2022 },
    location: { coordinates: [27.5615, 53.9006] },
    status: 'Reserved',
    currentTrip: { driver: driver._id, reservedAt: new Date(Date.now() - ageMs) },
  });
  await Driver.updateOne({ _id: driver._id }, { $set: { activeCar: car._id } });
  return { car, driver };
}

beforeAll(async () => {
  await startDb();
  await Promise.all([Car.init(), Driver.init()]);
});
afterEach(clearDb);
afterAll(stopDb);

describe('acquireLease', () => {
  const t0 = new Date('2026-01-01T10:00:00Z');
  const at = (ms) => new Date(t0.getTime() + ms);

  it('one holder at a time; the holder renews; another takes over once it expires', async () => {
    expect(await acquireLease('job', 'a', 1000, t0)).toBe(true);
    expect(await acquireLease('job', 'b', 1000, at(500))).toBe(false);
    expect(await acquireLease('job', 'a', 1000, at(900))).toBe(true); // renewed until at(1900)
    expect(await acquireLease('job', 'b', 1000, at(1500))).toBe(false);
    expect(await acquireLease('job', 'b', 1000, at(1900))).toBe(true); // expired: taken over
    expect(await acquireLease('job', 'a', 1000, at(2000))).toBe(false);
  });

  it('releaseLease frees it at once, but only for its holder', async () => {
    expect(await acquireLease('job', 'a', 60_000, t0)).toBe(true);
    await releaseLease('job', 'b');
    expect(await acquireLease('job', 'b', 60_000, t0)).toBe(false);
    await releaseLease('job', 'a');
    expect(await acquireLease('job', 'b', 60_000, t0)).toBe(true);
  });

  it('concurrent attempts: exactly one wins', async () => {
    const results = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((h) => acquireLease('race', h, 60_000, t0)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe('startReservationSweeper', () => {
  it('only the lease holder releases expired reservations; the other instance waits', async () => {
    const { car, driver } = await reservedCar(ttlMs + 1000);
    const one = startReservationSweeper({ intervalMs: 60_000, log: quiet, holder: 'instance-1' });
    const two = startReservationSweeper({ intervalMs: 60_000, log: quiet, holder: 'instance-2' });
    try {
      expect(await one.tick()).toBe(1);
      expect((await Car.findById(car._id)).status).toBe('Free');
      expect((await Driver.findById(driver._id)).activeCar).toBeNull();

      await reservedCar(ttlMs + 1000);
      // instance-1 still holds the lease: instance-2 does nothing.
      expect(await two.tick()).toBe(0);
      expect(await Car.countDocuments({ status: 'Reserved' })).toBe(1);

      // Stopping instance-1 gives the lease up, so instance-2 takes over without waiting.
      await one.stop();
      expect(await two.tick()).toBe(1);
      expect(await Car.countDocuments({ status: 'Reserved' })).toBe(0);
    } finally {
      await one.stop();
      await two.stop();
    }
  });

  it('a tick while one is running joins it instead of starting a second round', async () => {
    await reservedCar(ttlMs + 1000);
    const sweeper = startReservationSweeper({ intervalMs: 60_000, log: quiet, holder: 'solo' });
    try {
      const [a, b] = [sweeper.tick(), sweeper.tick()];
      expect(a).toBe(b);
      expect(await a).toBe(1);
    } finally {
      await sweeper.stop();
    }
  });

  it('a failing round is logged and does not stop later rounds', async () => {
    const errors = [];
    const sweeper = startReservationSweeper({
      intervalMs: 60_000,
      log: { log: () => {}, error: (m) => errors.push(m) },
      holder: 'flaky',
    });
    try {
      const real = mongoose.connection.collection('locks').updateOne;
      const locks = mongoose.connection.collection('locks');
      locks.updateOne = async () => {
        throw new Error('boom');
      };
      try {
        expect(await sweeper.tick()).toBe(0);
      } finally {
        locks.updateOne = real;
      }
      expect(errors).toEqual(['Releasing expired reservations failed: boom']);
      await reservedCar(ttlMs + 1000);
      expect(await sweeper.tick()).toBe(1);
    } finally {
      await sweeper.stop();
    }
  });
});
