import mongoose from 'mongoose';
import { CAR_STATUSES, CAR_STATUS } from '../domain/carStatus.js';

const { Schema } = mongoose;

const productionSchema = new Schema(
  {
    make: { type: String, required: true, trim: true },
    model: { type: String, required: true, trim: true },
    year: {
      type: Number,
      required: true,
      min: 1990,
      // Evaluated on every validation, not once at module load.
      validate: {
        validator: (v) => v <= new Date().getFullYear() + 1,
        message: 'year must not be after next year',
      },
    },
    color: { type: String, trim: true },
    manufacturedAt: { type: Date },
  },
  { _id: false },
);

const locationSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: {
      type: [Number],
      validate: {
        validator: (v) =>
          Array.isArray(v) &&
          v.length === 2 &&
          v[0] >= -180 &&
          v[0] <= 180 &&
          v[1] >= -90 &&
          v[1] <= 90,
        message: 'coordinates must be [lng (-180..180), lat (-90..90)]',
      },
    },
  },
  { _id: false },
);

const currentRunSchema = new Schema(
  {
    driver: { type: Schema.Types.ObjectId, ref: 'Driver', required: true },
    reservedAt: { type: Date, default: Date.now },
    startedAt: { type: Date },
    startMileage: { type: Number },
    startFuelLevel: { type: Number },
  },
  { _id: false },
);

// Keeps _id: each completed trip is addressable.
const tripSchema = new Schema({
  driver: { type: Schema.Types.ObjectId, ref: 'Driver', required: true },
  driverSnapshot: {
    firstName: String,
    lastName: String,
    licenseNumber: String,
  },
  reservedAt: { type: Date },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, required: true },
  startMileage: { type: Number, required: true },
  endMileage: { type: Number, required: true },
  startFuelLevel: { type: Number, required: true },
  endFuelLevel: { type: Number, required: true },
  distance: { type: Number },
});

// Does not run for $push via findOneAndUpdate: services must compute distance themselves.
tripSchema.pre('validate', function tripValidate() {
  if (this.startedAt && this.endedAt && this.endedAt < this.startedAt) {
    this.invalidate('endedAt', 'endedAt must not be before startedAt');
  }
  if (typeof this.startMileage === 'number' && typeof this.endMileage === 'number') {
    this.distance = this.endMileage - this.startMileage;
  }
});

const carSchema = new Schema(
  {
    vin: {
      type: String,
      required: true,
      uppercase: true,
      unique: true,
      match: [/^[A-HJ-NPR-Z0-9]{17}$/, 'Invalid VIN'],
    },
    registrationNumber: { type: String, required: true, uppercase: true, trim: true, unique: true },
    production: { type: productionSchema, required: true },
    status: { type: String, enum: CAR_STATUSES, default: CAR_STATUS.FREE },
    fuelLevel: { type: Number, min: 0, max: 100, default: 100 },
    mileage: { type: Number, min: 0, default: 0 },
    location: { type: locationSchema, required: true },
    currentRun: { type: currentRunSchema, default: null },
    history: { type: [tripSchema], default: [] },
  },
  { timestamps: true },
);

carSchema.index({ location: '2dsphere' });
carSchema.index({ status: 1, fuelLevel: -1 });
carSchema.index({ 'production.make': 1, 'production.model': 1 });
carSchema.index({ 'currentRun.driver': 1 }, { sparse: true });
carSchema.index({ 'history.driver': 1 });

// Runs on save()/create() only. It does NOT run for findOneAndUpdate/updateOne,
// so atomic updates must keep status and currentRun consistent themselves.
carSchema.pre('save', function consistency() {
  const busy = [CAR_STATUS.RESERVED, CAR_STATUS.IN_USE].includes(this.status);
  const hasRun = this.currentRun != null;
  if (busy !== hasRun) {
    const err = new mongoose.Error.ValidationError(this);
    err.addError(
      'currentRun',
      new mongoose.Error.ValidatorError({
        path: 'currentRun',
        message: busy
          ? `currentRun is required when status is "${this.status}"`
          : `currentRun must be empty when status is "${this.status}"`,
      }),
    );
    throw err;
  }
});

const transform = (doc, ret) => {
  delete ret.__v;
  return ret;
};
carSchema.set('toJSON', { virtuals: true, transform });
carSchema.set('toObject', { virtuals: true, transform });

export const Car = mongoose.models.Car ?? mongoose.model('Car', carSchema, 'cars');
export default Car;
