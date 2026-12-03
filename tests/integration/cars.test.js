import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { Car } from '../../src/models/car.model.js';
import { Driver } from '../../src/models/driver.model.js';
import { startDb, stopDb, clearDb } from '../setup/db.js';
import { authHeader } from '../helpers/auth.js';

const app = createApp();
const URL = '/api/v1/cars';

let seq = 0;
const vin = () => `1HGCM82633A${String(100000 + seq++)}`;

const valid = (over = {}) => ({
  vin: vin(),
  registrationNumber: `ab-${1000 + seq}`,
  production: { make: 'Toyota', model: 'Camry', year: 2021, color: 'red' },
  location: { coordinates: [27.5615, 53.9006] },
  ...over,
});

const makeDriver = () =>
  Driver.create({
    licenseNumber: `LIC-${1000 + seq++}`,
    firstName: 'John',
    lastName: 'Smith',
    email: `j${seq}@example.com`,
    dateOfBirth: new Date('1990-01-01'),
    licenseExpiresAt: new Date('2099-01-01'),
  });

const seed = (over = {}) => Car.create(valid(over));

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

describe('cars API', () => {
  it('POST creates car', async () => {
    const res = await request(app).post(URL).set(admin).send(valid());
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('Free');
    expect(res.body.fuelLevel).toBe(100);
    expect(res.body.registrationNumber).toMatch(/^AB-/);
    expect(res.body.currentRun).toBeNull();
    expect(res.body.history).toBeUndefined();
  });

  it('POST invalid VIN -> 400', async () => {
    let res = await request(app).post(URL).set(admin).send(valid({ vin: '1HGCM82633A10000' }));
    expect(res.status).toBe(400);
    res = await request(app).post(URL).set(admin).send(valid({ vin: '1HGCM82633A10000I' }));
    expect(res.status).toBe(400);
  });

  it('POST location lng 200 -> 400', async () => {
    const res = await request(app).post(URL).set(admin).send(valid({ location: { coordinates: [200, 10] } }));
    expect(res.status).toBe(400);
  });

  it('POST duplicate vin / registrationNumber -> 409', async () => {
    const a = valid();
    expect((await request(app).post(URL).set(admin).send(a)).status).toBe(201);
    expect((await request(app).post(URL).set(admin).send(valid({ vin: a.vin }))).status).toBe(409);
    expect(
      (await request(app).post(URL).set(admin).send(valid({ registrationNumber: a.registrationNumber }))).status,
    ).toBe(409);
  });

  it('GET filters by status list and minFuel', async () => {
    await seed({ status: 'Free', fuelLevel: 80 });
    await seed({ status: 'In Service', fuelLevel: 60 });
    await seed({ status: 'Free', fuelLevel: 20 });
    await seed({ status: 'Unavailable', fuelLevel: 90 });
    const res = await request(app).get(`${URL}?status=Free,In Service&minFuel=50`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items.every((c) => c.fuelLevel >= 50 && c.status !== 'Unavailable')).toBe(true);
    expect(res.body.items[0].history).toBeUndefined();
    expect((await request(app).get(`${URL}?status=Bogus`).set(admin)).status).toBe(400);
  });

  it('GET filters on production.year', async () => {
    for (const year of [2019, 2020, 2022, 2023]) {
      await seed({ production: { make: 'Kia', model: 'Rio', year } });
    }
    const res = await request(app).get(`${URL}?minYear=2020&maxYear=2022`).set(admin);
    expect(res.body.items.map((c) => c.production.year).sort()).toEqual([2020, 2022]);
    const mk = await request(app).get(`${URL}?make=kia`).set(admin);
    expect(mk.body.total).toBe(4);
  });

  it('GET near returns only the nearby car, nearest first', async () => {
    await seed({ location: { coordinates: [27.57, 53.9] } });
    await seed({ location: { coordinates: [27.5615, 53.9006] } });
    await seed({ location: { coordinates: [30.0, 55.0] } });
    const res = await request(app).get(`${URL}?near=27.5615,53.9006&maxDistance=1000`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.total).toBe(2);
    expect(res.body.items[0].location.coordinates).toEqual([27.5615, 53.9006]);
    expect((await request(app).get(`${URL}?near=abc`).set(admin)).status).toBe(400);
    expect((await request(app).get(`${URL}?near=200,10`).set(admin)).status).toBe(400);
  });

  it('GET invalid minFuel / sort -> 400', async () => {
    expect((await request(app).get(`${URL}?minFuel=abc`).set(admin)).status).toBe(400);
    expect((await request(app).get(`${URL}?sort=hack`).set(admin)).status).toBe(400);
  });

  it('GET treats empty numeric query params as absent', async () => {
    await seed({ fuelLevel: 0 });
    await seed({ fuelLevel: 90 });
    const res = await request(app).get(`${URL}?minFuel=&maxMileage=&minYear=&page=&limit=`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 2, page: 1, limit: 20 });
  });

  it('GET minYear > maxYear -> 400', async () => {
    const res = await request(app).get(`${URL}?minYear=2023&maxYear=2020`).set(admin);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([
      { path: 'query.minYear', message: 'minYear must not be greater than maxYear' },
    ]);
    expect((await request(app).get(`${URL}?minYear=2020&maxYear=2020`).set(admin)).status).toBe(200);
  });

  it('GET maxDistance without near -> 400', async () => {
    const res = await request(app).get(`${URL}?maxDistance=1000`).set(admin);
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual([{ path: 'query.maxDistance', message: 'maxDistance requires near' }]);
  });

  it('PATCH { production: {} } -> 400', async () => {
    const car = await seed();
    const res = await request(app).patch(`${URL}/${car.id}`).set(admin).send({ production: {} });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('body.production');
  });

  it('GET sorts', async () => {
    await seed({ mileage: 10 });
    await seed({ mileage: 30 });
    const res = await request(app).get(`${URL}?sort=-mileage`).set(admin);
    expect(res.body.items.map((c) => c.mileage)).toEqual([30, 10]);
  });

  it('PATCH status Free -> In Service -> 200', async () => {
    const car = await seed();
    const res = await request(app).patch(`${URL}/${car.id}`).set(admin).send({ status: 'In Service' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('In Service');
  });

  it('PATCH status -> Reserved -> 400', async () => {
    const car = await seed();
    expect((await request(app).patch(`${URL}/${car.id}`).set(admin).send({ status: 'Reserved' })).status).toBe(400);
  });

  it('PATCH on Reserved car status -> Free -> 409', async () => {
    const driver = await makeDriver();
    const car = await seed({ status: 'Reserved', currentRun: { driver: driver._id } });
    expect((await request(app).patch(`${URL}/${car.id}`).set(admin).send({ status: 'Free' })).status).toBe(409);
  });

  it('PATCH mileage lower than current -> 400', async () => {
    const car = await seed({ mileage: 100 });
    expect((await request(app).patch(`${URL}/${car.id}`).set(admin).send({ mileage: 50 })).status).toBe(400);
    expect((await request(app).patch(`${URL}/${car.id}`).set(admin).send({ mileage: 150 })).status).toBe(200);
  });

  it('PATCH with currentRun / history in body -> 400', async () => {
    const car = await seed();
    expect((await request(app).patch(`${URL}/${car.id}`).set(admin).send({ currentRun: null })).status).toBe(400);
    expect((await request(app).patch(`${URL}/${car.id}`).set(admin).send({ history: [] })).status).toBe(400);
  });

  it('PUT replaces, rejects mileage decrease', async () => {
    const car = await seed({ mileage: 100 });
    const res = await request(app).put(`${URL}/${car.id}`).set(admin).send(valid({ mileage: 120, fuelLevel: 40 }));
    expect(res.status).toBe(200);
    expect(res.body.mileage).toBe(120);
    expect(res.body.fuelLevel).toBe(40);
    const low = await request(app).put(`${URL}/${car.id}`).set(admin).send(valid({ mileage: 5 }));
    expect(low.status).toBe(400);
  });

  it('GET unknown id -> 404, bad id -> 400', async () => {
    expect((await request(app).get(`${URL}/507f1f77bcf86cd799439011`).set(admin)).status).toBe(404);
    expect((await request(app).get(`${URL}/xyz`).set(admin)).status).toBe(400);
  });

  it('DELETE Free car -> 204; In Use car -> 409', async () => {
    const free = await seed();
    expect((await request(app).delete(`${URL}/${free.id}`).set(admin)).status).toBe(204);
    const driver = await makeDriver();
    const busy = await seed({ status: 'In Use', currentRun: { driver: driver._id, startedAt: new Date() } });
    expect((await request(app).delete(`${URL}/${busy.id}`).set(admin)).status).toBe(409);
  });

  it('DELETE a Free car with trip history -> 409, car kept', async () => {
    const driver = await makeDriver();
    const car = await seed({
      history: [
        {
          driver: driver._id,
          startedAt: new Date('2026-01-01T10:00:00Z'),
          endedAt: new Date('2026-01-01T11:00:00Z'),
          startMileage: 100,
          endMileage: 112,
          startFuelLevel: 90,
          endFuelLevel: 80,
        },
      ],
    });
    const res = await request(app).delete(`${URL}/${car.id}`).set(admin);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(res.body.error.message).toMatch(/trip history/);
    expect(res.body.error.message).toMatch(/Unavailable/);
    const fresh = await Car.findById(car._id);
    expect(fresh).not.toBeNull();
    expect(fresh.history).toHaveLength(1);
  });

  it('DELETE a Free car without history -> 204, gone; unknown id -> 404', async () => {
    const car = await seed();
    expect((await request(app).delete(`${URL}/${car.id}`).set(admin)).status).toBe(204);
    expect(await Car.findById(car._id)).toBeNull();
    expect((await request(app).delete(`${URL}/${car.id}`).set(admin)).status).toBe(404);
  });

  it('save hook rejects Reserved without currentRun', async () => {
    await expect(Car.create(valid({ status: 'Reserved' }))).rejects.toThrow(/currentRun/);
  });

  it('GET /:id?includeHistory=true returns history with populated driver', async () => {
    const driver = await makeDriver();
    const car = await seed({
      history: [
        {
          driver: driver._id,
          driverSnapshot: { firstName: 'John', lastName: 'Smith', licenseNumber: driver.licenseNumber },
          startedAt: new Date('2026-01-01T10:00:00Z'),
          endedAt: new Date('2026-01-01T11:00:00Z'),
          startMileage: 100,
          endMileage: 112,
          startFuelLevel: 90,
          endFuelLevel: 80,
        },
      ],
    });
    const plain = await request(app).get(`${URL}/${car.id}`).set(admin);
    expect(plain.body.history).toBeUndefined();
    const res = await request(app).get(`${URL}/${car.id}?includeHistory=true`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.history).toHaveLength(1);
    expect(res.body.history[0].distance).toBe(12);
    expect(res.body.history[0].driver.lastName).toBe('Smith');
    const off = await request(app).get(`${URL}/${car.id}?includeHistory=false`).set(admin);
    expect(off.body.history).toBeUndefined();
  });

  it('GET includeHistory keeps the driver id (and snapshot) when the driver was deleted', async () => {
    const kept = await makeDriver();
    const gone = await makeDriver();
    const entry = (driver) => ({
      driver: driver._id,
      driverSnapshot: { firstName: 'Old', lastName: 'Name', licenseNumber: driver.licenseNumber },
      startedAt: new Date('2026-01-01T10:00:00Z'),
      endedAt: new Date('2026-01-01T11:00:00Z'),
      startMileage: 100,
      endMileage: 112,
      startFuelLevel: 90,
      endFuelLevel: 80,
    });
    const car = await seed({ history: [entry(kept), entry(gone)] });
    await Driver.deleteOne({ _id: gone._id });

    const res = await request(app).get(`${URL}/${car.id}?includeHistory=true`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.history).toHaveLength(2);
    expect(res.body.history[0].driver).toMatchObject({ _id: String(kept._id), firstName: 'John', lastName: 'Smith' });
    expect(res.body.history[1].driver).toBe(String(gone._id));
    expect(res.body.history[1].driverSnapshot).toEqual({
      firstName: 'Old',
      lastName: 'Name',
      licenseNumber: gone.licenseNumber,
    });
    expect(res.body.history[1]._id).toBe(String(car.history[1]._id));
    expect(res.body.id).toBe(car.id);
    expect(res.body.__v).toBeUndefined();
  });

  it('trip hook rejects endedAt before startedAt', async () => {
    const driver = await makeDriver();
    await expect(
      seed({
        history: [
          {
            driver: driver._id,
            startedAt: new Date('2026-01-01T11:00:00Z'),
            endedAt: new Date('2026-01-01T10:00:00Z'),
            startMileage: 1,
            endMileage: 2,
            startFuelLevel: 1,
            endFuelLevel: 1,
          },
        ],
      }),
    ).rejects.toThrow(/endedAt/);
  });

  it('trip hook computes distance on save', async () => {
    const driver = await makeDriver();
    const car = await seed({
      history: [
        {
          driver: driver._id,
          startedAt: new Date('2026-01-01T10:00:00Z'),
          endedAt: new Date('2026-01-01T11:00:00Z'),
          startMileage: 100,
          endMileage: 137,
          startFuelLevel: 90,
          endFuelLevel: 80,
        },
      ],
    });
    expect(car.history[0].distance).toBe(37);
  });

  it('PATCH returns 409 when the car changes between read and write', async () => {
    const car = await seed({ status: 'In Service' });
    const spy = vi
      .spyOn(Car, 'findById')
      .mockImplementationOnce(() => ({ select: async () => ({ status: 'Free', mileage: 0 }) }));
    let res;
    try {
      res = await request(app).patch(`${URL}/${car.id}`).set(admin).send({ status: 'Unavailable' });
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('PATCH partial production keeps other production fields', async () => {
    const car = await seed();
    const res = await request(app).patch(`${URL}/${car.id}`).set(admin).send({ production: { color: 'blue' } });
    expect(res.status).toBe(200);
    expect(res.body.production).toMatchObject({ make: 'Toyota', model: 'Camry', year: 2021, color: 'blue' });
  });

  it('GET includeHistory populates currentRun.driver on a Reserved car', async () => {
    const driver = await makeDriver();
    const car = await seed({ status: 'Reserved', currentRun: { driver: driver._id } });
    const res = await request(app).get(`${URL}/${car.id}?includeHistory=true`).set(admin);
    expect(res.status).toBe(200);
    expect(res.body.currentRun.driver.firstName).toBe('John');
  });

  it('PATCH duplicate vin -> 409 DUPLICATE_KEY', async () => {
    const a = await seed();
    const b = await seed();
    const res = await request(app).patch(`${URL}/${b.id}`).set(admin).send({ vin: a.vin });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_KEY');
  });

  it('save hook rejects Free with currentRun set', async () => {
    const driver = await makeDriver();
    await expect(seed({ status: 'Free', currentRun: { driver: driver._id } })).rejects.toThrow(/currentRun/);
  });

  it('PUT with currentRun or unknown key -> 400', async () => {
    const car = await seed();
    const driver = await makeDriver();
    const withRun = await request(app)
      .put(`${URL}/${car.id}`).set(admin)
      .send(valid({ currentRun: { driver: String(driver._id) } }));
    expect(withRun.status).toBe(400);
    expect(withRun.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(withRun.body.error.details)).toContain('currentRun');
    const unknown = await request(app).put(`${URL}/${car.id}`).set(admin).send(valid({ foo: 1 }));
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(unknown.body.error.details)).toContain('foo');
  });

  it('POST status Reserved / In Use -> 400 VALIDATION_ERROR', async () => {
    for (const status of ['Reserved', 'In Use']) {
      const res = await request(app).post(URL).set(admin).send(valid({ status }));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });
});
