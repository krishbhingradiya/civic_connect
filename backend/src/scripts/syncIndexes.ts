import mongoose from 'mongoose';
import { connectDatabase } from '../config/database';
import '../models';

/**
 * Non-destructive index synchronization utility for production deployments
 * where Mongoose `autoIndex` is disabled. Never deletes or modifies documents.
 */
async function syncAllIndexes(): Promise<void> {
  await connectDatabase();

  const modelNames = mongoose.modelNames();
  console.log(`🔄 Syncing indexes across ${modelNames.length} Mongoose models...`);

  for (const name of modelNames) {
    const model = mongoose.model(name);
    await model.createIndexes();
    console.log(`✅ [${name}] Schema indexes ensured without dropping existing indexes.`);
  }

  await mongoose.disconnect();
  console.log('🏁 MongoDB index synchronization completed.');
}

syncAllIndexes().catch(async (err) => {
  console.error('❌ MongoDB index synchronization failed:', err);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore disconnect errors
  }
  process.exit(1);
});
