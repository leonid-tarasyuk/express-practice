import * as service from '../services/car.service.js';
import { ROLE } from '../domain/roles.js';
import { tripActor } from '../middleware/auth.js';
import { ForbiddenError } from '../utils/errors.js';

export async function list(req, res) {
  res.json(await service.listCars(req.validated.query, { viewer: tripActor(req.user) }));
}

export async function get(req, res) {
  const { includeHistory, historyLimit } = req.validated.query;
  // The history holds driver names and license numbers: admin only.
  if (includeHistory && req.user.role !== ROLE.ADMIN) {
    throw new ForbiddenError('Only admins may include the trip history');
  }
  res.json(
    await service.getCar(req.validated.params.id, { includeHistory, historyLimit, viewer: tripActor(req.user) }),
  );
}

export async function create(req, res) {
  res.status(201).json(await service.createCar(req.validated.body));
}

export async function update(req, res) {
  res.json(await service.updateCar(req.validated.params.id, req.validated.body));
}

export async function replace(req, res) {
  res.json(await service.replaceCar(req.validated.params.id, req.validated.body));
}

export async function remove(req, res) {
  await service.deleteCar(req.validated.params.id);
  res.status(204).end();
}
