import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../../src/app.js';
import { Car } from '../../src/models/car.model.js';
import { Driver } from '../../src/models/driver.model.js';
import { User } from '../../src/models/user.model.js';
import { Trip } from '../../src/models/trip.model.js';
import { startDb, stopDb, clearDb } from '../setup/db.js';
import { authHeader } from '../helpers/auth.js';

// Who may read driver personal data and trip history.
const app = createApp();
const API = '/api/v1';

let seq = 0;

const makeDriver = () =>
  Driver.create({
    licenseNumber: `ACC-${1000 + seq++}`,
    firstName: 'Lena',
    lastName: 'Park',
    email: `acc${seq++}@example.com`,
    dateOfBirth: new Date('1990-01-01'),
    licenseExpiresAt: new Date('2099-01-01'),
  });

const tripOf = (driver, day) => ({
  driver: driver._id,
  driverSnapshot: { firstName: driver.firstName, lastName: driver.lastName, licenseNumber: driver.licenseNumber },
  startedAt: new Date(`2026-01-${day}T08:00:00Z`),
  endedAt: new Date(`2026-01-${day}T09:00:00Z`),
  startMileage: 100,
  endMileage: 120,
  startFuelLevel: 80,
  endFuelLevel: 70,
  distance: 20,
});

let own;
let other;
let car;
let asOwn;
let asUnlinked;
let asAdmin;

beforeAll(async () => {
  await startDb();
  await Promise.all([Car.init(), Driver.init(), User.init()]);
});

beforeEach(async () => {
  [own, other] = await Promise.all([makeDriver(), makeDriver()]);
  car = await Car.create({
    vin: `4HGCM82633A${String(100000 + seq++)}`,
    registrationNumber: `AC-${1000 + seq++}`,
    production: { make: 'Opel', model: 'Astra', year: 2019 },
    location: { coordinates: [27.5615, 53.9006] },
    mileage: 120,
  });
  await Trip.insertMany([tripOf(own, 10), tripOf(other, 11), tripOf(own, 12)].map((t) => ({ ...t, car: car._id })));
  [asOwn, asUnlinked, asAdmin] = await Promise.all([
    authHeader('driver', { driverId: own._id }),
    authHeader('driver'),
    authHeader('admin'),
  ]);
});
afterEach(clearDb);
afterAll(stopDb);

const get = (path, header) => request(app).get(`${API}${path}`).set(header);

describe('GET /drivers (list)', () => {
  it('is admin-only', async () => {
    const res = await get('/drivers', asOwn);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect((await get('/drivers', asUnlinked)).status).toBe(403);
    expect((await get('/drivers', asAdmin)).status).toBe(200);
  });
});

