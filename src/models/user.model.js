import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { ROLES, ROLE } from '../domain/roles.js';

export const BCRYPT_COST = 12;

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, trim: true, lowercase: true, unique: true },
    // Never stored in plain text: set the `password` virtual and save().
    passwordHash: { type: String, select: false },
    role: { type: String, enum: ROLES, default: ROLE.DRIVER },
    // The Driver this user may act as for trip operations (linked by an admin).
    driver: { type: mongoose.Schema.Types.ObjectId, ref: 'Driver', default: null },
  },
  { timestamps: true },
);

// One user per driver; users without a driver (null) are not indexed.
userSchema.index({ driver: 1 }, { unique: true, partialFilterExpression: { driver: { $type: 'objectId' } } });

userSchema.virtual('password').set(function setPassword(plain) {
  this.$locals.plainPassword = plain;
  // Marks the document modified so save() runs even if nothing else changed.
  this.markModified('passwordHash');
});

// Hashes only when a new password was set.
userSchema.pre('save', async function hashPassword() {
  const plain = this.$locals.plainPassword;
  if (plain !== undefined) {
    this.passwordHash = await bcrypt.hash(plain, BCRYPT_COST);
    delete this.$locals.plainPassword;
  }
  // Only checked on create: passwordHash is not selected by default, so a loaded user lacks it.
  if (this.isNew && !this.passwordHash) throw new Error('User password is required');
});

userSchema.methods.comparePassword = function comparePassword(plain) {
  return bcrypt.compare(plain, this.passwordHash ?? '');
};

userSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.passwordHash;
    delete ret.__v;
    return ret;
  },
});

export const User = mongoose.models.User ?? mongoose.model('User', userSchema);
export default User;
