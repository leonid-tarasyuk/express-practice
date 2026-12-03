import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../../src/app.js';
import { Driver } from '../../src/models/driver.model.js';
import { startDb, stopDb, clearDb } from '../setup/db.js';
import { authHeader } from '../helpers/auth.js';

const app = createApp();

const valid = (over = {}) => ({
  licenseNumber: 'ab-12345',
  firstName: 'John',
  lastName: 'Smith',
  email: 'John@Example.com',
  phone: '+12025550123',
  dateOfBirth: '1990-05-01',
  licenseExpiresAt: '2099-01-01',
  ...over,
});

beforeAll(async () => {
  await startDb();
  await Driver.init();
});
// Every request runs as an admin (the auth rules themselves are tested in auth.test.js).
let admin;
beforeEach(async () => {
  admin = await authHeader('admin');
});
afterEach(clearDb);
afterAll(stopDb);

describe('drivers API', () => {
  it('POST creates driver', async () => {
    const res = await request(app).post('/api/v1/drivers').set(admin).send(valid());
    expect(res.status).toBe(201);
    expect(res.body.licenseNumber).toBe('AB-12345');
    expect(res.body.email).toBe('john@example.com');
    expect(res.body.isBlocked).toBe(false);
    expect(res.body.activeCar).toBeNull();
    expect(res.body.fullName).toBe('John Smith');
    expect(res.body.__v).toBeUndefined();
  });

  it('POST missing lastName -> 400', async () => {
    const { lastName, ...body } = valid();
    const res = await request(app).post('/api/v1/drivers').set(admin).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(res.body.error.details)).toContain('lastName');
  });

  it('POST under-18 -> 400', async () => {
    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 17);
    const res = await request(app).post('/api/v1/drivers').set(admin).send(valid({ dateOfBirth: dob.toISOString() }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([
      { path: 'dateOfBirth', message: 'Driver must be at least 18 years old' },
    ]);
  });

  it('POST duplicate licenseNumber -> 409', async () => {
    await request(app).post('/api/v1/drivers').set(admin).send(valid());
    const res = await request(app).post('/api/v1/drivers').set(admin).send(valid({ email: 'other@example.com' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_KEY');
    expect(res.body.error.message).toBe('Duplicate value for licenseNumber');
  });

  it('POST duplicate email (case-insensitive) -> 409 DUPLICATE_KEY', async () => {
    expect((await request(app).post('/api/v1/drivers').set(admin).send(valid())).status).toBe(201);
    const res = await request(app)
      .post('/api/v1/drivers').set(admin)
      .send(valid({ licenseNumber: 'ZZ-99999', email: 'JOHN@example.com' }));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_KEY');
    expect(res.body.error.message).toBe('Duplicate value for email');
  });

  it.each([
    ['activeCar', new mongoose.Types.ObjectId().toString()],
    ['tripsCount', 3],
  ])('POST with system-managed %s -> 400 naming the key', async (key, value) => {
    const res = await request(app)
      .post('/api/v1/drivers').set(admin)
      .send(valid({ [key]: value }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toHaveLength(1);
    expect(res.body.error.details[0].path).toBe('body');
    expect(res.body.error.details[0].message).toContain(key);
  });

  it('PATCH with tripsCount -> 400', async () => {
    const d = await Driver.create(valid());
    const res = await request(app).patch(`/api/v1/drivers/${d.id}`).set(admin).send({ tripsCount: 10 });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].message).toContain('tripsCount');
    expect((await Driver.findById(d.id)).tripsCount).toBe(0);
  });

  it('PATCH / PUT / DELETE unknown id -> 404 NOT_FOUND', async () => {
    const id = new mongoose.Types.ObjectId();
    const patch = await request(app).patch(`/api/v1/drivers/${id}`).set(admin).send({ firstName: 'Jack' });
    const put = await request(app).put(`/api/v1/drivers/${id}`).set(admin).send(valid());
    const del = await request(app).delete(`/api/v1/drivers/${id}`).set(admin);
    for (const res of [patch, put, del]) {
      expect(res.status).toBe(404);
      expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', message: `Driver with id ${id} not found` });
    }
  });

  it('GET list search returns matches with total', async () => {
    await request(app).post('/api/v1/drivers').set(admin).send(valid());
    await request(app)
      .post('/api/v1/drivers').set(admin)
      .send(valid({ licenseNumber: 'ZZ-99999', lastName: 'Jones', email: 'j@example.com' }));
    const res = await request(app).get('/api/v1/drivers?search=smi').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].lastName).toBe('Smith');
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(20);
  });

  it('GET list treats search as literal text', async () => {
    await request(app).post('/api/v1/drivers').set(admin).send(valid());
    const res = await request(app).get('/api/v1/drivers?search=.*').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
  });

  it('GET list filters by hasActiveTrip', async () => {
    await Driver.create({ ...valid(), activeCar: new mongoose.Types.ObjectId() });
    await Driver.create(valid({ licenseNumber: 'ZZ-99999', email: 'j@example.com' }));
    const a = await request(app).get('/api/v1/drivers?hasActiveTrip=true').set(admin);
    const b = await request(app).get('/api/v1/drivers?hasActiveTrip=false').set(admin);
    expect(a.body.total).toBe(1);
    expect(b.body.total).toBe(1);
  });

  it('GET /:id malformed -> 400, unknown -> 404', async () => {
    const bad = await request(app).get('/api/v1/drivers/abc').set(admin);
    expect(bad.status).toBe(400);
    const unknown = await request(app).get(`/api/v1/drivers/${new mongoose.Types.ObjectId()}`).set(admin);
    expect(unknown.status).toBe(404);
  });

  it('PATCH updates phone', async () => {
    const { body } = await request(app).post('/api/v1/drivers').set(admin).send(valid());
    const res = await request(app).patch(`/api/v1/drivers/${body.id}`).set(admin).send({ phone: '+380501234567' });
    expect(res.status).toBe(200);
    expect(res.body.phone).toBe('+380501234567');
  });

  it('PATCH invalid email -> 400', async () => {
    const { body } = await request(app).post('/api/v1/drivers').set(admin).send(valid());
    const res = await request(app).patch(`/api/v1/drivers/${body.id}`).set(admin).send({ email: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.path)).toEqual(['body.email']);
  });

  it('PATCH under-18 dateOfBirth -> 400', async () => {
    const { body } = await request(app).post('/api/v1/drivers').set(admin).send(valid());
    const dob = new Date();
    dob.setFullYear(dob.getFullYear() - 10);
    const res = await request(app).patch(`/api/v1/drivers/${body.id}`).set(admin).send({ dateOfBirth: dob.toISOString() });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.path)).toEqual(['dateOfBirth']);
  });

  it('PUT replaces, clears phone, keeps system fields', async () => {
    const car = new mongoose.Types.ObjectId();
    const d = await Driver.create({ ...valid(), activeCar: car, tripsCount: 5 });
    const { phone, ...body } = valid({ firstName: 'Jack' });
    const res = await request(app).put(`/api/v1/drivers/${d.id}`).set(admin).send(body);
    expect(res.status).toBe(200);
    expect(res.body.firstName).toBe('Jack');
    expect(res.body.phone).toBeUndefined();
    expect(res.body.tripsCount).toBe(5);
    expect(res.body.activeCar).toBe(car.toString());
  });

  it('PUT with missing required field -> 400', async () => {
    const d = await Driver.create(valid());
    const { lastName, ...body } = valid();
    const res = await request(app).put(`/api/v1/drivers/${d.id}`).set(admin).send(body);
    expect(res.status).toBe(400);
  });

  it('DELETE -> 204 then GET -> 404', async () => {
    const { body } = await request(app).post('/api/v1/drivers').set(admin).send(valid());
    const del = await request(app).delete(`/api/v1/drivers/${body.id}`).set(admin);
    expect(del.status).toBe(204);
    const get = await request(app).get(`/api/v1/drivers/${body.id}`).set(admin);
    expect(get.status).toBe(404);
  });

  it('DELETE that loses a race to another delete -> 404, not 409', async () => {
    const d = await Driver.create(valid());
    // Simulate the driver being deleted between the service's read and its conditional delete.
    const real = Driver.deleteOne.bind(Driver);
    const spy = vi.spyOn(Driver, 'deleteOne').mockImplementationOnce(async (filter) => {
      await real({ _id: d._id });
      return real(filter);
    });
    try {
      const res = await request(app).delete(`/api/v1/drivers/${d.id}`).set(admin);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    } finally {
      spy.mockRestore();
    }
  });

  it('DELETE driver with activeCar -> 409', async () => {
    const d = await Driver.create({ ...valid(), activeCar: new mongoose.Types.ObjectId() });
    const res = await request(app).delete(`/api/v1/drivers/${d.id}`).set(admin);
    expect(res.status).toBe(409);
  });
});

describe('Driver.canBook', () => {
  const mk = (over) => new Driver({ ...valid(), ...over });
  it('ok for a free valid driver', () => expect(mk({}).canBook()).toEqual({ ok: true }));
  it('rejects blocked', () => expect(mk({ isBlocked: true }).canBook().ok).toBe(false));
  it('rejects expired license', () => expect(mk({ licenseExpiresAt: '2000-01-01' }).canBook().ok).toBe(false));
  it('rejects driver with activeCar', () =>
    expect(mk({ activeCar: new mongoose.Types.ObjectId() }).canBook().ok).toBe(false));
  it('canDrive ignores activeCar but checks blocked and license', () => {
    expect(mk({ activeCar: new mongoose.Types.ObjectId() }).canDrive()).toEqual({ ok: true });
    expect(mk({ isBlocked: true }).canDrive()).toEqual({ ok: false, reason: 'Driver is blocked' });
    expect(mk({ licenseExpiresAt: '2000-01-01' }).canDrive()).toEqual({ ok: false, reason: 'Driver license has expired' });
  });
});
