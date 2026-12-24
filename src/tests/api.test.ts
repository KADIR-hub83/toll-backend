import 'dotenv/config';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

import { buildApp } from '../app.js';
import { connectDB, disconnectDB } from '../db.js';
import {
  User,
  Plan,
  Merchant,
  Booth,
  Subscription,
  Transaction,
  LoginHistory,
  SubscriptionHistory,
  TollRate,
  ScannerConfig,
  AuditLog,
  Counter,
} from '../models.js';

let server: Server;
let base = '';

const sfx = Date.now().toString().slice(-6);
const testPassword =
  process.env.TEST_SUPER_ADMIN_PASSWORD ||
  process.env.SEED_SUPER_ADMIN_PASSWORD;

const call = async (
  path: string,
  o: {
    method?: string;
    body?: any;
    token?: string;
    cookie?: string;
  } = {},
) => {
  const r = await fetch(base + '/api/v1' + path, {
    method: o.method || 'GET',
    headers: {
      'content-type': 'application/json',
      ...(o.token ? { authorization: 'Bearer ' + o.token } : {}),
      ...(o.cookie ? { cookie: o.cookie } : {}),
    },
    body: o.body ? JSON.stringify(o.body) : undefined,
  });

  const t = await r.text();
  let j: any = null;

  try {
    j = JSON.parse(t);
  } catch {}

  return {
    status: r.status,
    json: j,
    text: t,
    headers: r.headers,
  };
};

const login = async (
  username: string,
  password: string,
  app: string,
) => {
  const r = await call('/auth/login', {
    method: 'POST',
    body: { username, password, app },
  });

  return {
    r,
    cookie: (r.headers.get('set-cookie') || '').split(';')[0],
    token: r.json?.token as string,
  };
};

let adminCookie = '';
let merchantCookie = '';
let empToken = '';
let m1 = '';
let m2 = '';
let booth1 = '';
let m2cookie = '';

before(async () => {
  const testUri = process.env.TEST_MONGODB_URI;
  const productionUri = process.env.MONGODB_URI;

  if (!testUri) {
    throw new Error(
      'TEST_MONGODB_URI is required. Tests will not use MONGODB_URI directly.',
    );
  }

  if (testUri === productionUri) {
    throw new Error(
      'TEST_MONGODB_URI must be different from MONGODB_URI.',
    );
  }

  const parsed = new URL(testUri);
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));

  if (!databaseName || !/test/i.test(databaseName)) {
    throw new Error(
      'For safety, TEST_MONGODB_URI database name must contain "test".',
    );
  }

  if (!testPassword || testPassword.length < 12) {
    throw new Error(
      'Set TEST_SUPER_ADMIN_PASSWORD (minimum 12 characters) or use SEED_SUPER_ADMIN_PASSWORD.',
    );
  }

  // connectDB reads MONGODB_URI, so point it at the isolated test database.
  process.env.MONGODB_URI = testUri;

  await connectDB();

  // Safe because the URI above is explicitly restricted to a test database.
  await mongoose.connection.dropDatabase();

  const models = [
    User,
    Plan,
    Merchant,
    Booth,
    Subscription,
    Transaction,
    LoginHistory,
    SubscriptionHistory,
    TollRate,
    ScannerConfig,
    AuditLog,
    Counter,
  ];

  await Promise.all(models.map(model => model.init()));

  await User.create({
    role: 'SUPER_ADMIN',
    title: 'Super Admin',
    name: 'Super Admin',
    username: 'superadmin',
    password_hash: bcrypt.hashSync(testPassword, 12),
  });

  await Plan.insertMany([
    { name: 'Monthly', price: 4999, duration_days: 30 },
    { name: 'Quarterly', price: 13999, duration_days: 90 },
    { name: 'Yearly', price: 49999, duration_days: 365 },
  ]);

  server = buildApp().listen(0);

  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  base = `http://127.0.0.1:${(server.address() as any).port}`;
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close(error => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  await disconnectDB();
});

test('super admin logs in; wrong app is rejected', async () => {
  const a = await login('superadmin', testPassword!, 'admin');

  assert.equal(a.r.status, 200);
  adminCookie = a.cookie;
  assert.ok(adminCookie.startsWith('tp_admin='));

  assert.equal(
    (await login('superadmin', testPassword!, 'merchant')).r.status,
    401,
  );

  assert.equal(
    (await login('superadmin', 'wrong-password', 'admin')).r.status,
    401,
  );
});

test('admin creates two merchants with subscriptions', async () => {
  const plans = (await call('/admin/plans', {
    cookie: adminCookie,
  })).json;

  const yearly = plans.find((p: any) => p.name === 'Yearly');
  assert.ok(yearly);

  for (const n of [1, 2]) {
    const r = await call('/admin/merchants', {
      method: 'POST',
      cookie: adminCookie,
      body: {
        businessName: `Test Merchant ${n}`,
        contactPerson: 'Tester',
        mobile: '9999999999',
        username: `tm${n}.${sfx}`,
        password: 'Merchant@12345',
      },
    });

    assert.equal(r.status, 201);

    if (n === 1) m1 = r.json.id;
    else m2 = r.json.id;

    const subscription = await call(
      `/admin/subscriptions/${r.json.id}`,
      {
        method: 'POST',
        cookie: adminCookie,
        body: {
          action: 'ASSIGN',
          planId: yearly.id,
        },
      },
    );

    assert.equal(subscription.status, 200);
  }

  const history = await call(
    `/admin/subscriptions/${m1}/history`,
    { cookie: adminCookie },
  );

  assert.equal(history.json.length, 1);
});