describe('GET /drivers/:id, /:id/trips, /:id/stats', () => {
  const paths = (id) => [`/drivers/${id}`, `/drivers/${id}/trips`, `/drivers/${id}/stats`];

  it('a driver user reads their own record, trips and stats', async () => {
    for (const path of paths(own._id)) expect((await get(path, asOwn)).status, path).toBe(200);
    const trips = await get(`/drivers/${own._id}/trips`, asOwn);
    expect(trips.body.total).toBe(2);
  });

  it('own id in upper case still counts as own', async () => {
    expect((await get(`/drivers/${String(own._id).toUpperCase()}`, asOwn)).status).toBe(200);
  });

  it("another driver's data -> 403", async () => {
    for (const path of paths(other._id)) {
      const res = await get(path, asOwn);
      expect(res.status, path).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('a driver user with no linked driver -> 403', async () => {
    for (const path of paths(own._id)) expect((await get(path, asUnlinked)).status, path).toBe(403);
  });

  it('admin reads any driver', async () => {
    for (const path of [...paths(own._id), ...paths(other._id)]) {
      expect((await get(path, asAdmin)).status, path).toBe(200);
    }
  });
});

describe('GET /trips', () => {
  it('a driver user without driverId gets only their own trips', async () => {
    const res = await get('/trips', asOwn);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    for (const item of res.body.items) expect(item.driver._id).toBe(String(own._id));
  });

  it('a driver user may pass their own driverId', async () => {
    const res = await get(`/trips?driverId=${own._id}`, asOwn);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
  });

  it("another driverId -> 403", async () => {
    const res = await get(`/trips?driverId=${other._id}`, asOwn);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('a driver user with no linked driver -> 403', async () => {
    expect((await get('/trips', asUnlinked)).status).toBe(403);
  });

  it('admin sees all trips and may filter by any driver', async () => {
    expect((await get('/trips', asAdmin)).body.total).toBe(3);
    const res = await get(`/trips?driverId=${other._id}`, asAdmin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
  });
});

describe('GET /cars/:id?includeHistory=true', () => {
  it('a driver user -> 403 with includeHistory=true, 200 without it', async () => {
    const res = await get(`/cars/${car._id}?includeHistory=true`, asOwn);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    const plain = await get(`/cars/${car._id}`, asOwn);
    expect(plain.status).toBe(200);
    expect(plain.body.tripHistory).toBeUndefined();
    expect((await get(`/cars/${car._id}?includeHistory=false`, asOwn)).status).toBe(200);
    expect((await get(`/cars/${car._id}`, asUnlinked)).status).toBe(200);
    expect((await get('/cars', asUnlinked)).status).toBe(200);
  });

  it('admin may include the history, newest first, limited by historyLimit', async () => {
    const res = await get(`/cars/${car._id}?includeHistory=true`, asAdmin);
    expect(res.status).toBe(200);
    expect(res.body.tripHistory).toHaveLength(3);
    expect(res.body.tripHistoryTotal).toBe(3);
    expect(res.body.tripHistory[0].endedAt).toBe('2026-01-12T09:00:00.000Z');
    const one = await get(`/cars/${car._id}?includeHistory=true&historyLimit=1`, asAdmin);
    expect(one.body.tripHistory).toHaveLength(1);
    expect(one.body.tripHistoryTotal).toBe(3);
    expect((await get(`/cars/${car._id}?includeHistory=true&historyLimit=0`, asAdmin)).status).toBe(400);
    // Without includeHistory the limit has no meaning: rejected rather than ignored.
    for (const q of ['historyLimit=5', 'includeHistory=false&historyLimit=5']) {
      const res = await get(`/cars/${car._id}?${q}`, asAdmin);
      expect(res.status, q).toBe(400);
      expect(res.body.error.details[0].path).toBe('query.historyLimit');
    }
  });

  it('unknown car with includeHistory=true for a driver is still 403 (no existence probe)', async () => {
    const res = await get(`/cars/${new mongoose.Types.ObjectId()}?includeHistory=true`, asOwn);
    expect(res.status).toBe(403);
  });
});

describe('currentTrip visibility', () => {
  it("a driver user sees currentTrip only on the car they hold; admin sees all", async () => {
    const mine = await Car.create({
      vin: `4HGCM82633A${String(100000 + seq++)}`,
      registrationNumber: `AC-${1000 + seq++}`,
      production: { make: 'Opel', model: 'Corsa', year: 2020 },
      location: { coordinates: [27.5615, 53.9006] },
      status: 'Reserved',
      currentTrip: { driver: own._id },
    });
    const theirs = await Car.create({
      vin: `4HGCM82633A${String(100000 + seq++)}`,
      registrationNumber: `AC-${1000 + seq++}`,
      production: { make: 'Opel', model: 'Corsa', year: 2020 },
      location: { coordinates: [27.5615, 53.9006] },
      status: 'Reserved',
      currentTrip: { driver: other._id },
    });
    expect((await get(`/cars/${mine._id}`, asOwn)).body.currentTrip.driver).toBe(String(own._id));
    expect((await get(`/cars/${theirs._id}`, asOwn)).body.currentTrip).toBeUndefined();
    const list = await get('/cars?status=Reserved', asOwn);
    const byId = new Map(list.body.items.map((c) => [c._id, c]));
    expect(byId.get(String(mine._id)).currentTrip).toBeDefined();
    expect(byId.get(String(theirs._id)).currentTrip).toBeUndefined();
    expect((await get(`/cars/${theirs._id}`, asAdmin)).body.currentTrip.driver).toBe(String(other._id));
  });
});
