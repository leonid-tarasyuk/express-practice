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

export async function removeHistory(req, res) {
  await service.deleteHistoryEntry(req.validated.params);
  res.status(204).end();
}
