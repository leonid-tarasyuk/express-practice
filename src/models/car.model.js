import mongoose from 'mongoose';
import { CAR_STATUSES, CAR_STATUS } from '../domain/carStatus.js';

const { Schema } = mongoose;

// Case-insensitive comparison for make/model filters; queries must pass the same collation
// to use the index below.
export const CASE_INSENSITIVE = Object.freeze({ locale: 'en', strength: 2 });

// Letters, digits, spaces and hyphens, 2-15 characters, starting and ending with a letter or digit
// (checked after upper-casing and trimming).
export const REGISTRATION_NUMBER = /^[A-Z0-9][A-Z0-9 -]{0,13}[A-Z0-9]$/;
export const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;

const productionSchema = new Schema(
  {
    make: { type: String, required: true, trim: true, maxlength: 50 },
    model: { type: String, required: true, trim: true, maxlength: 50 },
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
    color: { type: String, trim: true, maxlength: 30 },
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

// The reservation or trip in progress. Completed trips live in the trips collection (Trip model).
const currentTripSchema = new Schema(
  {
    driver: { type: Schema.Types.ObjectId, ref: 'Driver', required: true },
    reservedAt: { type: Date, default: Date.now },
    startedAt: { type: Date },
    startMileage: { type: Number },
    startFuelLevel: { type: Number },
  },
  { _id: false },
);

const carSchema = new Schema(
  {
    vin: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      unique: true,
      match: [VIN, 'Invalid VIN'],
    },
    registrationNumber: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      unique: true,
      match: [REGISTRATION_NUMBER, 'Invalid registration number'],
    },
    production: { type: productionSchema, required: true },
    status: { type: String, enum: CAR_STATUSES, default: CAR_STATUS.FREE },
    fuelLevel: { type: Number, min: 0, max: 100, default: 100 },
    mileage: { type: Number, min: 0, default: 0 },
    location: { type: locationSchema, required: true },
    currentTrip: { type: currentTripSchema, default: null },
  },
  { timestamps: true },
);

carSchema.index({ location: '2dsphere' });
carSchema.index({ status: 1, fuelLevel: -1 });
carSchema.index(
  { 'production.make': 1, 'production.model': 1 },
  { name: 'make_model_ci', collation: CASE_INSENSITIVE },
);
carSchema.index({ 'currentTrip.driver': 1 }, { sparse: true });
// Default list order.
carSchema.index({ createdAt: -1, _id: 1 });

// Runs on save()/create() only. It does NOT run for findOneAndUpdate/updateOne,
// so atomic updates must keep status and currentTrip consistent themselves.
carSchema.pre('save', function consistency() {
  const busy = [CAR_STATUS.RESERVED, CAR_STATUS.IN_USE].includes(this.status);
  const hasTrip = this.currentTrip != null;
  if (busy !== hasTrip) {
    const err = new mongoose.Error.ValidationError(this);
    err.addError(
      'currentTrip',
      new mongoose.Error.ValidatorError({
        path: 'currentTrip',
        message: busy
          ? `currentTrip is required when status is "${this.status}"`
          : `currentTrip must be empty when status is "${this.status}"`,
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
