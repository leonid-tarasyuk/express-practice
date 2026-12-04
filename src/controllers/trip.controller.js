import * as service from '../services/trip.service.js';

export async function reserve(req, res) {
  res.status(201).json(await service.reserveCar(req.validated.body));
}

export async function cancel(req, res) {
  res.json(await service.cancelReservation({ carId: req.validated.params.carId }));
}

export async function start(req, res) {
  res.json(await service.startTrip({ carId: req.validated.params.carId }));
}

export async function complete(req, res) {
  res.json(await service.completeTrip({ carId: req.validated.params.carId, ...req.validated.body }));
}

export async function list(req, res) {
  res.json(await service.listTrips(req.validated.query));
}

export async function get(req, res) {
  res.json(await service.getTrip(req.validated.params.tripId));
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
