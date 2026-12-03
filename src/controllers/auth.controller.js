import * as service from '../services/auth.service.js';

export async function register(req, res) {
  res.status(201).json(await service.register(req.validated.body));
}

export async function login(req, res) {
  res.json(await service.login(req.validated.body));
}

export async function me(req, res) {
  res.json(await service.getUser(req.user.id));
}

export async function updateUser(req, res) {
  res.json(await service.updateUser(req.validated.params.id, req.validated.body));
}
