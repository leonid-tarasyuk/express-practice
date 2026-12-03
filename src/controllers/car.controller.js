import * as service from '../services/car.service.js';
import { ROLE } from '../domain/roles.js';
import { ForbiddenError } from '../utils/errors.js';

export async function list(req, res) {
  res.json(await service.listCars(req.validated.query));
}

export async function get(req, res) {
  const { includeHistory } = req.validated.query;
  // The history holds driver snapshots (names, license numbers): admin only.
  if (includeHistory && req.user.role !== ROLE.ADMIN) {
    throw new ForbiddenError('Only admins may include the trip history');
  }
  res.json(await service.getCar(req.validated.params.id, { includeHistory }));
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
