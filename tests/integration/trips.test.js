import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../../src/app.js';
import { Car } from '../../src/models/car.model.js';
import { Driver } from '../../src/models/driver.model.js';
import { Trip } from '../../src/models/trip.model.js';
import { startDb, stopDb, clearDb } from '../setup/db.js';
import { authHeader } from '../helpers/auth.js';
import { releaseExpiredReservations } from '../../src/services/trip.service.js';
import config from '../../src/config/env.js';

const app = createApp();
const URL = '/api/v1/trips';

let seq = 0;

const makeCar = (over = {}) =>
  Car.create({
    vin: `1HGCM82633A${String(100000 + seq++)}`,
    registrationNumber: `TR-${1000 + seq++}`,
    production: { make: 'Toyota', model: 'Camry', year: 2021 },
    location: { coordinates: [27.5615, 53.9006] },
    mileage: 12345,
    fuelLevel: 77,
    ...over,
  });

const makeDriver = (over = {}) =>
  Driver.create({
    licenseNumber: `LIC-${1000 + seq++}`,
    firstName: 'John',
    lastName: 'Smith',
    email: `t${seq++}@example.com`,
    dateOfBirth: new Date('1990-01-01'),
    licenseExpiresAt: new Date('2099-01-01'),
    ...over,
  });

const reserve = (carId, driverId) =>
  request(app).post(`${URL}/reservations`).set(admin).send({ carId: String(carId), driverId: String(driverId) });

beforeAll(async () => {
  await startDb();
  await Car.init();
  await Driver.init();
  await Trip.init();
});
// Every request runs as an admin (the auth rules themselves are tested in auth.test.js).
let admin;
beforeEach(async () => {
  admin = await authHeader('admin');
});
afterEach(clearDb);
afterAll(stopDb);

describe('POST /trips/reservations', () => {
  it('reserves a Free car -> 201, car Reserved, driver populated, driver.activeCar set', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    const res = await reserve(car._id, driver._id);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('Reserved');
    expect(res.body.tripHistory).toBeUndefined();
    expect(res.body.currentTrip.driver).toMatchObject({
      _id: String(driver._id),
      firstName: 'John',
      lastName: 'Smith',
      licenseNumber: driver.licenseNumber,
    });
    expect(res.body.currentTrip.reservedAt).toBeTruthy();
    expect(res.body.currentTrip.startedAt).toBeUndefined();

    const fresh = await Driver.findById(driver._id);
    expect(String(fresh.activeCar)).toBe(String(car._id));
  });

  it('unknown carId -> 404 naming Car, driver untouched', async () => {
    const driver = await makeDriver();
    const res = await reserve(new mongoose.Types.ObjectId(), driver._id);
    expect(res.status).toBe(404);
    expect(res.body.error.message).toMatch(/^Car /);
    expect((await Driver.findById(driver._id)).activeCar).toBeNull();
  });

  it('unknown driverId -> 404 naming Driver, car untouched', async () => {
    const car = await makeCar();
    const res = await reserve(car._id, new mongoose.Types.ObjectId());
    expect(res.status).toBe(404);
    expect(res.body.error.message).toMatch(/^Driver /);
    expect((await Car.findById(car._id)).status).toBe('Free');
  });

  it('malformed ids / extra keys -> 400', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    let res = await request(app).post(`${URL}/reservations`).set(admin).send({ carId: 'nope', driverId: String(driver._id) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    res = await request(app).post(`${URL}/reservations`).set(admin).send({ carId: String(car._id), driverId: '123' });
    expect(res.status).toBe(400);
    res = await request(app)
      .post(`${URL}/reservations`).set(admin)
      .send({ carId: String(car._id), driverId: String(driver._id), status: 'In Use' });
    expect(res.status).toBe(400);
  });

  it.each(['Reserved', 'In Use', 'Unavailable', 'In Service'])(
    'reserving a "%s" car -> 409 and driver stays free',
    async (status) => {
      const other = await makeDriver();
      const busy = ['Reserved', 'In Use'].includes(status);
      const car = await makeCar({
        status,
        ...(busy && { currentTrip: { driver: other._id, ...(status === 'In Use' && { startedAt: new Date() }) } }),
      });
      const driver = await makeDriver();
      const res = await reserve(car._id, driver._id);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONFLICT');
      expect(res.body.error.message).toBe(`Cannot reserve trip: car is "${status}", expected "Free"`);
      expect((await Driver.findById(driver._id)).activeCar).toBeNull();
    },
  );

  it('blocked driver -> 409, car stays Free', async () => {
    const car = await makeCar();
    const driver = await makeDriver({ isBlocked: true });
    const res = await reserve(car._id, driver._id);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/blocked/i);
    expect((await Car.findById(car._id)).status).toBe('Free');
  });

  it('driver with expired licence -> 409', async () => {
    const car = await makeCar();
    const driver = await makeDriver({ licenseExpiresAt: new Date('2000-01-01') });
    const res = await reserve(car._id, driver._id);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/expired/i);
    expect((await Car.findById(car._id)).currentTrip).toBeNull();
  });

  it('driver who already has a car -> 409, second car untouched', async () => {
    const a = await makeCar();
    const b = await makeCar();
    const driver = await makeDriver();
    expect((await reserve(a._id, driver._id)).status).toBe(201);
    const res = await reserve(b._id, driver._id);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/active reservation or trip/);
    const fresh = await Car.findById(b._id);
    expect(fresh.status).toBe('Free');
    expect(fresh.currentTrip).toBeNull();
  });
});