test('merchant isolation: merchant cannot see or touch another merchant', async () => {
  const a = await login(`tm1.${sfx}`, 'Merchant@12345', 'merchant');
  merchantCookie = a.cookie;

  const b = await login(`tm2.${sfx}`, 'Merchant@12345', 'merchant');
  m2cookie = b.cookie;

  const booth = await call('/merchant/booths', {
    method: 'POST',
    cookie: m2cookie,
    body: {
      number: 'X-1',
      name: 'Other merchant booth',
    },
  });

  assert.equal(booth.status, 201);

  assert.equal(
    (await call('/merchant/booths', {
      cookie: merchantCookie,
    })).json.length,
    0,
  );

  const patch = await call(`/merchant/booths/${booth.json.id}`, {
    method: 'PATCH',
    cookie: merchantCookie,
    body: { status: 'DEACTIVATED' },
  });

  assert.equal(patch.status, 404);

  assert.ok(
    [401, 403].includes(
      (await call('/admin/merchants', {
        cookie: merchantCookie,
      })).status,
    ),
  );

  assert.ok(
    [401, 403].includes(
      (await call(`/admin/merchants/${m2}/booths`, {
        cookie: merchantCookie,
      })).status,
    ),
  );
});

test('merchant creates booth + employee; employee only gets own booth', async () => {
  const booth = await call('/merchant/booths', {
    method: 'POST',
    cookie: merchantCookie,
    body: {
      number: 'A-1',
      name: 'Lane 1',
    },
  });

  assert.equal(booth.status, 201);
  booth1 = booth.json.id;

  const otherBooths = await call('/merchant/booths', {
    cookie: m2cookie,
  });

  const foreign = await call('/merchant/employees', {
    method: 'POST',
    cookie: merchantCookie,
    body: {
      name: 'Emp One',
      mobile: '9876543210',
      username: `emp1.${sfx}`,
      password: 'Employee@123',
      boothId: otherBooths.json[0].id,
    },
  });

  assert.equal(foreign.status, 400);

  const employee = await call('/merchant/employees', {
    method: 'POST',
    cookie: merchantCookie,
    body: {
      name: 'Emp One',
      mobile: '9876543210',
      username: `emp1.${sfx}`,
      password: 'Employee@123',
      boothId: booth1,
    },
  });

  assert.equal(employee.status, 201);

  const l = await login(`emp1.${sfx}`, 'Employee@123', 'desktop');
  empToken = l.token;
  assert.ok(empToken);

  const config = await call('/desk/config', { token: empToken });

  assert.equal(config.json.booth.id, booth1);
  assert.equal(config.json.subscription.status, 'ACTIVE');
});

const pay = (over: any = {}) =>
  call('/desk/transactions', {
    method: 'POST',
    token: empToken,
    body: {
      vehicleNo: 'mp09 ab1234',
      category: 'Car / Jeep / Van',
      scanner: 'Manual',
      method: 'CASH',
      status: 'SUCCESS',
      idempotencyKey: 'key-' + Math.random().toString(36).slice(2),
      ...over,
    },
  });

test('cash payment, idempotency, duplicate guard, online optional reference, failed not counted', async () => {
  const key = 'idem-' + sfx;

  const a = await pay({ idempotencyKey: key });

  assert.equal(a.status, 201);
  assert.equal(a.json.vehicle_no, 'MP09AB1234');
  assert.equal(a.json.amount, '110.00');

  const again = await pay({ idempotencyKey: key });

  assert.equal(again.status, 200);
  assert.equal(again.json.id, a.json.id);

  const duplicate = await pay();

  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.json.code, 'DUPLICATE_RECENT');

  assert.equal(
    (await pay({ confirmRepeat: true })).status,
    201,
  );

  // Online payment succeeds without UTR/reference.
  assert.equal(
    (await pay({
      vehicleNo: 'DL01AA0001',
      method: 'ONLINE',
    })).status,
    201,
  );

  // Online payment with an optional reference also succeeds.
  assert.equal(
    (await pay({
      vehicleNo: 'DL01AA0003',
      method: 'ONLINE',
      reference: 'UTR123',
    })).status,
    201,
  );

  assert.equal(
    (await pay({
      vehicleNo: 'DL01AA0002',
      method: 'ONLINE',
      status: 'FAILED',
    })).status,
    201,
  );

  assert.equal(
    (await pay({ vehicleNo: 'BADPLATE' })).status,
    400,
  );

  const dashboard = await call('/merchant/dashboard', {
    cookie: merchantCookie,
  });

  assert.equal(dashboard.json.totals.ok, 4);
  assert.equal(dashboard.json.totals.failed, 1);
  assert.equal(dashboard.json.totals.total, '440.00');
  assert.equal(dashboard.json.totals.cash, '220.00');
  assert.equal(dashboard.json.totals.online, '220.00');
});

