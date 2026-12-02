import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../../src/app.js';
import { Car } from '../../src/models/car.model.js';
import { Driver } from '../../src/models/driver.model.js';
import { startDb, stopDb, clearDb } from '../setup/db.js';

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
  request(app).post(`${URL}/reservations`).send({ carId: String(carId), driverId: String(driverId) });

beforeAll(async () => {
  await startDb();
  await Car.init();
  await Driver.init();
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
    expect(res.body.history).toBeUndefined();
    expect(res.body.currentRun.driver).toMatchObject({
      _id: String(driver._id),
      firstName: 'John',
      lastName: 'Smith',
      licenseNumber: driver.licenseNumber,
    });
    expect(res.body.currentRun.reservedAt).toBeTruthy();
    expect(res.body.currentRun.startedAt).toBeUndefined();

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
    let res = await request(app).post(`${URL}/reservations`).send({ carId: 'nope', driverId: String(driver._id) });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    res = await request(app).post(`${URL}/reservations`).send({ carId: String(car._id), driverId: '123' });
    expect(res.status).toBe(400);
    res = await request(app)
      .post(`${URL}/reservations`)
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
        ...(busy && { currentRun: { driver: other._id, ...(status === 'In Use' && { startedAt: new Date() }) } }),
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
    expect((await Car.findById(car._id)).currentRun).toBeNull();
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
    expect(fresh.currentRun).toBeNull();
  });
});

describe('DELETE /trips/reservations/:carId', () => {
  it('cancels -> 200, car Free, currentRun null, driver.activeCar null', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    expect((await reserve(car._id, driver._id)).status).toBe(201);

    const res = await request(app).delete(`${URL}/reservations/${car._id}`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('Free');
    expect(res.body.currentRun).toBeNull();
    expect(res.body.history).toBeUndefined();

    expect((await Driver.findById(driver._id)).activeCar).toBeNull();
    const fresh = await Car.findById(car._id);
    expect(fresh.status).toBe('Free');
    expect(fresh.currentRun).toBeNull();
  });

  it('driver can reserve again after cancelling', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    await request(app).delete(`${URL}/reservations/${car._id}`);
    expect((await reserve(car._id, driver._id)).status).toBe(201);
  });

  it('cancel on a Free car -> 409', async () => {
    const car = await makeCar();
    const res = await request(app).delete(`${URL}/reservations/${car._id}`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Cannot cancel trip: car is "Free", expected "Reserved"');
  });

  it('cancel on an In Use car -> 409, trip untouched', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    await request(app).post(`${URL}/${car._id}/start`);
    const res = await request(app).delete(`${URL}/reservations/${car._id}`);
    expect(res.status).toBe(409);
    expect((await Car.findById(car._id)).status).toBe('In Use');
    expect(String((await Driver.findById(driver._id)).activeCar)).toBe(String(car._id));
  });

  it('cancel unknown car -> 404; malformed id -> 400', async () => {
    expect((await request(app).delete(`${URL}/reservations/${new mongoose.Types.ObjectId()}`)).status).toBe(404);
    expect((await request(app).delete(`${URL}/reservations/xyz`)).status).toBe(400);
  });
});

describe('POST /trips/:carId/start', () => {
  it('starts a Reserved car -> 200, In Use, start mileage/fuel copied, startedAt set', async () => {
    const car = await makeCar({ mileage: 5000, fuelLevel: 42 });
    const driver = await makeDriver();
    const reserved = await reserve(car._id, driver._id);
    const before = Date.now();

    const res = await request(app).post(`${URL}/${car._id}/start`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('In Use');
    expect(res.body.history).toBeUndefined();
    expect(res.body.currentRun.startMileage).toBe(5000);
    expect(res.body.currentRun.startFuelLevel).toBe(42);
    expect(res.body.currentRun.reservedAt).toBe(reserved.body.currentRun.reservedAt);
    expect(res.body.currentRun.driver.firstName).toBe('John');
    const startedAt = new Date(res.body.currentRun.startedAt).getTime();
    expect(startedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(startedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it('start on a Free car -> 409', async () => {
    const car = await makeCar();
    const res = await request(app).post(`${URL}/${car._id}/start`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Cannot start trip: car is "Free", expected "Reserved"');
  });

  it('start on an In Use car -> 409', async () => {
    const car = await makeCar();
    const driver = await makeDriver();
    await reserve(car._id, driver._id);
    expect((await request(app).post(`${URL}/${car._id}/start`)).status).toBe(200);
    const res = await request(app).post(`${URL}/${car._id}/start`);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Cannot start trip: car is "In Use", expected "Reserved"');
  });

  it('start unknown car -> 404; malformed id -> 400', async () => {
    expect((await request(app).post(`${URL}/${new mongoose.Types.ObjectId()}/start`)).status).toBe(404);
    expect((await request(app).post(`${URL}/bad/start`)).status).toBe(400);
  });
});
