import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createApp } from '../../src/app.js';
import { Car } from '../../src/models/car.model.js';
import { Driver } from '../../src/models/driver.model.js';
import { User } from '../../src/models/user.model.js';
import { ensureAdmin } from '../../src/services/auth.service.js';
import { startDb, stopDb, clearDb } from '../setup/db.js';
import { authHeader } from '../helpers/auth.js';

const app = createApp();
const AUTH = '/api/v1/auth';

let seq = 0;

const creds = (over = {}) => ({ email: `User${seq++}@Example.com`, password: 'secret123', ...over });

const register = (body) => request(app).post(`${AUTH}/register`).send(body);
const login = (body) => request(app).post(`${AUTH}/login`).send(body);

const carBody = () => ({
  vin: `3HGCM82633A${String(100000 + seq++)}`,
  registrationNumber: `AU-${1000 + seq++}`,
  production: { make: 'Kia', model: 'Rio', year: 2020 },
  location: { coordinates: [27.5615, 53.9006] },
});

const makeCar = (over = {}) => Car.create({ ...carBody(), mileage: 100, fuelLevel: 50, ...over });

const makeDriver = () =>
  Driver.create({
    licenseNumber: `AUT-${1000 + seq++}`,
    firstName: 'Kate',
    lastName: 'Moss',
    email: `d${seq++}@example.com`,
    dateOfBirth: new Date('1990-01-01'),
    licenseExpiresAt: new Date('2099-01-01'),
  });

beforeAll(async () => {
  await startDb();
  await Promise.all([Car.init(), Driver.init(), User.init()]);
});
afterEach(clearDb);
afterAll(stopDb);

