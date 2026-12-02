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
