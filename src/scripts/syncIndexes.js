// npm run db:sync-indexes — run on purpose, never at start-up: makes the MongoDB indexes match the
// schemas, DROPPING indexes they do not declare (the server only warns about those).
// In Docker: docker compose exec api node src/scripts/syncIndexes.js
import config from '../config/env.js';
import { connectDB, disconnectDB, syncIndexes } from '../config/db.js';
import '../models/car.model.js';
import '../models/driver.model.js';
import '../models/trip.model.js';
import '../models/user.model.js';

try {
  await connectDB(config.mongoUri);
  const dropped = await syncIndexes();
  const entries = Object.entries(dropped);
  if (entries.length === 0) console.log('Indexes already match the schemas; nothing dropped.');
  for (const [model, names] of entries) console.log(`${model}: dropped ${names.join(', ')}`);
} catch (err) {
  console.error(`Index sync failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await disconnectDB().catch(() => {});
}