describe('POST /auth/register', () => {
  it('-> 201 driver user, no password in the response, DB stores a bcrypt hash', async () => {
    const body = creds();
    const res = await register(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: body.email.toLowerCase(), role: 'driver', driver: null });
    expect(res.body._id).toBeTruthy();
    expect(res.body.password).toBeUndefined();
    expect(res.body.passwordHash).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain(body.password);

    const stored = await User.findById(res.body._id).select('+passwordHash');
    expect(stored.passwordHash).not.toBe(body.password);
    expect(stored.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });

  it('duplicate email (any case) -> 409', async () => {
    const body = creds();
    expect((await register(body)).status).toBe(201);
    const res = await register({ ...body, email: body.email.toUpperCase() });
    expect(res.status).toBe(409);
  });

  it.each([
    ['too short', 'abc123'],
    ['no digit', 'abcdefgh'],
    ['no letter', '12345678'],
  ])('weak password (%s) -> 400', async (_, password) => {
    const res = await register(creds({ password }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('invalid email -> 400', async () => {
    expect((await register(creds({ email: 'nope' }))).status).toBe(400);
  });

  it('a role field is rejected -> 400 (self-registration is always driver)', async () => {
    const res = await register(creds({ role: 'admin' }));
    expect(res.status).toBe(400);
    expect(await User.countDocuments()).toBe(0);
  });
});

describe('POST /auth/login and GET /auth/me', () => {
  it('login ok -> 200 { token }; /me returns the user', async () => {
    const body = creds();
    await register(body);
    const res = await login({ email: body.email.toLowerCase(), password: body.password });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');

    const me = await request(app).get(`${AUTH}/me`).set('Authorization', `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email: body.email.toLowerCase(), role: 'driver' });
    expect(me.body.passwordHash).toBeUndefined();
  });

  it('wrong password and unknown email -> 401 INVALID_CREDENTIALS with the same message', async () => {
    const body = creds();
    await register(body);
    const wrong = await login({ email: body.email, password: 'wrong1234' });
    const unknown = await login({ email: 'ghost@example.com', password: body.password });
    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(res.body.token).toBeUndefined();
    }
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('the Bearer scheme is case-insensitive', async () => {
    const body = creds();
    await register(body);
    const { token } = (await login(body)).body;
    for (const scheme of ['bearer', 'BEARER', 'Bearer']) {
      const res = await request(app).get(`${AUTH}/me`).set('Authorization', `${scheme} ${token}`);
      expect(res.status, scheme).toBe(200);
    }
  });

  it('/me without a token -> 401 UNAUTHORIZED', async () => {
    const res = await request(app).get(`${AUTH}/me`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it.each([
    ['garbage', () => 'Bearer not.a.jwt'],
    ['wrong scheme', () => `Basic ${jwt.sign({ role: 'admin' }, process.env.JWT_SECRET, { subject: 'x' })}`],
    ['wrong secret', () => `Bearer ${jwt.sign({ role: 'admin' }, 'x'.repeat(40), { subject: 'x' })}`],
    [
      'expired',
      () => `Bearer ${jwt.sign({ role: 'admin' }, process.env.JWT_SECRET, { subject: 'x', expiresIn: -10 })}`,
    ],
    ['alg none', () => `Bearer ${jwt.sign({ role: 'admin' }, null, { subject: 'x', algorithm: 'none' })}`],
  ])('%s token -> 401 UNAUTHORIZED', async (_, header) => {
    const res = await request(app).get('/api/v1/cars').set('Authorization', header());
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('a deleted user -> 401 on every protected route, not just /me', async () => {
    const header = await authHeader('admin');
    await User.deleteMany({});
    expect((await request(app).get(`${AUTH}/me`).set(header)).status).toBe(401);
    const res = await request(app).get('/api/v1/cars').set(header);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('User no longer exists');
  });

  it('a token whose subject is not an ObjectId -> 401', async () => {
    const token = jwt.sign({ role: 'admin' }, process.env.JWT_SECRET, { subject: 'x', algorithm: 'HS256' });
    expect((await request(app).get('/api/v1/cars').set('Authorization', `Bearer ${token}`)).status).toBe(401);
  });
});

describe('role and driver changes apply at once (token claims are not trusted)', () => {
  it('a demoted admin loses admin rights with the same token', async () => {
    const header = await authHeader('admin');
    const id = jwt.decode(header.Authorization.split(' ')[1]).sub;
    expect((await request(app).get('/api/v1/drivers').set(header)).status).toBe(200);
    await User.updateOne({ _id: id }, { $set: { role: 'driver' } });
    expect((await request(app).get('/api/v1/drivers').set(header)).status).toBe(403);
  });

  it('an unlinked driver user can no longer act as that driver with the same token', async () => {
    const driver = await makeDriver();
    const header = await authHeader('driver', { driverId: driver._id });
    const id = jwt.decode(header.Authorization.split(' ')[1]).sub;
    expect((await request(app).get(`/api/v1/drivers/${driver._id}`).set(header)).status).toBe(200);
    await User.updateOne({ _id: id }, { $set: { driver: null } });
    expect((await request(app).get(`/api/v1/drivers/${driver._id}`).set(header)).status).toBe(403);
  });
});

describe('public routes', () => {
  it('/health and /api-docs need no token', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).get('/api-docs.json')).status).toBe(200);
  });

  it('unknown routes stay 404 without a token', async () => {
    expect((await request(app).get('/api/v1/nope')).status).toBe(404);
  });
});

describe('role-based access', () => {
  it('POST /cars: no token -> 401, driver -> 403 FORBIDDEN, admin -> 201', async () => {
    const body = carBody();
    expect((await request(app).post('/api/v1/cars').send(body)).status).toBe(401);

    const asDriver = await request(app).post('/api/v1/cars').set(await authHeader('driver')).send(body);
    expect(asDriver.status).toBe(403);
    expect(asDriver.body.error.code).toBe('FORBIDDEN');

    const asAdmin = await request(app).post('/api/v1/cars').set(await authHeader('admin')).send(body);
    expect(asAdmin.status).toBe(201);
  });

  it('car reads are open to any authenticated user (driver data rules: access.test.js)', async () => {
    const header = await authHeader('driver');
    expect((await request(app).get('/api/v1/cars').set(header)).status).toBe(200);
  });

  it('driver writes and car deletes are admin-only', async () => {
    const header = await authHeader('driver');
    const driver = await makeDriver();
    const car = await makeCar();
    expect((await request(app).patch(`/api/v1/drivers/${driver._id}`).set(header).send({ firstName: 'Zed' })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/drivers/${driver._id}`).set(header)).status).toBe(403);
    expect((await request(app).delete(`/api/v1/cars/${car._id}`).set(header)).status).toBe(403);
  });

  it('driver token on POST/PUT/PATCH cars and drivers -> 403 FORBIDDEN, nothing changes', async () => {
    const header = await authHeader('driver');
    const driver = await makeDriver();
    const car = await makeCar();
    const driverBody = {
      licenseNumber: 'NEW-12345',
      firstName: 'New',
      lastName: 'Person',
      email: 'new.person@example.com',
      dateOfBirth: '1990-01-01',
      licenseExpiresAt: '2099-01-01',
    };
    const carsBefore = await Car.find().lean();
    const driversBefore = await Driver.find().lean();

    const attempts = [
      request(app).post('/api/v1/cars').send(carBody()),
      request(app).put(`/api/v1/cars/${car._id}`).send(carBody()),
      request(app).patch(`/api/v1/cars/${car._id}`).send({ mileage: 999 }),
      request(app).post('/api/v1/drivers').send(driverBody),
      request(app).put(`/api/v1/drivers/${driver._id}`).send(driverBody),
      request(app).patch(`/api/v1/drivers/${driver._id}`).send({ firstName: 'Zed' }),
    ];
    for (const attempt of attempts) {
      const res = await attempt.set(header);
      expect(res.status, `${res.req.method} ${res.req.path}`).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    }

    expect(await Car.find().lean()).toEqual(carsBefore);
    expect(await Driver.find().lean()).toEqual(driversBefore);
  });
});

describe('driver-scoped trip actions', () => {
  let own;
  let other;
  let car;
  let asOwn;

  beforeEach(async () => {
    [own, other, car] = await Promise.all([makeDriver(), makeDriver(), makeCar()]);
    asOwn = await authHeader('driver', { driverId: own._id });
  });

  const reserve = (header, driverId) =>
    request(app).post('/api/v1/trips/reservations').set(header).send({ carId: String(car._id), driverId: String(driverId) });

  it('driver reserving for another driverId -> 403, car untouched', async () => {
    const res = await reserve(asOwn, other._id);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect((await Car.findById(car._id)).status).toBe('Free');
  });

  it('driver reserves, starts and completes their own trip', async () => {
    expect((await reserve(asOwn, own._id)).status).toBe(201);
    expect((await request(app).post(`/api/v1/trips/${car._id}/start`).set(asOwn)).status).toBe(200);
    const done = await request(app)
      .post(`/api/v1/trips/${car._id}/complete`)
      .set(asOwn)
      .send({ mileage: 150, fuelLevel: 40 });
    expect(done.status).toBe(200);
  });

  it('driver can cancel their own reservation', async () => {
    await reserve(asOwn, own._id);
    expect((await request(app).delete(`/api/v1/trips/reservations/${car._id}`).set(asOwn)).status).toBe(200);
  });

  it("cancel/start/complete on another driver's run -> 403, state unchanged", async () => {
    const asOther = await authHeader('driver', { driverId: other._id });
    await reserve(asOwn, own._id);

    expect((await request(app).delete(`/api/v1/trips/reservations/${car._id}`).set(asOther)).status).toBe(403);
    expect((await request(app).post(`/api/v1/trips/${car._id}/start`).set(asOther)).status).toBe(403);
    expect((await Car.findById(car._id)).status).toBe('Reserved');

    await request(app).post(`/api/v1/trips/${car._id}/start`).set(asOwn);
    const res = await request(app)
      .post(`/api/v1/trips/${car._id}/complete`)
      .set(asOther)
      .send({ mileage: 150, fuelLevel: 40 });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect((await Car.findById(car._id)).status).toBe('In Use');
  });

  it('admin may act on any driver run', async () => {
    const admin = await authHeader('admin');
    await reserve(asOwn, own._id);
    expect((await request(app).post(`/api/v1/trips/${car._id}/start`).set(admin)).status).toBe(200);
  });

  it('driver user without a linked driver -> 403 for every trip write', async () => {
    const unlinked = await authHeader('driver');
    expect((await reserve(unlinked, own._id)).status).toBe(403);
    await reserve(asOwn, own._id);
    expect((await request(app).delete(`/api/v1/trips/reservations/${car._id}`).set(unlinked)).status).toBe(403);
    expect((await request(app).post(`/api/v1/trips/${car._id}/start`).set(unlinked)).status).toBe(403);
    expect(
      (await request(app).post(`/api/v1/trips/${car._id}/complete`).set(unlinked).send({ mileage: 150, fuelLevel: 40 }))
        .status,
    ).toBe(403);
  });

  it('history delete is admin-only', async () => {
    const tripId = new mongoose.Types.ObjectId();
    const res = await request(app).delete(`/api/v1/trips/${car._id}/history/${tripId}`).set(asOwn);
    expect(res.status).toBe(403);
  });
});

describe('PATCH /auth/users/:id (admin)', () => {
  let user;
  let driver;
  let admin;

  beforeEach(async () => {
    const res = await register(creds());
    user = res.body;
    driver = await makeDriver();
    admin = await authHeader('admin');
  });

  const patch = (id, body, header = admin) => request(app).patch(`${AUTH}/users/${id}`).set(header).send(body);

  it('non-admin -> 403', async () => {
    const res = await patch(user._id, { driverId: String(driver._id) }, await authHeader('driver'));
    expect(res.status).toBe(403);
  });

  it('links a driver; the next login token carries driverId and allows own reservations', async () => {
    const res = await patch(user._id, { driverId: String(driver._id) });
    expect(res.status).toBe(200);
    expect(res.body.driver).toBe(String(driver._id));

    const { body } = await login({ email: user.email, password: 'secret123' });
    const payload = jwt.decode(body.token);
    expect(payload).toMatchObject({ sub: user._id, role: 'driver', driverId: String(driver._id) });

    const car = await makeCar();
    const reserved = await request(app)
      .post('/api/v1/trips/reservations')
      .set('Authorization', `Bearer ${body.token}`)
      .send({ carId: String(car._id), driverId: String(driver._id) });
    expect(reserved.status).toBe(201);
  });

  it('changes the role', async () => {
    const res = await patch(user._id, { role: 'admin' });
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('admin');
  });

  it('driverId null unlinks', async () => {
    await patch(user._id, { driverId: String(driver._id) });
    const res = await patch(user._id, { driverId: null });
    expect(res.status).toBe(200);
    expect(res.body.driver).toBeNull();
  });

  it('unknown driver -> 404, unknown user -> 404', async () => {
    expect((await patch(user._id, { driverId: String(new mongoose.Types.ObjectId()) })).status).toBe(404);
    expect((await patch(new mongoose.Types.ObjectId(), { role: 'admin' })).status).toBe(404);
  });

  it('driver already linked to another user -> 409', async () => {
    const second = (await register(creds())).body;
    expect((await patch(user._id, { driverId: String(driver._id) })).status).toBe(200);
    const res = await patch(second._id, { driverId: String(driver._id) });
    expect(res.status).toBe(409);
    // Re-linking the same user is not a conflict.
    expect((await patch(user._id, { driverId: String(driver._id) })).status).toBe(200);
  });

  it('deleting a linked driver unlinks the user', async () => {
    await patch(user._id, { driverId: String(driver._id) });
    expect((await request(app).delete(`/api/v1/drivers/${driver._id}`).set(admin)).status).toBe(204);
    expect((await User.findById(user._id)).driver).toBeNull();
  });

  it('demoting the only admin (itself) -> 409, role unchanged', async () => {
    const adminId = jwt.decode(admin.Authorization.split(' ')[1]).sub;
    const res = await patch(adminId, { role: 'driver' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect((await User.findById(adminId)).role).toBe('admin');
    // Other changes to the last admin are fine.
    expect((await patch(adminId, { role: 'admin' })).status).toBe(200);
  });

  it('with two admins, demoting one -> 200', async () => {
    await patch(user._id, { role: 'admin' });
    const res = await patch(user._id, { role: 'driver' });
    expect(res.status).toBe(200);
    expect(res.body.role).toBe('driver');
  });

  it('two admins demoting each other in parallel -> exactly one succeeds, one admin remains', async () => {
    const adminId = jwt.decode(admin.Authorization.split(' ')[1]).sub;
    await patch(user._id, { role: 'admin' });
    const results = await Promise.all([
      patch(adminId, { role: 'driver' }),
      patch(user._id, { role: 'driver' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
  });

  it('strict body: unknown fields, bad role, empty body -> 400', async () => {
    expect((await patch(user._id, { email: 'x@example.com' })).status).toBe(400);
    expect((await patch(user._id, { role: 'root' })).status).toBe(400);
    expect((await patch(user._id, {})).status).toBe(400);
  });
});

describe('ensureAdmin (startup bootstrap)', () => {
  it('creates the admin once and is idempotent', async () => {
    await ensureAdmin({ email: 'Boss@Example.com', password: 'admin1234' });
    await ensureAdmin({ email: 'boss@example.com', password: 'admin1234' });
    const users = await User.find({ email: 'boss@example.com' });
    expect(users).toHaveLength(1);
    expect(users[0].role).toBe('admin');

    const res = await login({ email: 'boss@example.com', password: 'admin1234' });
    expect(res.status).toBe(200);
    expect(jwt.decode(res.body.token).role).toBe('admin');
  });

  it('retries a duplicate-key race at most once, then rethrows', async () => {
    const dup = Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    const findOne = vi.spyOn(User, 'findOne').mockResolvedValue(null);
    const create = vi.spyOn(User, 'create').mockRejectedValue(dup);
    try {
      await expect(ensureAdmin({ email: 'race@example.com', password: 'admin1234' })).rejects.toBe(dup);
      expect(create).toHaveBeenCalledTimes(2);
    } finally {
      findOne.mockRestore();
      create.mockRestore();
    }
  });

  it('an existing admin keeps its password', async () => {
    await ensureAdmin({ email: 'boss@example.com', password: 'admin1234' });
    await ensureAdmin({ email: 'boss@example.com', password: 'changed1234' });
    expect((await login({ email: 'boss@example.com', password: 'admin1234' })).status).toBe(200);
  });

  it('a self-registered user with that email is promoted and its password reset to ADMIN_PASSWORD', async () => {
    // Otherwise whoever registered the admin email first would get admin rights with their own password.
    const body = creds();
    await register(body);
    await ensureAdmin({ email: body.email, password: 'other1234' });
    const user = await User.findOne({ email: body.email.toLowerCase() });
    expect(user.role).toBe('admin');
    expect((await login(body)).status).toBe(401);
    expect((await login({ email: body.email, password: 'other1234' })).status).toBe(200);
  });
});
