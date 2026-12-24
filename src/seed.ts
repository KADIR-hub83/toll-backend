import 'dotenv/config';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connectDB } from './db.js';
import {
  User,
  Plan,
  Merchant,
  Booth,
  Subscription,
  SubscriptionHistory,
} from './models.js';

async function seed() {
  await connectDB();

  const username = process.env.SEED_SUPER_ADMIN_USERNAME || 'superadmin';
  const password = process.env.SEED_SUPER_ADMIN_PASSWORD;

  if (!password || password.length < 12) {
    throw new Error('Set SEED_SUPER_ADMIN_PASSWORD to a secure password of at least 12 characters');
  }

  const existing = await User.findOne({ username: username.toLowerCase() });

  if (!existing) {
    await User.create({
      role: 'SUPER_ADMIN',
      title: 'Super Admin',
      name: 'Super Admin',
      username,
      password_hash: bcrypt.hashSync(password, 12),
    });
    console.log('Super Admin created');
  } else {
    console.log('Super Admin already exists; password unchanged');
  }

  const plans = [
    { name: 'Monthly', price: 4999, duration_days: 30 },
    { name: 'Quarterly', price: 13999, duration_days: 90 },
    { name: 'Yearly', price: 49999, duration_days: 365 },
  ];

  for (const plan of plans) {
    await Plan.findOneAndUpdate(
      { name: plan.name },
      { $set: plan },
      { upsert: true, returnDocument: 'after' },
    );
  }

  console.log('Subscription plans ready');

  if (process.env.SEED_DEMO === 'true') {
    let merchant = await Merchant.findOne({
      business_name: 'Demo Toll Plaza',
      deleted_at: null,
    });

    if (!merchant) {
      merchant = await Merchant.create({
        business_name: 'Demo Toll Plaza',
        contact_person: 'Demo Owner',
        mobile: '9811111111',
        status: 'ACTIVE',
      });
    }

    let merchantUser = await User.findOne({
      merchant_id: merchant.id,
      role: 'MERCHANT',
    });

    if (!merchantUser) {
      merchantUser = await User.create({
        role: 'MERCHANT',
        merchant_id: merchant.id,
        name: 'Demo Owner',
        username: 'demo.merchant',
        mobile: '9811111111',
        password_hash: bcrypt.hashSync('Merchant@12345', 12),
      });
    }

    const plan = await Plan.findOne({ name: 'Yearly' });
    if (!plan) throw new Error('Yearly plan missing');

    let subscription = await Subscription.findOne({
      merchant_id: merchant.id,
    });

    if (!subscription) {
      const start = new Date();
      const expiry = new Date(start.getTime() + 365 * 86400e3);

      subscription = await Subscription.create({
        merchant_id: merchant.id,
        plan_id: plan.id,
        starts_at: start,
        expires_at: expiry,
        suspended: false,
      });

      const admin = await User.findOne({ role: 'SUPER_ADMIN' });

      if (admin) {
        await SubscriptionHistory.create({
          merchant_id: merchant.id,
          admin_id: admin.id,
          action: 'ASSIGN',
          previous: null,
          new: subscription.toObject(),
        });
      }
    }

    let booth = await Booth.findOne({
      merchant_id: merchant.id,
      number: 'DEMO-1',
    });

    if (!booth) {
      booth = await Booth.create({
        merchant_id: merchant.id,
        number: 'DEMO-1',
        name: 'Demo Lane 1',
        status: 'ACTIVE',
      });
    }

    const employee = await User.findOne({ username: 'demo.employee' });

    if (!employee) {
      await User.create({
        role: 'EMPLOYEE',
        merchant_id: merchant.id,
        booth_id: booth.id,
        name: 'Demo Employee',
        username: 'demo.employee',
        mobile: '9811111111',
        password_hash: bcrypt.hashSync('Employee@12345', 12),
      });
    }

    console.log('Demo merchant, booth and employee ready');
  }
}

seed()
  .catch(error => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
