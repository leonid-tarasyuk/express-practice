import mongoose from 'mongoose';

// Time-limited exclusive leases in the `locks` collection. A lease lets one of several API
// instances run a periodic job; if its holder dies, the lease expires and another instance takes over.
const locks = () => mongoose.connection.collection('locks');

// Takes the lease `name` for `holder` for `ttlMs`, or renews it if `holder` already has it.
// Resolves true when `holder` now holds the lease, false when another holder's lease is still valid.
export async function acquireLease(name, holder, ttlMs, now = new Date()) {
  try {
    await locks().updateOne(
      // Matches a free lease (expired, or never taken) or our own; upserts when the document is missing.
      { _id: name, $or: [{ holder }, { expiresAt: { $lte: now } }, { expiresAt: { $exists: false } }] },
      { $set: { holder, expiresAt: new Date(now.getTime() + ttlMs) } },
      { upsert: true },
    );
    return true;
  } catch (err) {
    // The lease exists and is held by someone else: the upsert's insert hit the _id.
    if (err?.code === 11000) return false;
    throw err;
  }
}

// Gives the lease up early (e.g. on shutdown) so another instance does not wait for it to expire.
export async function releaseLease(name, holder) {
  await locks().updateOne({ _id: name, holder }, { $unset: { holder: '', expiresAt: '' } });
}
