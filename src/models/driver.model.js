import mongoose from 'mongoose';

const MIN_AGE = 18;

function isAdult(value) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return false;
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - MIN_AGE);
  return value <= cutoff;
}

const driverSchema = new mongoose.Schema(
  {
    licenseNumber: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      unique: true,
      match: [/^[A-Z0-9-]{5,20}$/, 'Invalid license number'],
    },
    firstName: { type: String, required: true, trim: true, minlength: 2, maxlength: 50 },
    lastName: { type: String, required: true, trim: true, minlength: 2, maxlength: 50 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      unique: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Invalid email'],
    },
    phone: { type: String, match: [/^\+[1-9]\d{7,14}$/, 'Phone must be in E.164 format'] },
    dateOfBirth: {
      type: Date,
      required: true,
      validate: { validator: isAdult, message: `Driver must be at least ${MIN_AGE} years old` },
    },
    licenseExpiresAt: { type: Date, required: true },
    isBlocked: { type: Boolean, default: false },
    // Non-null means the driver has a reservation or an active trip.
    activeCar: { type: mongoose.Schema.Types.ObjectId, ref: 'Car', default: null },
    tripsCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

driverSchema.index({ lastName: 1, firstName: 1 });
driverSchema.index({ activeCar: 1 });

driverSchema.virtual('fullName').get(function fullName() {
  return `${this.firstName} ${this.lastName}`;
});

// Personal eligibility only: not blocked and license valid at `now`.
driverSchema.methods.canDrive = function canDrive(now = new Date()) {
  if (this.isBlocked) return { ok: false, reason: 'Driver is blocked' };
  if (this.licenseExpiresAt <= now) return { ok: false, reason: 'Driver license has expired' };
  return { ok: true };
};

// Eligibility for a new reservation: canDrive and no other active reservation or trip.
driverSchema.methods.canBook = function canBook(now = new Date()) {
  const drive = this.canDrive(now);
  if (!drive.ok) return drive;
  if (this.activeCar) return { ok: false, reason: 'Driver already has an active reservation or trip' };
  return { ok: true };
};

const transform = (doc, ret) => {
  delete ret.__v;
  return ret;
};
driverSchema.set('toJSON', { virtuals: true, transform });
driverSchema.set('toObject', { virtuals: true, transform });

export const Driver = mongoose.models.Driver ?? mongoose.model('Driver', driverSchema);
export default Driver;
