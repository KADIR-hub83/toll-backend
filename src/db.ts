import 'dotenv/config';
import mongoose from 'mongoose';
import { Counter } from './models.js';

export async function connectDB(): Promise<void> {
  const uri = process.env.MONGODB_URI;

  if (!uri) throw new Error('MONGODB_URI is missing in .env');

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 15000,
  });

  console.log('MongoDB connected successfully');
  console.log(`Database: ${mongoose.connection.name}`);
  console.log(`Host: ${mongoose.connection.host}`);

  await Counter.init();
}

export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
}

export async function nextTransactionNumber(): Promise<number> {
  const result = await Counter.findOneAndUpdate(
    { name: 'transaction' },
    { $inc: { value: 1 }, $setOnInsert: { name: 'transaction' } },
    { upsert: true, returnDocument: 'after' },
  );
  return result.value;
}
