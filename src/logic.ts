import bcrypt from 'bcryptjs';
import {
  Merchant,
  User,
  TollRate,
  ScannerConfig,
} from './models.js';

export const DEFAULT_RATES: Record<string, number> = {
  'Motorcycle': 40,
  'Car / Jeep / Van': 110,
  'Light Commercial Vehicle': 180,
  'Bus': 370,
  'Truck': 370,
  'Multi-Axle Vehicle': 590,
  'Heavy Construction Vehicle': 590,
  'Oversized Vehicle': 720,
  'Other': 110,
};

export const DEFAULT_SCANNERS: [string, string][] = [
  ['Manual', 'MANUAL'],
  ['FASTag', 'FASTAG'],
  ['UPI QR', 'UPI'],
];

export async function createMerchantWithDefaults(m: any) {
  const merchant = await Merchant.create({
    business_name: m.businessName,
    contact_person: m.contactPerson,
    mobile: m.mobile,
    email: m.email || null,
    address: m.address || null,
    state: m.state || null,
    city: m.city || null,
    gst: m.gst || null,
  });

  try {
    await User.create({
      role: 'MERCHANT',
      merchant_id: merchant.id,
      name: m.contactPerson,
      username: m.username,
      email: m.email || null,
      mobile: m.mobile,
      password_hash: bcrypt.hashSync(m.password, 12),
    });

    await TollRate.insertMany(
      Object.entries(DEFAULT_RATES).map(([category, amount]) => ({
        merchant_id: merchant.id,
        category,
        amount,
      })),
    );

    await ScannerConfig.insertMany(
      DEFAULT_SCANNERS.map(([name, kind]) => ({
        merchant_id: merchant.id,
        name,
        kind,
        active: true,
      })),
    );

    return merchant.toJSON();
  } catch (error) {
    // Do not leave a partially created merchant if setup fails.
    await Promise.all([
      Merchant.deleteOne({ _id: merchant.id }),
      User.deleteMany({ merchant_id: merchant.id }),
      TollRate.deleteMany({ merchant_id: merchant.id }),
      ScannerConfig.deleteMany({ merchant_id: merchant.id }),
    ]);
    throw error;
  }
}

export const ROLE_PRESETS: Record<string, string[]> = {
  'Admin': [
    'merchants.view',
    'merchants.manage',
    'revenue.view',
    'subscriptions.manage',
    'booths.manage',
    'employees.manage',
  ],
  'Sub Admin': [
    'merchants.view',
    'revenue.view',
  ],
  'Finance Admin': [
    'merchants.view',
    'revenue.view',
    'subscriptions.manage',
  ],
  'Support Admin': [
    'merchants.view',
    'booths.manage',
    'employees.manage',
  ],
};

export function subscriptionStatus(subscription: any, now = new Date()) {
  if (!subscription) return 'NONE';
  if (subscription.suspended) return 'SUSPENDED';

  const expiry = new Date(subscription.expires_at);
  if (expiry <= now) return 'EXPIRED';

  if (expiry.getTime() <= now.getTime() + 7 * 86400e3) {
    return 'EXPIRING_SOON';
  }

  return 'ACTIVE';
}
