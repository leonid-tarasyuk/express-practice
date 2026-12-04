import mongoose from 'mongoose';

const { Schema } = mongoose;

// A completed trip. Kept in its own collection (not embedded in Car) so a car document does not
// grow with every trip and trip queries can use indexes.
const tripSchema = new Schema(
  {
    car: { type: Schema.Types.ObjectId, ref: 'Car', required: true },
    driver: { type: Schema.Types.ObjectId, ref: 'Driver', required: true },
    // Names at completion time: the trip stays readable after the driver is deleted.
    driverSnapshot: {
      firstName: String,
      lastName: String,
      licenseNumber: String,
    },
    reservedAt: { type: Date },
    startedAt: { type: Date, required: true },
    endedAt: { type: Date, required: true },
    startMileage: { type: Number, required: true, min: 0 },
    endMileage: { type: Number, required: true, min: 0 },
    startFuelLevel: { type: Number, required: true, min: 0, max: 100 },
    endFuelLevel: { type: Number, required: true, min: 0, max: 100 },
    distance: { type: Number, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

tripSchema.index({ driver: 1, endedAt: -1, _id: -1 });
tripSchema.index({ car: 1, endedAt: -1, _id: -1 });
tripSchema.index({ endedAt: -1, _id: -1 });

tripSchema.pre('validate', function tripValidate() {
  if (this.startedAt && this.endedAt && this.endedAt < this.startedAt) {
    this.invalidate('endedAt', 'endedAt must not be before startedAt');
  }
  if (typeof this.startMileage === 'number' && typeof this.endMileage === 'number') {
    if (this.endMileage < this.startMileage) {
      this.invalidate('endMileage', 'endMileage must not be below startMileage');
    }
    this.distance = this.endMileage - this.startMileage;
  }
});

tripSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.__v;
    return ret;
  },
});

export const Trip = mongoose.models.Trip ?? mongoose.model('Trip', tripSchema);
export default Trip;
