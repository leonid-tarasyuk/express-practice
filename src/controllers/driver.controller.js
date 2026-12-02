import * as service from '../services/driver.service.js';

export async function list(req, res) {
  res.json(await service.listDrivers(req.validated.query));
}

export async function get(req, res) {
  res.json(await service.getDriver(req.validated.params.id));
}

export async function create(req, res) {
  res.status(201).json(await service.createDriver(req.validated.body));
}

export async function update(req, res) {
  res.json(await service.updateDriver(req.validated.params.id, req.validated.body));
}

export async function replace(req, res) {
  res.json(await service.replaceDriver(req.validated.params.id, req.validated.body));
}

export async function remove(req, res) {
  await service.deleteDriver(req.validated.params.id);
  res.status(204).end();
}
