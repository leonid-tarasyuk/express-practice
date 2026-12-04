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
  const query = { ...req.validated.query };
  const actor = tripActor(req.user);
  if (actor) {
    // A driver user sees only their own trips.
    if (query.driverId && query.driverId.toLowerCase() !== actor.driverId) {
      throw new ForbiddenError('You may only list your own trips');
    }
    query.driverId = actor.driverId;
  }
  res.json(await service.listTrips(query));
}

export async function get(req, res) {
  res.json(await service.getTrip(req.validated.params.tripId, { actor: tripActor(req.user) }));
}

export async function remove(req, res) {
  await service.deleteTrip({ tripId: req.validated.params.tripId });
  res.status(204).end();
}

// Deprecated route: the trip is addressed through its car.
export async function removeHistory(req, res) {
  res.set('Deprecation', 'true');
  res.set('Link', `</api/v1/trips/${req.validated.params.tripId}>; rel="successor-version"`);
  await service.deleteTrip(req.validated.params);
  res.status(204).end();
}