describe('DELETE /trips/reservations/:carId', () => {
  it('cancels -> 200, car Free, currentTrip null, driver.activeCar null', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    expect((await reserve(car._id, driver._id)).status).toBe(201);

    const res = await request(app).delete(`${URL}/reservations/${car._id}`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Free');
    expect(res.body.currentTrip).toBeNull();
    expect(res.body.tripHistory).toBeUndefined();

    expect((await Driver.findById(driver._id)).activeCar).toBeNull();
    const fresh = await Car.findById(car._id);
    expect(fresh.status).toBe('Free');
    expect(fresh.currentTrip).toBeNull();
  });

  it('driver can reserve again after cancelling', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    await request(app).delete(`${URL}/reservations/${car._id}`).set(admin);
    expect((await reserve(car._id, driver._id)).status).toBe(201);
  });

  it('cancel on a Free car -> 409', async () => {
    const car = await makeCar();
    const res = await request(app).delete(`${URL}/reservations/${car._id}`).set(admin);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Cannot cancel trip: car is "Free", expected "Reserved"');
  });

  it('cancel on an In Use car -> 409, trip untouched', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    await request(app).post(`${URL}/${car._id}/start`).set(admin);
    const res = await request(app).delete(`${URL}/reservations/${car._id}`).set(admin);
    expect(res.status).toBe(409);
    expect((await Car.findById(car._id)).status).toBe('In Use');
    expect(String((await Driver.findById(driver._id)).activeCar)).toBe(String(car._id));
  });

  it('cancel a Reserved car without currentTrip (inconsistent data) -> 200, car freed', async () => {
    // Only reachable through a raw write: the save hook forbids Reserved without currentTrip.
    const car = await makeCar();
    await Car.collection.updateOne({ _id: car._id }, { $set: { status: 'Reserved', currentTrip: null } });
    const res = await request(app).delete(`${URL}/reservations/${car._id}`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Free');
  });

  it('cancel unknown car -> 404; malformed id -> 400', async () => {
    expect((await request(app).delete(`${URL}/reservations/${new mongoose.Types.ObjectId()}`).set(admin)).status).toBe(404);
    expect((await request(app).delete(`${URL}/reservations/xyz`).set(admin)).status).toBe(400);
  });
});

