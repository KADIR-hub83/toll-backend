import 'dotenv/config';
import mongoose from 'mongoose';
import {
  Merchant,
  Booth,
  User,
  LoginHistory,
  Plan,
  Subscription,
  SubscriptionHistory,
  TollRate,
  ScannerConfig,
  Transaction,
  AuditLog,
  Counter,
} from './models.js';

async function migrate() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is missing in .env');

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 15000,
  });

  console.log('MongoDB connected successfully');
  console.log(`Database: ${mongoose.connection.name}`);

  const models = [
    Merchant,
    Booth,
    User,
    LoginHistory,
    Plan,
    Subscription,
    SubscriptionHistory,
    TollRate,
    ScannerConfig,
    Transaction,
    AuditLog,
    Counter,
  ];

  for (const model of models) {
    await model.createCollection().catch((error: any) => {
      if (error.codeName !== 'NamespaceExists') throw error;
    });
    await model.init();
    console.log(`Indexes ready: ${model.collection.collectionName}`);
  }

  console.log('MongoDB model initialization completed');
}

migrate()
  .catch(error => {
    console.error('MongoDB migration failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
