import * as service from '../services/trip.service.js';
import { tripActor } from '../middleware/auth.js';
import { ForbiddenError } from '../utils/errors.js';

export async function reserve(req, res) {
  const actor = tripActor(req.user);
  if (actor && actor.driverId !== req.validated.body.driverId.toLowerCase()) {
    throw new ForbiddenError('Drivers may only reserve for themselves');
  }
  res.status(201).json(await service.reserveCar(req.validated.body));
}

export async function cancel(req, res) {
  res.json(await service.cancelReservation({ carId: req.validated.params.carId, actor: tripActor(req.user) }));
}

export async function start(req, res) {
  res.json(await service.startTrip({ carId: req.validated.params.carId, actor: tripActor(req.user) }));
}

export async function complete(req, res) {
  const { carId } = req.validated.params;
  res.json(await service.completeTrip({ carId, ...req.validated.body, actor: tripActor(req.user) }));
}

export async function list(req, res) {
  res.json(await service.listTrips(req.validated.query));
}

export async function removeHistory(req, res) {
  await service.deleteHistoryEntry(req.validated.params);
  res.status(204).end();
}