describe('POST /trips/:carId/start', () => {
  it('starts a Reserved car -> 200, In Use, start mileage/fuel copied, startedAt set', async () => {
    const car = await makeCar({ mileage: 5000, fuelLevel: 42 });
    const driver = await makeDriver();
    const reserved = await reserve(car._id, driver._id);
    const before = Date.now();

    const res = await request(app).post(`${URL}/${car._id}/start`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('In Use');
    expect(res.body.tripHistory).toBeUndefined();
    expect(res.body.currentTrip.startMileage).toBe(5000);
    expect(res.body.currentTrip.startFuelLevel).toBe(42);
    expect(res.body.currentTrip.reservedAt).toBe(reserved.body.currentTrip.reservedAt);
    expect(res.body.currentTrip.driver.firstName).toBe('John');
    const startedAt = new Date(res.body.currentTrip.startedAt).getTime();
    expect(startedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(startedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('start on a Free car -> 409', async () => {
    const car = await makeCar();
    const res = await request(app).post(`${URL}/${car._id}/start`).set(admin);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Cannot start trip: car is "Free", expected "Reserved"');
  });

  it('start on an In Use car -> 409', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    expect((await request(app).post(`${URL}/${car._id}/start`).set(admin)).status).toBe(200);
    const res = await request(app).post(`${URL}/${car._id}/start`).set(admin);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Cannot start trip: car is "In Use", expected "Reserved"');
  });

  it.each([
    ['blocked', { isBlocked: true }, 'Driver is blocked'],
    ['license expired', { licenseExpiresAt: new Date('2000-01-01') }, 'Driver license has expired'],
  ])('driver %s after reserve -> 409, car stays Reserved', async (_label, change, message) => {
    const car = await makeCar();
    const driver = await makeDriver();
    expect((await reserve(car._id, driver._id)).status).toBe(201);
    await Driver.updateOne({ _id: driver._id }, { $set: change });

    const res = await request(app).post(`${URL}/${car._id}/start`).set(admin);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.message).toBe(message);
    const fresh = await Car.findById(car._id);
    expect(fresh.status).toBe('Reserved');
    expect(fresh.currentTrip.startedAt).toBeUndefined();
    expect(String((await Driver.findById(driver._id)).activeCar)).toBe(String(car._id));
  });

  it('start unknown car -> 404; malformed id -> 400', async () => {
    expect((await request(app).post(`${URL}/${new mongoose.Types.ObjectId()}/start`).set(admin)).status).toBe(404);
    expect((await request(app).post(`${URL}/bad/start`).set(admin)).status).toBe(400);
  });
});

const complete = (carId, body) => request(app).post(`${URL}/${carId}/complete`).set(admin).send(body);

async function runTrip(car, driver, { mileage, fuelLevel = 50, ...rest } = {}) {
  expect((await reserve(car._id, driver._id)).status).toBe(201);
  expect((await request(app).post(`${URL}/${car._id}/start`).set(admin)).status).toBe(200);
  return complete(car._id, { mileage, fuelLevel, ...rest });
}

describe('POST /trips/:carId/complete', () => {
  it('full flow Free->Reserved->In Use->Free updates car, history and driver', async () => {
    const car = await makeCar({ mileage: 1000, fuelLevel: 80 });
    const driver = await makeDriver();
    const res = await runTrip(car, driver, {
      mileage: 1150,
      fuelLevel: 60,
      location: { type: 'Point', coordinates: [30, 50] },
    });
    expect(res.status).toBe(200);
    expect(res.body.car.status).toBe('Free');
    expect(res.body.car.currentTrip).toBeNull();
    expect(res.body.trip).toMatchObject({
      startMileage: 1000,
      endMileage: 1150,
      startFuelLevel: 80,
      endFuelLevel: 60,
      distance: 150,
      driverSnapshot: { firstName: 'John', lastName: 'Smith', licenseNumber: driver.licenseNumber },
    });

    const fresh = await Car.findById(car._id);
    expect(fresh.mileage).toBe(1150);
    expect(fresh.fuelLevel).toBe(60);
    expect(fresh.currentTrip).toBeNull();
    expect(fresh.location.coordinates).toEqual([30, 50]);
    expect((await Car.collection.findOne({ _id: car._id })).history).toBeUndefined();
    const trips = await Trip.find({ car: car._id });
    expect(trips).toHaveLength(1);
    const t = trips[0];
    expect(String(res.body.trip._id)).toBe(String(t._id));
    expect(String(t.driver)).toBe(String(driver._id));
    expect(t.startedAt).toBeInstanceOf(Date);
    expect(t.endedAt).toBeInstanceOf(Date);
    expect(t.endedAt.getTime()).toBeGreaterThanOrEqual(t.startedAt.getTime());
    expect(t.distance).toBe(150);

    const d = await Driver.findById(driver._id);
    expect(d.activeCar).toBeNull();
    expect(d.tripsCount).toBe(1);
  });

  it('complete on Reserved car -> 409; on Free car -> 409', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    let res = await complete(car._id, { mileage: 20000, fuelLevel: 10 });
    expect(res.status).toBe(409);
    await reserve(car._id, driver._id);
    res = await complete(car._id, { mileage: 20000, fuelLevel: 10 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Cannot complete trip: car is "Reserved", expected "In Use"');
  });

  it('mileage below startMileage -> 400, car still In Use, driver unchanged', async () => {
    const car = await makeCar({ mileage: 5000 });
    const driver = await makeDriver();
    const res = await runTrip(car, driver, { mileage: 4999 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const fresh = await Car.findById(car._id);
    expect(fresh.status).toBe('In Use');
    expect(await Trip.countDocuments({ car: car._id })).toBe(0);
    const d = await Driver.findById(driver._id);
    expect(String(d.activeCar)).toBe(String(car._id));
    expect(d.tripsCount).toBe(0);
  });

  it('mileage below the car mileage raised during the trip -> 400, car still In Use', async () => {
    const car = await makeCar({ mileage: 5000 });
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    await request(app).post(`${URL}/${car._id}/start`).set(admin);
    expect((await request(app).patch(`/api/v1/cars/${car._id}`).set(admin).send({ mileage: 6000 })).status).toBe(200);

    const res = await complete(car._id, { mileage: 5500, fuelLevel: 10 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toMatch(/current mileage 6000/);
    const fresh = await Car.findById(car._id);
    expect(fresh.status).toBe('In Use');
    expect(fresh.mileage).toBe(6000);
    expect(await Trip.countDocuments({ car: car._id })).toBe(0);

    const ok = await complete(car._id, { mileage: 6000, fuelLevel: 10 });
    expect(ok.status).toBe(200);
    expect(ok.body.trip.distance).toBe(1000);
  });

  it('fuelLevel 120 -> 400; missing mileage -> 400; unknown key -> 400 (car stays In Use)', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    expect((await reserve(car._id, driver._id)).status).toBe(201);
    expect((await request(app).post(`${URL}/${car._id}/start`).set(admin)).status).toBe(200);

    const over = await complete(car._id, { mileage: 20000, fuelLevel: 120 });
    expect(over.status).toBe(400);
    expect(JSON.stringify(over.body.error.details)).toContain('body.fuelLevel');
    expect((await complete(car._id, { fuelLevel: 10 })).status).toBe(400);
    expect((await complete(car._id, { mileage: 20000, fuelLevel: 10, status: 'Free' })).status).toBe(400);
    expect(
      (await complete(car._id, { mileage: 20000, fuelLevel: 10, location: { coordinates: [200, 0] } })).status,
    ).toBe(400);

    const fresh = await Car.findById(car._id);
    expect(fresh.status).toBe('In Use');
    expect(await Trip.countDocuments({ car: car._id })).toBe(0);
    expect((await Driver.findById(driver._id)).tripsCount).toBe(0);
  });

  it('unknown car -> 404; malformed id -> 400', async () => {
    expect((await complete(new mongoose.Types.ObjectId(), { mileage: 1, fuelLevel: 1 })).status).toBe(404);
    expect((await complete('bad', { mileage: 1, fuelLevel: 1 })).status).toBe(400);
  });

  it('does not release a driver whose activeCar points to another car', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    await request(app).post(`${URL}/${car._id}/start`).set(admin);
    const elsewhere = new mongoose.Types.ObjectId();
    await Driver.collection.updateOne({ _id: driver._id }, { $set: { activeCar: elsewhere } });

    expect((await complete(car._id, { mileage: 13000, fuelLevel: 10 })).status).toBe(200);
    const d = await Driver.findById(driver._id);
    expect(String(d.activeCar)).toBe(String(elsewhere));
    expect(d.tripsCount).toBe(0);
  });

  it('driver can reserve again after completion -> 201', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    expect((await runTrip(car, driver, { mileage: 13000 })).status).toBe(200);
    expect((await reserve(car._id, driver._id)).status).toBe(201);
  });

  it('two concurrent completions: exactly one wins, one history entry', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    await request(app).post(`${URL}/${car._id}/start`).set(admin);
    const rs = await Promise.all([
      complete(car._id, { mileage: 13000, fuelLevel: 10 }),
      complete(car._id, { mileage: 13000, fuelLevel: 10 }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await Trip.countDocuments({ car: car._id })).toBe(1);
    expect((await Driver.findById(driver._id)).tripsCount).toBe(1);
  });
});

describe('trip queries', () => {
  it('GET /trips?driverId= returns that driver trips newest first with total', async () => {
    const a = await makeCar({ mileage: 100 });
    const b = await makeCar({ mileage: 200 });
    const driver = await makeDriver();
    const other = await makeDriver();
    await runTrip(a, driver, { mileage: 150, fuelLevel: 40 });
    await new Promise((r) => setTimeout(r, 15));
    await runTrip(b, driver, { mileage: 260, fuelLevel: 30 });
    await runTrip(await makeCar(), other, { mileage: 20000 });

    const res = await request(app).get(`${URL}?driverId=${driver._id}`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(20);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0].car).toMatchObject({
      _id: String(b._id),
      vin: b.vin,
      registrationNumber: b.registrationNumber,
    });
    expect(res.body.items[1].car._id).toBe(String(a._id));
    expect(res.body.items[0]).toMatchObject({
      distance: 60,
      startMileage: 200,
      endMileage: 260,
      startFuelLevel: 77,
      endFuelLevel: 30,
      fuelUsed: 47,
    });
    expect(res.body.items[0].tripId).toBeTruthy();
    expect(res.body.items[0].driver).toMatchObject({ _id: String(driver._id), firstName: 'John' });
  });

  it('filters by carId and paginates', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await runTrip(car, driver, { mileage: 13000 });
    await runTrip(car, driver, { mileage: 14000 });
    await runTrip(await makeCar(), driver, { mileage: 20000 });
    const res = await request(app).get(`${URL}?carId=${car._id}&limit=1&page=2`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items).toHaveLength(1);
  });

  it('GET /trips?from=<future date> -> empty items; invalid date -> 400', async () => {
    const car = await makeCar();
    await runTrip(car, await makeDriver(), { mileage: 13000 });
    const res = await request(app).get(`${URL}?from=2999-01-01T00:00:00Z`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ items: [], total: 0 });
    expect((await request(app).get(`${URL}?from=nope`).set(admin)).status).toBe(400);
    expect((await request(app).get(`${URL}?to=2999-01-01T00:00:00Z`).set(admin)).body.total).toBe(1);
    expect((await request(app).get(`${URL}?driverId=bad`).set(admin)).status).toBe(400);
  });

  it('from > to -> 400 on /trips and /drivers/:id/trips; empty from is ignored', async () => {
    const driver = await makeDriver();
    const range = 'from=2026-02-01&to=2026-01-01';
    for (const url of [`${URL}?${range}`, `/api/v1/drivers/${driver._id}/trips?${range}`]) {
      const res = await request(app).get(url).set(admin);
      expect(res.status, url).toBe(400);
      expect(res.body.error.details).toEqual([{ path: 'query.from', message: 'from must not be after to' }]);
    }
    expect((await request(app).get(`${URL}?from=2026-01-01&to=2026-01-01`).set(admin)).status).toBe(200);
    expect((await request(app).get(`${URL}?from=`).set(admin)).status).toBe(200);
  });

  it('GET /drivers/:id/trips lists only that driver; unknown driver -> 404', async () => {
    const driver = await makeDriver();
    await runTrip(await makeCar(), driver, { mileage: 13000 });
    await runTrip(await makeCar(), await makeDriver(), { mileage: 13000 });
    const res = await request(app).get(`/api/v1/drivers/${driver._id}/trips`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect((await request(app).get(`/api/v1/drivers/${new mongoose.Types.ObjectId()}/trips`).set(admin)).status).toBe(404);
  });

  it('GET /drivers/:id/stats after two trips sums distance and duration', async () => {
    const driver = await makeDriver();
    await runTrip(await makeCar({ mileage: 100 }), driver, { mileage: 150 });
    await runTrip(await makeCar({ mileage: 500 }), driver, { mileage: 570 });
    const res = await request(app).get(`/api/v1/drivers/${driver._id}/stats`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.tripsCount).toBe(2);
    expect(res.body.totalDistance).toBe(120);
    expect(res.body.totalDurationMinutes).toBe(0);
  });

  it('GET /drivers/:id/stats rounds totalDurationMinutes to an integer', async () => {
    const driver = await makeDriver();
    const car = await makeCar();
    const trip = (start, end) => ({
      car: car._id,
      driver: driver._id,
      startedAt: new Date(start),
      endedAt: new Date(end),
      startMileage: 0,
      endMileage: 10,
      startFuelLevel: 50,
      endFuelLevel: 40,
    });
    // 20.5 min + 30.4 min = 50.9 min
    await Trip.create([
      trip('2026-01-01T10:00:00Z', '2026-01-01T10:20:30Z'),
      trip('2026-01-02T10:00:00Z', '2026-01-02T10:30:24Z'),
    ]);
    const res = await request(app).get(`/api/v1/drivers/${driver._id}/stats`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ tripsCount: 2, totalDistance: 20, totalDurationMinutes: 51 });
  });

  it('stats for a driver with no trips -> zeros; unknown driver -> 404', async () => {
    const driver = await makeDriver();
    const res = await request(app).get(`/api/v1/drivers/${driver._id}/stats`).set(admin);
    expect(res.body).toEqual({ tripsCount: 0, totalDistance: 0, totalDurationMinutes: 0 });
    expect((await request(app).get(`/api/v1/drivers/${new mongoose.Types.ObjectId()}/stats`).set(admin)).status).toBe(404);
  });
});

describe('DELETE /trips/:carId/history/:tripId', () => {
  it('removes exactly that entry -> 204 and decrements tripsCount; unknown tripId -> 404; bad ids -> 400', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    const other = await makeDriver();
    await runTrip(car, driver, { mileage: 13000 });
    await runTrip(car, other, { mileage: 14000 });
    const before = await Trip.find({ car: car._id }).sort({ endedAt: 1 });
    expect(before).toHaveLength(2);
    const tripId = before[0]._id;
    const keptId = before[1]._id;
    expect((await Driver.findById(driver._id)).tripsCount).toBe(1);

    const res = await request(app).delete(`${URL}/${car._id}/history/${tripId}`).set(admin);
    expect(res.status).toBe(204);
    const after = await Trip.find({ car: car._id });
    expect(after.map((t) => String(t._id))).toEqual([String(keptId)]);
    expect((await Driver.findById(driver._id)).tripsCount).toBe(0);
    expect((await Driver.findById(other._id)).tripsCount).toBe(1);

    expect((await request(app).delete(`${URL}/${car._id}/history/${tripId}`).set(admin)).status).toBe(404);
    expect((await request(app).delete(`${URL}/${car._id}/history/xyz`).set(admin)).status).toBe(400);
    expect((await request(app).delete(`${URL}/bad/history/${tripId}`).set(admin)).status).toBe(400);
  });

  it('never takes tripsCount below 0', async () => {
    const driver = await makeDriver();
    const car = await makeCar();
    const trip = await Trip.create({
      car: car._id,
      driver: driver._id,
      startedAt: new Date('2026-01-01T10:00:00Z'),
      endedAt: new Date('2026-01-01T11:00:00Z'),
      startMileage: 0,
      endMileage: 1,
      startFuelLevel: 50,
      endFuelLevel: 40,
    });
    expect(driver.tripsCount).toBe(0);
    const res = await request(app).delete(`${URL}/${car._id}/history/${trip._id}`).set(admin);
    expect(res.status).toBe(204);
    expect((await Driver.findById(driver._id)).tripsCount).toBe(0);
  });

  it('works when the trip driver was deleted', async () => {
    const driver = await makeDriver();
    const car = await makeCar();
    expect((await runTrip(car, driver, { mileage: 13000 })).status).toBe(200);
    await Driver.deleteOne({ _id: driver._id });
    const tripId = (await Trip.findOne({ car: car._id }))._id;
    expect((await request(app).delete(`${URL}/${car._id}/history/${tripId}`).set(admin)).status).toBe(204);
    expect(await Trip.countDocuments({ car: car._id })).toBe(0);
  });
});

describe('trip history entries belong to their car', () => {
  it("deleting a trip through another car's id -> 404, trip kept", async () => {
    const car = await makeCar();
    const otherCar = await makeCar();
    const driver = await makeDriver();
    await runTrip(car, driver, { mileage: 13000 });
    const tripId = (await Trip.findOne({ car: car._id }))._id;
    expect((await request(app).delete(`${URL}/${otherCar._id}/history/${tripId}`).set(admin)).status).toBe(404);
    expect(await Trip.countDocuments({ car: car._id })).toBe(1);
  });
});

describe('reservation expiry', () => {
  const ttlMs = config.reservationTtlMinutes * 60_000;
  const backdate = (carId, ms) =>
    Car.collection.updateOne({ _id: carId }, { $set: { 'currentTrip.reservedAt': new Date(Date.now() - ms) } });

  it('starting an expired reservation -> 409, car stays Reserved', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    expect((await reserve(car._id, driver._id)).status).toBe(201);
    await backdate(car._id, ttlMs + 1000);
    const res = await request(app).post(`${URL}/${car._id}/start`).set(admin);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/expired/);
    expect((await Car.findById(car._id)).status).toBe('Reserved');
  });

  it('releaseExpiredReservations frees only expired reservations and their drivers', async () => {
    const [old, fresh] = [await makeCar(), await makeCar()];
    const [d1, d2] = [await makeDriver(), await makeDriver()];
    await reserve(old._id, d1._id);
    await reserve(fresh._id, d2._id);
    await backdate(old._id, ttlMs + 1000);

    expect(await releaseExpiredReservations()).toBe(1);
    const oldCar = await Car.findById(old._id);
    expect(oldCar.status).toBe('Free');
    expect(oldCar.currentTrip).toBeNull();
    expect((await Driver.findById(d1._id)).activeCar).toBeNull();
    expect((await Car.findById(fresh._id)).status).toBe('Reserved');
    expect(String((await Driver.findById(d2._id)).activeCar)).toBe(String(fresh._id));
    // Nothing left to release.
    expect(await releaseExpiredReservations()).toBe(0);
  });

  it('a trip in progress is never released, however old its reservation', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    await request(app).post(`${URL}/${car._id}/start`).set(admin);
    await backdate(car._id, ttlMs * 10);
    expect(await releaseExpiredReservations()).toBe(0);
    expect((await Car.findById(car._id)).status).toBe('In Use');
  });
});

