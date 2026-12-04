import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Car } from '../../src/models/car.model.js';
import { Driver } from '../../src/models/driver.model.js';
import { startDb, stopDb, clearDb } from '../setup/db.js';
import { authHeader } from '../helpers/auth.js';

const app = createApp();
const URL = '/api/v1/trips';

let seq = 0;

const makeCar = () =>
  Car.create({
    vin: `2HGCM82633A${String(100000 + seq++)}`,
    registrationNumber: `CC-${1000 + seq++}`,
    production: { make: 'Skoda', model: 'Octavia', year: 2022 },
    location: { coordinates: [27.5615, 53.9006] },
  });

const makeDriver = () =>
  Driver.create({
    licenseNumber: `CON-${1000 + seq++}`,
    firstName: 'Ann',
    lastName: 'Lee',
    email: `c${seq++}@example.com`,
    dateOfBirth: new Date('1990-01-01'),
    licenseExpiresAt: new Date('2099-01-01'),
  });

const reserve = (carId, driverId) =>
  request(app).post(`${URL}/reservations`).set(admin).send({ carId: String(carId), driverId: String(driverId) });

const countBy = (responses) =>
  responses.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {});

beforeAll(async () => {
  await startDb();
  await Car.init();
  await Driver.init();
});
// Every request runs as an admin (the auth rules themselves are tested in auth.test.js).
let admin;
beforeEach(async () => {
  admin = await authHeader('admin');
});
afterEach(clearDb);
afterAll(stopDb);

describe('reservation concurrency', () => {
  it('10 drivers reserving one car in parallel -> exactly one 201, nine 409', async () => {
    const car = await makeCar();
    const drivers = await Promise.all(Array.from({ length: 10 }, makeDriver));

    const responses = await Promise.all(drivers.map((d) => reserve(car._id, d._id)));

    expect(countBy(responses)).toEqual({ 201: 1, 409: 9 });
    const winner = responses.find((r) => r.status === 201);

    const busy = await Driver.find({ activeCar: { $ne: null } });
    expect(busy).toHaveLength(1);
    expect(String(busy[0].activeCar)).toBe(String(car._id));
    expect(String(busy[0]._id)).toBe(winner.body.currentTrip.driver._id);

    const fresh = await Car.findById(car._id);
    expect(fresh.status).toBe('Reserved');
    expect(String(fresh.currentTrip.driver)).toBe(String(busy[0]._id));
  });

  it('one driver reserving 5 cars in parallel -> exactly one 201, other cars stay Free', async () => {
    const driver = await makeDriver();
    const cars = await Promise.all(Array.from({ length: 5 }, makeCar));

    const responses = await Promise.all(cars.map((c) => reserve(c._id, driver._id)));

    expect(countBy(responses)).toEqual({ 201: 1, 409: 4 });
    const winnerId = responses.find((r) => r.status === 201).body._id;

    const fresh = await Car.find({ _id: { $in: cars.map((c) => c._id) } });
    for (const c of fresh) {
      if (String(c._id) === winnerId) {
        expect(c.status).toBe('Reserved');
        expect(String(c.currentTrip.driver)).toBe(String(driver._id));
      } else {
        expect(c.status).toBe('Free');
        expect(c.currentTrip).toBeNull();
      }
    }
    expect(String((await Driver.findById(driver._id)).activeCar)).toBe(winnerId);
  });
});

describe('reservation rollback', () => {
  it('driver claim failing after the car update rolls the car back to Free', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    // The driver passes canBook on read, then loses the claim (as if another reservation won it).
    const spy = vi.spyOn(Driver, 'findOneAndUpdate').mockResolvedValueOnce(null);
    let res;
    let claimCalls;
    try {
      res = await reserve(car._id, driver._id);
      claimCalls = spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
    expect(claimCalls).toBe(1);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Driver already has an active reservation or trip');

    const fresh = await Car.findById(car._id);
    expect(fresh.status).toBe('Free');
    expect(fresh.currentTrip).toBeNull();
    expect((await Driver.findById(driver._id)).activeCar).toBeNull();
  });
});