test('reprint does not create a transaction; successful records are immutable', async () => {
  const list = (await call('/desk/transactions', {
    token: empToken,
  })).json;

  const successful = list.find((t: any) => t.status === 'SUCCESS');
  const beforeCount = list.length;

  assert.ok(successful);

  assert.equal(
    (await call(`/desk/transactions/${successful.id}/reprint`, {
      method: 'POST',
      token: empToken,
    })).status,
    200,
  );

  assert.equal(
    (await call('/desk/transactions', {
      token: empToken,
    })).json.length,
    beforeCount,
  );

  await assert.rejects(
    Transaction.updateOne(
      { _id: successful.id },
      { $set: { amount: 1 } },
    ),
    /immutable/,
  );

  await assert.rejects(
    Transaction.deleteOne({ _id: successful.id }),
    /immutable|cannot be deleted/i,
  );
});

test('booth deactivation blocks collection', async () => {
  await call(`/merchant/booths/${booth1}`, {
    method: 'PATCH',
    cookie: merchantCookie,
    body: { status: 'DEACTIVATED' },
  });

  const r = await pay({ vehicleNo: 'GJ01AB1111' });

  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'BOOTH_INACTIVE');

  await call(`/merchant/booths/${booth1}`, {
    method: 'PATCH',
    cookie: merchantCookie,
    body: { status: 'ACTIVE' },
  });
});

test('subscription expiry blocks collection immediately; renewal restores it; history is kept', async () => {
  await Subscription.updateOne(
    { merchant_id: m1 },
    {
      $set: {
        expires_at: new Date(Date.now() - 60_000),
      },
    },
  );

  const r = await pay({ vehicleNo: 'RJ14AB2222' });

  assert.equal(r.status, 403);
  assert.equal(r.json.code, 'SUBSCRIPTION_EXPIRED');

  const config = await call('/desk/config', {
    token: empToken,
  });

  assert.equal(config.json.subscription.status, 'EXPIRED');

  assert.equal(
    (await call('/merchant/dashboard', {
      cookie: merchantCookie,
    })).status,
    200,
  );

  assert.equal(
    (await call(`/admin/subscriptions/${m1}`, {
      method: 'POST',
      cookie: adminCookie,
      body: {
        action: 'EXTEND',
        days: 30,
      },
    })).status,
    200,
  );

  assert.equal(
    (await pay({ vehicleNo: 'RJ14AB2222' })).status,
    201,
  );

  assert.equal(
    (await call(`/admin/subscriptions/${m1}`, {
      method: 'POST',
      cookie: adminCookie,
      body: { action: 'SUSPEND' },
    })).status,
    200,
  );

  const suspended = await pay({ vehicleNo: 'RJ14AB3333' });

  assert.equal(suspended.json.code, 'SUBSCRIPTION_EXPIRED');

  await call(`/admin/subscriptions/${m1}`, {
    method: 'POST',
    cookie: adminCookie,
    body: { action: 'REACTIVATE' },
  });
});

test('sub admin cannot manage admins or subscriptions; super admin can', async () => {
  const created = await call('/admin/admins', {
    method: 'POST',
    cookie: adminCookie,
    body: {
      name: 'Sub Admin',
      username: `sub.${sfx}`,
      password: 'SubAdmin@123',
      title: 'Sub Admin',
    },
  });

  assert.equal(created.status, 201);

  const sub = await login(
    `sub.${sfx}`,
    'SubAdmin@123',
    'admin',
  );

  assert.equal(
    (await call('/admin/admins', {
      cookie: sub.cookie,
    })).status,
    403,
  );

  assert.equal(
    (await call(`/admin/subscriptions/${m1}`, {
      method: 'POST',
      cookie: sub.cookie,
      body: { action: 'SUSPEND' },
    })).status,
    403,
  );

  assert.equal(
    (await call('/admin/merchants', {
      cookie: sub.cookie,
    })).status,
    200,
  );

  assert.equal(
    (await call('/admin/dashboard', {
      cookie: sub.cookie,
    })).status,
    200,
  );
});

test('CSV export and admin tenant tools; logout revokes session', async () => {
  const csv = await call('/merchant/transactions/export.csv', {
    cookie: merchantCookie,
  });

  assert.equal(csv.status, 200);
  assert.match(csv.text, /MP09AB1234/);

  assert.equal(
    (await call(`/admin/merchants/${m1}/booths`, {
      cookie: adminCookie,
    })).status,
    200,
  );

  const dashboard = await call('/admin/dashboard', {
    cookie: adminCookie,
  });

  assert.ok(
    dashboard.json.table.some((x: any) => x.id === m1),
  );

  await call('/auth/logout', {
    method: 'POST',
    cookie: merchantCookie,
  });

  assert.equal(
    (await call('/merchant/dashboard', {
      cookie: merchantCookie,
    })).status,
    401,
  );
});