describe('GET /trips/:tripId and DELETE /trips/:tripId', () => {
  it('GET returns the trip in the list format; unknown -> 404; malformed -> 400', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await runTrip(car, driver, { mileage: 13000 });
    const { _id: tripId } = await Trip.findOne({ car: car._id });
    const res = await request(app).get(`${URL}/${tripId}`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tripId: String(tripId),
      car: { _id: String(car._id), vin: car.vin },
      driver: { _id: String(driver._id), lastName: 'Smith' },
    });
    expect((await request(app).get(`${URL}/${new mongoose.Types.ObjectId()}`).set(admin)).status).toBe(404);
    expect((await request(app).get(`${URL}/xyz`).set(admin)).status).toBe(400);
  });

  it('a driver user reads their own trip; another driver trip -> 403', async () => {
    const car = await makeCar();
    const [own, other] = [await makeDriver(), await makeDriver()];
    await runTrip(car, other, { mileage: 13000 });
    const { _id: tripId } = await Trip.findOne({ car: car._id });
    const asOther = await authHeader('driver', { driverId: other._id });
    const asOwn = await authHeader('driver', { driverId: own._id });
    expect((await request(app).get(`${URL}/${tripId}`).set(asOther)).status).toBe(200);
    expect((await request(app).get(`${URL}/${tripId}`).set(asOwn)).status).toBe(403);
  });

  it('DELETE removes the trip and decrements tripsCount (admin only); again -> 404', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await runTrip(car, driver, { mileage: 13000 });
    const { _id: tripId } = await Trip.findOne({ car: car._id });
    const asDriver = await authHeader('driver', { driverId: driver._id });
    expect((await request(app).delete(`${URL}/${tripId}`).set(asDriver)).status).toBe(403);
    expect((await request(app).delete(`${URL}/${tripId}`).set(admin)).status).toBe(204);
    expect(await Trip.countDocuments({ _id: tripId })).toBe(0);
    expect((await Driver.findById(driver._id)).tripsCount).toBe(0);
    expect((await request(app).delete(`${URL}/${tripId}`).set(admin)).status).toBe(404);
  });

  it('the deprecated history route still works and points to its successor', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await runTrip(car, driver, { mileage: 13000 });
    const { _id: tripId } = await Trip.findOne({ car: car._id });
    const res = await request(app).delete(`${URL}/${car._id}/history/${tripId}`).set(admin);
    expect(res.status).toBe(204);
    expect(res.headers.deprecation).toBe('true');
    expect(res.headers.link).toBe(`</api/v1/trips/${tripId}>; rel="successor-version"`);
  });
});
