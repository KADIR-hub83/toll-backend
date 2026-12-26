// import { slipRoutes } from './slip.js';
// import { SlipConfig } from './models.js';
// import 'dotenv/config';
// import express, { Request, Response, NextFunction, Router } from 'express';
// import cors from 'cors';
// import helmet from 'helmet';
// import cookieParser from 'cookie-parser';
// import rateLimit from 'express-rate-limit';
// import jwt from 'jsonwebtoken';
// import bcrypt from 'bcryptjs';
// import { z, ZodError } from 'zod';
// import {
//   Merchant, Booth, User, LoginHistory, Plan, Subscription,
//   SubscriptionHistory, TollRate, ScannerConfig, Transaction, AuditLog,
// } from './models.js';
// import { connectDB, nextTransactionNumber } from './db.js';
// import { createMerchantWithDefaults, ROLE_PRESETS, subscriptionStatus } from './logic.js';
// import { enterpriseRouter } from './enterprise.routes.js';
// import { enterpriseEmployeeAccessRouter, ACCESS } from './enterprise.employee-access.routes.js';
// import { enterpriseMerchantReportsRouter } from './enterprise.merchant-reports.routes.js';
// import { enterpriseAdminRouter } from './enterprise.admin.routes.js';
// import { enterpriseReportsRouter } from './enterprise.reports.routes.js';
// import { enterpriseRolesRouter } from './enterprise.roles.routes.js';
// import { enterpriseMonitoringRouter } from './enterprise.monitoring.routes.js';
// import { DevicePresence } from './enterprise.presence.js';
// import { Shift, Attendance, CashHandover, EnterpriseAlert } from './enterprise.models.js';

// const SECRET = process.env.JWT_SECRET || 'dev-only-secret';
// if (process.env.NODE_ENV === 'production' && SECRET === 'dev-only-secret') {
//   throw new Error('JWT_SECRET must be set in production');
// }
// const PLATE = /^([A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$/;
// class HttpError extends Error {
//   constructor(public status: number, message: string, public code?: string) { super(message); }
// }
// const ah = (fn: (req: any, res: Response) => Promise<any>) =>
//   (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };
// const mw = (fn: (req: any, res: Response) => Promise<any>) =>
//   (req: Request, res: Response, next: NextFunction) => { void fn(req, res).then(() => next(), next); };
// const plain = (v: any): any => {
//   if (v == null) return v;
//   if (Array.isArray(v)) return v.map(plain);
//   const o = typeof v.toObject === 'function' ? v.toObject() : { ...v };
//   if (o._id !== undefined) { o.id = String(o._id); delete o._id; }
//   delete o.__v;
//   return o;
// };
// const money = (v: any) => Number(v || 0).toFixed(2);
// const sumTransactions = (rows: any[]) => {
//   const success = rows.filter(x => x.status === 'SUCCESS');
//   return {
//     ok: success.length,
//     failed: rows.filter(x => x.status === 'FAILED').length,
//     total: money(success.reduce((a, x) => a + Number(x.amount || 0), 0)),
//     cash: money(success.filter(x => x.method === 'CASH').reduce((a, x) => a + Number(x.amount || 0), 0)),
//     online: money(success.filter(x => x.method === 'ONLINE').reduce((a, x) => a + Number(x.amount || 0), 0)),
//   };
// };
// const cookieFor = (req: any): string => {
//   const u = String(req.originalUrl);
//   return u.includes('/api/v1/admin') ? 'tp_admin' :
//     u.includes('/api/v1/merchant') ? 'tp_merchant' :
//     req.query.app === 'admin' ? 'tp_admin' : 'tp_merchant';
// };
// const pub = (u: any) => ({
//   id: u.id, name: u.name, username: u.username, role: u.role,
//   title: u.title, permissions: u.permissions || [], merchantName: u.business_name,
// });
// const dateRange = (req: Request): [Date, Date] => {
//   const re = /^\d{4}-\d{2}-\d{2}$/;
//   const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
//   const from = re.test(String(req.query.from)) ? String(req.query.from) : today;
//   const to = re.test(String(req.query.to)) ? String(req.query.to) : from === today ? today : from;
//   return [new Date(`${from}T00:00:00+05:30`), new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400e3)];
// };
// const subscriptionFor = async (merchantId: string) => {
//   const s: any = await Subscription.findOne({ merchant_id: merchantId }).lean();
//   const p: any = s ? await Plan.findById(s.plan_id).lean() : null;
//   return {
//     plan: p?.name ?? null, price: p?.price ?? null,
//     starts_at: s?.starts_at ?? null, expires_at: s?.expires_at ?? null,
//     suspended: s?.suspended ?? false,
//     status: subscriptionStatus(s), server_time: new Date(),
//   };
// };
// const audit = (actor: string | null, merchantId: string | null, action: string, detail: any = {}) =>
//   AuditLog.create({ actor_id: actor, merchant_id: merchantId, action, detail });

// export function buildApp() {
//   const app = express();

//   // Ensure MongoDB is connected before handling API requests.
//   app.use((_req, _res, next) => {
//     connectDB().then(() => next()).catch(next);
//   });
//   app.set('trust proxy', 1);
//   const corsOptions: cors.CorsOptions = {
//     origin: true, credentials: true,
//     methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
//     allowedHeaders: ['Content-Type', 'Authorization', 'X-Idempotency-Key'],
//     exposedHeaders: ['Content-Disposition'], optionsSuccessStatus: 204, maxAge: 86400,
//   };
//   app.use(cors(corsOptions));
//   app.options('*', cors(corsOptions));
//   app.use(helmet());
//   app.use(express.json({ limit: '1mb' }));
//   app.use(cookieParser());

//   const auth = mw(async (req: any) => {
//     const token = req.cookies?.[cookieFor(req)] || (req.headers.authorization || '').replace(/^Bearer /, '');
//     if (!token) throw new HttpError(401, 'Please sign in');
//     let p: any;
//     try { p = jwt.verify(token, SECRET); } catch { throw new HttpError(401, 'Session expired, please sign in again'); }
//     const u: any = await User.findById(p.sub).lean();
//     if (!u || u.status !== 'ACTIVE' || u.token_version !== p.tv) throw new HttpError(401, 'Session no longer valid');
//     if (u.merchant_id) {
//       const m: any = await Merchant.findById(u.merchant_id).lean();
//       if (!m || m.status !== 'ACTIVE' || m.deleted_at) {
//         throw new HttpError(403, 'This merchant account is not active. Contact the platform administrator.', 'MERCHANT_INACTIVE');
//       }
//       u.business_name = m.business_name;
//     }
//     u.id = String(u._id); delete u._id;
//     req.user = u;
//   });
//   const roles = (...r: string[]) => (req: any, _res: Response, next: NextFunction) =>
//     r.includes(req.user.role) ? next() : next(new HttpError(403, 'You do not have access to this area'));
//   const perm = (...p: string[]) => (req: any, _res: Response, next: NextFunction) =>
//     req.user.role === 'SUPER_ADMIN' || p.some(x => (req.user.permissions || []).includes(x))
//       ? next() : next(new HttpError(403, 'Your role does not include this permission'));
//   const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
//   app.get('/health', (_q, r) => r.json({ ok: true }));
//   const api = Router(); app.use('/api/v1', api);
//   const APP_ROLES: Record<string, string[]> = {
//     admin: ['SUPER_ADMIN', 'ADMIN'], merchant: ['MERCHANT'], desktop: ['EMPLOYEE'],
//   };

//   api.post('/auth/login', loginLimiter, ah(async (req, res) => {
//     const b = z.object({ username: z.string().min(1), password: z.string().min(1), app: z.enum(['admin', 'merchant', 'desktop']) }).parse(req.body);
//     const u: any = await User.findOne({ username: b.username.toLowerCase() }).lean();
//     const ok = !!u && u.status === 'ACTIVE' && APP_ROLES[b.app].includes(u.role) && bcrypt.compareSync(b.password, u.password_hash);
//     await LoginHistory.create({ user_id: u?._id ? String(u._id) : null, username: b.username, success: ok, ip: req.ip });
//     if (!ok) throw new HttpError(401, 'Wrong username or password');
//     let businessName;
//     if (u.merchant_id) {
//       const m: any = await Merchant.findById(u.merchant_id).lean();
//       if (!m || m.status !== 'ACTIVE' || m.deleted_at) throw new HttpError(403, 'This merchant account is not active', 'MERCHANT_INACTIVE');
//       businessName = m.business_name;
//     }
//     const user = { ...u, id: String(u._id), business_name: businessName }; delete user._id;
//     const token = jwt.sign({ sub: user.id, tv: u.token_version }, SECRET, { expiresIn: b.app === 'desktop' ? '12h' : '8h' });
//     if (b.app !== 'desktop') {
// res.cookie(b.app === 'admin' ? 'tp_admin' : 'tp_merchant', token, {
//   httpOnly: true,
//   sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
//   secure: process.env.NODE_ENV === 'production',
//   path: '/',
//   maxAge: 8 * 3600 * 1000,
// });
//       return res.json({ user: pub(user) });
//     }
//     res.json({ user: pub(user), token });
//   }));
//   api.post('/auth/logout', auth, ah(async (req, res) => {
//     await User.updateOne({ _id: req.user.id }, { $inc: { token_version: 1 } });
//     res.clearCookie(cookieFor(req), { domain: process.env.COOKIE_DOMAIN || undefined });
//     res.json({ ok: true });
//   }));
//   api.get('/auth/me', auth, (req: any, res) => res.json({ user: pub(req.user) }));

//   async function stats(merchantId: string | null, f: Date, t: Date) {
//     const filter: any = { created_at: { $gte: f, $lt: t } };
//     if (merchantId) filter.merchant_id = merchantId;
//     const all = await Transaction.find(filter).select('amount method status created_at category').lean();
//     const success = all.filter(x => x.status === 'SUCCESS');
//     const dailyMap = new Map<string, { d: string; total: number; n: number }>();
//     for (const x of success) {
//       const d = new Date(new Date(x.created_at).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
//       const v = dailyMap.get(d) || { d, total: 0, n: 0 }; v.total += Number(x.amount); v.n++; dailyMap.set(d, v);
//     }
//     const catMap = new Map<string, { category: string; n: number; total: number }>();
//     for (const x of success) {
//       const v = catMap.get(x.category) || { category: x.category, n: 0, total: 0 };
//       v.n++; v.total += Number(x.amount); catMap.set(x.category, v);
//     }
//     const boothFilter: any = merchantId ? { merchant_id: merchantId } : {};
//     const [active, inactive, employees] = await Promise.all([
//       Booth.countDocuments({ ...boothFilter, status: 'ACTIVE' }),
//       Booth.countDocuments({ ...boothFilter, status: { $ne: 'ACTIVE' } }),
//       User.countDocuments({ role: 'EMPLOYEE', ...(merchantId ? { merchant_id: merchantId } : {}) }),
//     ]);
//     return {
//       totals: sumTransactions(all),
//       daily: [...dailyMap.values()].sort((a, b) => a.d.localeCompare(b.d)).map(x => ({ ...x, total: money(x.total) })),
//       byCategory: [...catMap.values()].sort((a, b) => b.total - a.total).map(x => ({ ...x, total: money(x.total) })),
//       booths: { active, inactive }, employees,
//     };
//   }

//   function tenantRouter(mid: (req: any) => string) {
//     const r = Router({ mergeParams: true });
//     r.get('/dashboard', ah(async (req, res) => {
//       const [f, t] = dateRange(req); const id = mid(req); const s = await stats(id, f, t);
//       const now = Date.now() + 5.5 * 3600e3;
//       const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
//       const todayStart = new Date(dayStart.getTime() - 5.5 * 3600e3);
//       const yesterdayStart = new Date(todayStart.getTime() - 86400e3);
//       const life = await Transaction.find({ merchant_id: id, status: 'SUCCESS' }).select('amount created_at').lean();
//       const today = life.filter(x => new Date(x.created_at) >= todayStart).reduce((a, x) => a + Number(x.amount), 0);
//       const yesterday = life.filter(x => new Date(x.created_at) >= yesterdayStart && new Date(x.created_at) < todayStart).reduce((a, x) => a + Number(x.amount), 0);
//       res.json({ ...s, today: money(today), yesterday: money(yesterday), lifetime: money(life.reduce((a, x) => a + Number(x.amount), 0)), vehiclesLifetime: life.length });
//     }));
//     r.get('/booths', ah(async (req, res) => {
//       const booths: any[] = await Booth.find({ merchant_id: mid(req) }).sort({ number: 1 }).lean();
//       const rows = await Promise.all(booths.map(async b => {
//         const tx = await Transaction.find({ booth_id: String(b._id) }).select('amount status created_at').lean();
//         return { ...plain(b), revenue: money(tx.filter(x => x.status === 'SUCCESS').reduce((a, x) => a + Number(x.amount), 0)),
//           vehicles: tx.filter(x => x.status === 'SUCCESS').length,
//           employees: await User.countDocuments({ booth_id: String(b._id), role: 'EMPLOYEE' }),
//           last_activity: tx.reduce((latest: Date | null, x) => !latest || new Date(x.created_at) > latest ? new Date(x.created_at) : latest, null) };
//       }));
//       res.json(rows);
//     }));
//     r.post('/booths', ah(async (req, res) => {
//       const b = z.object({ number: z.string().min(1).max(20), name: z.string().min(2).max(80), location: z.string().max(200).optional() }).parse(req.body);
//       try {
//         const row = plain(await Booth.create({ merchant_id: mid(req), number: b.number, name: b.name, location: b.location || null }));
//         await audit(req.user.id, mid(req), 'booth.create', row); res.status(201).json(row);
//       } catch (e: any) { if (e.code === 11000) throw new HttpError(409, 'A booth with this number already exists'); throw e; }
//     }));
//     r.patch('/booths/:id', ah(async (req, res) => {
//       const b = z.object({ number: z.string().min(1).max(20).optional(), name: z.string().min(2).max(80).optional(), location: z.string().max(200).optional(), status: z.enum(['ACTIVE', 'DEACTIVATED']).optional() }).parse(req.body);
//       const row = await Booth.findOneAndUpdate({ _id: req.params.id, merchant_id: mid(req) }, { $set: b }, { returnDocument: 'after' });
//       if (!row) throw new HttpError(404, 'Booth not found');
//       await audit(req.user.id, mid(req), 'booth.update', { id: row.id, ...b }); res.json(plain(row));
//     }));
//     r.get('/employees', ah(async (req, res) => {
//       const users: any[] = await User.find({ role: 'EMPLOYEE', merchant_id: mid(req) }).sort({ created_at: -1 }).lean();
//       const rows = await Promise.all(users.map(async u => {
//         const booth: any = u.booth_id ? await Booth.findById(u.booth_id).lean() : null;
//         const tx = await Transaction.find({ employee_id: String(u._id), status: 'SUCCESS' }).select('amount').lean();
//         return { id: String(u._id), name: u.name, username: u.username, mobile: u.mobile, email: u.email,
//           status: u.status, booth_id: u.booth_id, created_at: u.created_at, booth_number: booth?.number,
//           booth_name: booth?.name, collected: money(tx.reduce((a, x) => a + Number(x.amount), 0)), vehicles: tx.length };
//       }));
//       res.json(rows);
//     }));
//     const boothOk = async (id: string | null | undefined, m: string) => {
//       if (id && !(await Booth.exists({ _id: id, merchant_id: m }))) throw new HttpError(400, 'Selected booth does not belong to this merchant');
//     };
//     r.post('/employees', ah(async (req, res) => {
//       const b = z.object({ name: z.string().min(2).max(80), mobile: z.string().regex(/^[0-9]{10}$/, 'Mobile must be 10 digits'), email: z.string().email().optional().or(z.literal('')), username: z.string().min(4).max(40).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(8).max(100), boothId: z.string().uuid() }).parse(req.body);
//       await boothOk(b.boothId, mid(req));
//       try {
//      const row: any = await User.create({
//   role: 'EMPLOYEE',
//   access_profile: 'TOLLER',
//   permissions: [...ACCESS.TOLLER],
//   merchant_id: mid(req),
//   booth_id: b.boothId,
//   name: b.name,
//   username: b.username,
//   email: b.email || null,
//   mobile: b.mobile,
//   password_hash: bcrypt.hashSync(b.password, 12)
// });
//         const out = { id: row.id, name: row.name, username: row.username };
//         await audit(req.user.id, mid(req), 'employee.create', out); res.status(201).json(out);
//       } catch (e: any) { if (e.code === 11000) throw new HttpError(409, 'This username is already taken'); throw e; }
//     }));
//     r.patch('/employees/:id', ah(async (req, res) => {
//       const b = z.object({ name: z.string().min(2).optional(), mobile: z.string().regex(/^[0-9]{10}$/).optional(), email: z.string().email().optional(), boothId: z.string().uuid().optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).parse(req.body);
//       await boothOk(b.boothId, mid(req));
//       const set: any = {};
//       if (b.name !== undefined) set.name = b.name;
//       if (b.mobile !== undefined) set.mobile = b.mobile;
//       if (b.email !== undefined) set.email = b.email;
//       if (b.boothId !== undefined) set.booth_id = b.boothId;
//       if (b.status !== undefined) set.status = b.status;
//       const update: any = { $set: set }; if (b.status === 'INACTIVE') update.$inc = { token_version: 1 };
//       const row: any = await User.findOneAndUpdate({ _id: req.params.id, merchant_id: mid(req), role: 'EMPLOYEE' }, update, { returnDocument: 'after' });
//       if (!row) throw new HttpError(404, 'Employee not found');
//       const out = { id: row.id, name: row.name, status: row.status };
//       await audit(req.user.id, mid(req), 'employee.update', { id: row.id, ...b }); res.json(out);
//     }));
//     r.post('/employees/:id/reset-password', ah(async (req, res) => {
//       const b = z.object({ password: z.string().min(8).max(100) }).parse(req.body);
//       const row = await User.findOneAndUpdate({ _id: req.params.id, merchant_id: mid(req), role: 'EMPLOYEE' }, { $set: { password_hash: bcrypt.hashSync(b.password, 12) }, $inc: { token_version: 1 } }, { returnDocument: 'after' });
//       if (!row) throw new HttpError(404, 'Employee not found');
//       await audit(req.user.id, mid(req), 'employee.reset_password', { id: row.id }); res.json({ ok: true });
//     }));

//     const buildTxnFilter = (req: Request) => {
//       const [f, t] = dateRange(req);
//       const filter: any = { merchant_id: mid(req), created_at: { $gte: f, $lt: t } };
//       for (const [q, field] of [['boothId', 'booth_id'], ['employeeId', 'employee_id'], ['category', 'category'], ['method', 'method'], ['status', 'status']]) {
//         if (req.query[q]) filter[field] = String(req.query[q]);
//       }
//       if (req.query.search) filter.vehicle_no = { $regex: String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
//       return filter;
//     };
//     const enrichTx = async (x: any) => {
//       const [booth, employee] = await Promise.all([Booth.findById(x.booth_id).lean(), User.findById(x.employee_id).lean()]);
//       return { id: String(x._id), txn_no: x.txn_no, vehicle_no: x.vehicle_no, category: x.category, scanner: x.scanner,
//         amount: money(x.amount), method: x.method, status: x.status, reference: x.reference, created_at: x.created_at,
//         booth_number: booth?.number, employee_name: employee?.name };
//     };
//     r.get('/transactions', ah(async (req, res) => {
//       const filter = buildTxnFilter(req);
//       const size = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));
//       const page = Math.max(1, Number(req.query.page) || 1);
//       const [all, docs] = await Promise.all([
//         Transaction.find(filter).select('amount method status').lean(),
//         Transaction.find(filter).sort({ created_at: -1 }).skip((page - 1) * size).limit(size).lean(),
//       ]);
//       res.json({ rows: await Promise.all(docs.map(enrichTx)), total: all.length, summary: { n: all.length, ...sumTransactions(all) }, page, pageSize: size });
//     }));
//     r.get('/transactions/export.csv', ah(async (req, res) => {
//       const docs = await Transaction.find(buildTxnFilter(req)).sort({ created_at: -1 }).limit(50000).lean();
//       const rows = await Promise.all(docs.map(enrichTx));
//       const esc = (v: any) => { let s = v instanceof Date ? v.toISOString() : String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
//       const head = ['Txn No', 'Time (UTC)', 'Booth', 'Employee', 'Vehicle', 'Category', 'Scanner', 'Method', 'Status', 'Reference', 'Amount'];
//       const body = rows.map(x => [x.txn_no, x.created_at, x.booth_number, x.employee_name, x.vehicle_no, x.category, x.scanner, x.method, x.status, x.reference, x.amount].map(esc).join(','));
//       res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', 'attachment; filename="transactions.csv"');
//       res.send([head.join(','), ...body].join('\n'));
//     }));
//     r.get('/rates', ah(async (req, res) => res.json((await TollRate.find({ merchant_id: mid(req) }).sort({ amount: 1 }).select('category amount').lean()).map(x => ({ category: x.category, amount: money(x.amount) })))));
//     r.put('/rates', ah(async (req, res) => {
//       const b = z.object({ category: z.string().min(1), amount: z.coerce.number().min(0).max(100000) }).parse(req.body);
//       const row = await TollRate.findOneAndUpdate({ merchant_id: mid(req), category: b.category }, { $set: { amount: b.amount } }, { upsert: true, returnDocument: 'after' });
//       await audit(req.user.id, mid(req), 'rate.update', b); res.json(plain(row));
//     }));
//     r.get('/subscription', ah(async (req, res) => res.json(await subscriptionFor(mid(req)))));
//     r.use(enterpriseRouter(mid));
//     r.use(enterpriseEmployeeAccessRouter(mid));
//     r.use(enterpriseMerchantReportsRouter(mid));
//     r.use(enterpriseMonitoringRouter(mid));
//     return r;
//   }

//   api.use('/admin/merchants/:id', auth, roles('SUPER_ADMIN'), slipRoutes(req => req.params.id));
//   api.use('/merchant', auth, roles('MERCHANT'), slipRoutes(req => req.user.merchant_id));
//   api.use('/merchant', auth, roles('MERCHANT'), tenantRouter(req => req.user.merchant_id));
//   const admin = Router(); api.use('/admin', auth, roles('SUPER_ADMIN', 'ADMIN'), admin);
//   admin.use('/enterprise', enterpriseAdminRouter());
//   admin.use('/enterprise/access', roles('SUPER_ADMIN'), enterpriseRolesRouter());
//   admin.use('/enterprise/reports', perm('reports.view', 'revenue.view'), enterpriseReportsRouter());
//   admin.get('/dashboard', perm('revenue.view'), ah(async (req, res) => {
//     const [f, t] = dateRange(req); const s = await stats(null, f, t);
//     const merchantsRaw: any[] = await Merchant.find({ deleted_at: null }).lean();
//     const subs: any[] = await Subscription.find({ merchant_id: { $in: merchantsRaw.map(m => String(m._id)) } }).lean();
//     const subMap = new Map(subs.map(x => [x.merchant_id, x]));
//     const merchants = { total: merchantsRaw.length, active: 0, expired: 0 };
//     for (const m of merchantsRaw) {
//       const st = subscriptionStatus(subMap.get(String(m._id)));
//       if (m.status === 'ACTIVE' && ['ACTIVE', 'EXPIRING_SOON'].includes(st)) merchants.active++;
//       if (st === 'EXPIRED') merchants.expired++;
//     }
//     const tx = await Transaction.find({ created_at: { $gte: f, $lt: t } }).lean();
//     const table = await Promise.all(merchantsRaw.map(async m => {
//       const own = tx.filter(x => x.merchant_id === String(m._id));
//       const sums = sumTransactions(own);
//       const booths = await Booth.find({ merchant_id: String(m._id) }).lean();
//       return { id: String(m._id), business_name: m.business_name, subscription_status: subscriptionStatus(subMap.get(String(m._id))),
//         booths: booths.length, active_booths: booths.filter(x => x.status === 'ACTIVE').length,
//         vehicles: sums.ok, cash: sums.cash, online: sums.online, turnover: sums.total };
//     })).then(x => x.sort((a, b) => Number(b.turnover) - Number(a.turnover)));
//     res.json({ ...s, merchants, table });
//   }));
//   admin.get('/merchants', perm('merchants.view'), ah(async (_req, res) => {
//     const ms: any[] = await Merchant.find({ deleted_at: null }).sort({ created_at: -1 }).lean();
//     const rows = await Promise.all(ms.map(async m => {
//       const [s, u, booths, employees] = await Promise.all([
//         Subscription.findOne({ merchant_id: String(m._id) }).lean(),
//         User.findOne({ merchant_id: String(m._id), role: 'MERCHANT' }).lean(),
//         Booth.countDocuments({ merchant_id: String(m._id) }),
//         User.countDocuments({ merchant_id: String(m._id), role: 'EMPLOYEE' }),
//       ]);
//       return { ...plain(m), subscription_status: subscriptionStatus(s), expires_at: s?.expires_at ?? null, username: u?.username, booths, employees };
//     }));
//     res.json(rows);
//   }));
//   admin.post('/merchants', perm('merchants.manage'), ah(async (req, res) => {
//     const b = z.object({ businessName: z.string().min(2), contactPerson: z.string().min(2), mobile: z.string().regex(/^[0-9]{10}$/, 'Mobile must be 10 digits'), email: z.string().email().optional().or(z.literal('')), address: z.string().optional(), state: z.string().optional(), city: z.string().optional(), gst: z.string().max(15).optional(), username: z.string().min(4).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(8) }).parse(req.body);
//     try { const m = await createMerchantWithDefaults(b); await audit(req.user.id, m.id, 'merchant.create', { id: m.id }); res.status(201).json(m); }
//     catch (e: any) { if (e.code === 11000) throw new HttpError(409, 'This username is already taken'); throw e; }
//   }));
//   admin.patch('/merchants/:id', perm('merchants.manage'), ah(async (req, res) => {
//     const b = z.object({ businessName: z.string().min(2).optional(), contactPerson: z.string().optional(), mobile: z.string().regex(/^[0-9]{10}$/).optional(), email: z.string().email().optional(), address: z.string().optional(), state: z.string().optional(), city: z.string().optional(), gst: z.string().optional(), status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional() }).parse(req.body);
//     const set: any = {};
//     const map: any = { businessName: 'business_name', contactPerson: 'contact_person', mobile: 'mobile', email: 'email', address: 'address', state: 'state', city: 'city', gst: 'gst', status: 'status' };
//     for (const [k, v] of Object.entries(b)) set[map[k]] = v;
//     const row = await Merchant.findOneAndUpdate({ _id: req.params.id, deleted_at: null }, { $set: set }, { returnDocument: 'after' });
//     if (!row) throw new HttpError(404, 'Merchant not found');
//     await audit(req.user.id, row.id, 'merchant.update', b); res.json(plain(row));
//   }));
//   admin.delete('/merchants/:id', perm('merchants.manage'), ah(async (req, res) => {
//     const row: any = await Merchant.findOneAndUpdate({ _id: req.params.id, deleted_at: null }, { $set: { deleted_at: new Date(), status: 'DEACTIVATED' } }, { returnDocument: 'after' });
//     if (!row) throw new HttpError(404, 'Merchant not found');
//     await User.updateMany({ merchant_id: row.id }, { $set: { status: 'INACTIVE' }, $inc: { token_version: 1 } });
//     await audit(req.user.id, row.id, 'merchant.archive'); res.json({ ok: true });
//   }));
//   admin.post('/merchants/:id/reset-password', perm('merchants.manage'), ah(async (req, res) => {
//     const b = z.object({ password: z.string().min(8) }).parse(req.body);
//     const row = await User.findOneAndUpdate({ merchant_id: req.params.id, role: 'MERCHANT' }, { $set: { password_hash: bcrypt.hashSync(b.password, 12) }, $inc: { token_version: 1 } }, { returnDocument: 'after' });
//     if (!row) throw new HttpError(404, 'Merchant not found');
//     await audit(req.user.id, req.params.id, 'merchant.reset_password'); res.json({ ok: true });
//   }));
//   admin.get('/merchants/:id/logins', perm('merchants.view'), ah(async (req, res) => {
//     const users: any[] = await User.find({ merchant_id: req.params.id }).select('_id').lean();
//     const ids = users.map(x => String(x._id));
//     res.json((await LoginHistory.find({ user_id: { $in: ids } }).sort({ created_at: -1 }).limit(100).lean()).map(x => ({ username: x.username, success: x.success, ip: x.ip, created_at: x.created_at })));
//   }));
//   const asTenant = tenantRouter(req => req.params.mid);
//   admin.use('/merchants/:mid', mw(async (req: any) => {
//     if (!z.string().uuid().safeParse(req.params.mid).success) throw new HttpError(400, 'Invalid merchant id');
//     if (!(await Merchant.exists({ _id: req.params.mid, deleted_at: null }))) throw new HttpError(404, 'Merchant not found');
//     const need = req.method !== 'GET' ? ['merchants.manage', 'booths.manage', 'employees.manage'] : ['merchants.view'];
//     if (req.user.role !== 'SUPER_ADMIN' && !need.some((p: string) => (req.user.permissions || []).includes(p))) throw new HttpError(403, 'Your role does not include this permission');
//   }) as any, asTenant);

//   admin.get('/plans', perm('merchants.view', 'subscriptions.manage'), ah(async (_r, res) => res.json((await Plan.find().sort({ duration_days: 1 }).lean()).map(plain))));
//   admin.post('/plans', perm('subscriptions.manage'), ah(async (req, res) => {
//     const b = z.object({ name: z.string().min(2), price: z.coerce.number().min(0), durationDays: z.coerce.number().int().min(1) }).parse(req.body);
//     res.status(201).json(plain(await Plan.create({ name: b.name, price: b.price, duration_days: b.durationDays })));
//   }));
//   admin.get('/subscriptions', perm('merchants.view', 'subscriptions.manage'), ah(async (_r, res) => {
//     const ms: any[] = await Merchant.find({ deleted_at: null }).lean();
//     const rows = await Promise.all(ms.map(async m => {
//       const s: any = await Subscription.findOne({ merchant_id: String(m._id) }).lean();
//       const p: any = s ? await Plan.findById(s.plan_id).lean() : null;
//       return { merchant_id: String(m._id), business_name: m.business_name, plan: p?.name ?? null,
//         starts_at: s?.starts_at ?? null, expires_at: s?.expires_at ?? null, suspended: s?.suspended ?? false,
//         status: subscriptionStatus(s), server_time: new Date() };
//     }));
//     rows.sort((a, b) => (a.expires_at ? new Date(a.expires_at).getTime() : 0) - (b.expires_at ? new Date(b.expires_at).getTime() : 0));
//     res.json(rows);
//   }));
//   admin.get('/subscriptions/:mid/history', perm('merchants.view', 'subscriptions.manage'), ah(async (req, res) => {
//     const hs: any[] = await SubscriptionHistory.find({ merchant_id: req.params.mid }).sort({ created_at: -1 }).lean();
//     res.json(await Promise.all(hs.map(async h => {
//       const u: any = await User.findById(h.admin_id).lean();
//       return { ...plain(h), admin_name: u?.name };
//     })));
//   }));
//   admin.post('/subscriptions/:mid', perm('subscriptions.manage'), ah(async (req, res) => {
//     const b = z.object({ action: z.enum(['ASSIGN', 'RENEW', 'EXTEND', 'SUSPEND', 'REACTIVATE']), planId: z.string().uuid().optional(), startsAt: z.string().datetime().optional(), days: z.coerce.number().int().min(1).max(3650).optional() }).parse(req.body);
//     const merchantId = req.params.mid;
//     if (!(await Merchant.exists({ _id: merchantId, deleted_at: null }))) throw new HttpError(404, 'Merchant not found');
//     const prev: any = await Subscription.findOne({ merchant_id: merchantId }).lean();
//     let next: any;
//     if (b.action === 'ASSIGN' || b.action === 'RENEW') {
//       const planId = b.planId || prev?.plan_id; if (!planId) throw new HttpError(400, 'Choose a plan');
//       const plan: any = await Plan.findById(planId).lean(); if (!plan) throw new HttpError(400, 'Plan not found');
//       const start = b.startsAt ? new Date(b.startsAt) : (b.action === 'RENEW' && prev && new Date(prev.expires_at) > new Date() ? new Date(prev.expires_at) : new Date());
//       const days = b.days || plan.duration_days;
//       next = { plan_id: planId, starts_at: b.action === 'RENEW' && prev ? prev.starts_at : start, expires_at: new Date(start.getTime() + days * 86400e3), suspended: false };
//     } else {
//       if (!prev) throw new HttpError(400, 'This merchant has no subscription yet');
//       next = { plan_id: prev.plan_id, starts_at: prev.starts_at, expires_at: prev.expires_at, suspended: prev.suspended };
//       if (b.action === 'EXTEND') {
//         if (!b.days) throw new HttpError(400, 'Enter number of days');
//         const base = new Date(prev.expires_at) > new Date() ? new Date(prev.expires_at) : new Date();
//         next.expires_at = new Date(base.getTime() + b.days * 86400e3);
//       } else next.suspended = b.action === 'SUSPEND';
//     }
//     const saved = await Subscription.findOneAndUpdate({ merchant_id: merchantId }, { $set: { ...next, updated_at: new Date() } }, { upsert: true, returnDocument: 'after' });
//     await SubscriptionHistory.create({ merchant_id: merchantId, admin_id: req.user.id, action: b.action, previous: prev, new: next });
//     res.json(plain(saved));
//   }));

//   admin.get('/admins', roles('SUPER_ADMIN'), ah(async (_r, res) => {
//     const rows = await User.find({ role: { $in: ['SUPER_ADMIN', 'ADMIN'] } }).sort({ created_at: 1 }).lean();
//     res.json(rows.map(u => ({ id: String(u._id), name: u.name, username: u.username, email: u.email, title: u.title, role: u.role, permissions: u.permissions, status: u.status, created_at: u.created_at })));
//   }));
//   admin.get('/admins/presets', roles('SUPER_ADMIN'), (_r, res) => res.json(ROLE_PRESETS));
//   admin.post('/admins', roles('SUPER_ADMIN'), ah(async (req, res) => {
//     const b = z.object({ name: z.string().min(2), username: z.string().min(4).regex(/^[a-zA-Z0-9._-]+$/), email: z.string().email().optional(), password: z.string().min(8), title: z.string(), permissions: z.array(z.string()).optional() }).parse(req.body);
//     const perms = b.permissions ?? ROLE_PRESETS[b.title]; if (!perms) throw new HttpError(400, 'Unknown role');
//     try {
//       const u: any = await User.create({ role: 'ADMIN', title: b.title, permissions: perms, name: b.name, username: b.username, email: b.email || null, password_hash: bcrypt.hashSync(b.password, 12) });
//       res.status(201).json({ id: u.id, name: u.name, username: u.username, title: u.title, permissions: u.permissions });
//     } catch (e: any) { if (e.code === 11000) throw new HttpError(409, 'This username is already taken'); throw e; }
//   }));
//   admin.patch('/admins/:id', roles('SUPER_ADMIN'), ah(async (req, res) => {
//     const b = z.object({ title: z.string().optional(), permissions: z.array(z.string()).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), password: z.string().min(8).optional() }).parse(req.body);
//     const perms = b.permissions ?? (b.title ? ROLE_PRESETS[b.title] : undefined);
//     if (b.title && !perms) throw new HttpError(400, 'Unknown role');
//     const set: any = {}; if (b.title !== undefined) set.title = b.title; if (perms !== undefined) set.permissions = perms;
//     if (b.status !== undefined) set.status = b.status; if (b.password) set.password_hash = bcrypt.hashSync(b.password, 12);
//     const row: any = await User.findOneAndUpdate({ _id: req.params.id, role: 'ADMIN' }, { $set: set, $inc: { token_version: 1 } }, { returnDocument: 'after' });
//     if (!row) throw new HttpError(404, 'Administrator not found');
//     res.json({ id: row.id, name: row.name, title: row.title, permissions: row.permissions, status: row.status });
//   }));
//   admin.get('/admins/:id/logins', roles('SUPER_ADMIN'), ah(async (req, res) => {
//     res.json((await LoginHistory.find({ user_id: req.params.id }).sort({ created_at: -1 }).limit(100).lean()).map(x => ({ username: x.username, success: x.success, ip: x.ip, created_at: x.created_at })));
//   }));

//   const desk = Router(); api.use('/desk', auth, roles('EMPLOYEE'), desk);

//   // Enforce employee permissions at the desktop API boundary.
//   desk.use((req: any, _res: Response, next: NextFunction) => {
//     const method = req.method.toUpperCase();
//     const path = req.path;
//     const permissions: string[] = req.user?.permissions || [];

//     let required: string[] | null = null;

//     if (method === 'GET' && ['/shift/current', '/shift/history'].includes(path)) {
//       required = ['shifts.view.own', 'shifts.view'];
//     } else if (method === 'POST' && ['/shift/open', '/shift/close'].includes(path)) {
//       required = ['shifts.manage.own', 'shifts.manage'];
//     } else if (method === 'POST' && path === '/cash-handovers') {
//       required = ['handover.create'];
//     } else if (method === 'POST' && path === '/transactions') {
//       required = ['transactions.create'];
//     } else if (
//       method === 'GET' && path === '/transactions'
//     ) {
//       required = ['transactions.view.own', 'transactions.view'];
//     } else if (
//       method === 'POST' && /^\/transactions\/[^/]+\/reprint$/.test(path)
//     ) {
//       required = ['transactions.view.own', 'transactions.view'];
//     }

//     // /config is needed by every authenticated desktop employee.
//     if (required && !required.some(permission => permissions.includes(permission))) {
//       return next(new HttpError(403, 'Your employee profile does not allow this desktop action'));
//     }

//     next();
//   });

//   // Employee shift and attendance self-service
//   desk.get('/shift/current', ah(async (req, res) => {
//     const u = req.user;
//     const shift = await Shift.findOne({
//       merchant_id: u.merchant_id,
//       employee_id: u.id,
//       booth_id: u.booth_id,
//       status: 'OPEN',
//     }).sort({ started_at: -1 }).lean();

//     res.json(shift || null);
//   }));

//   desk.post('/shift/open', ah(async (req, res) => {
//     const u = req.user;
//     const body = z.object({
//       openingCash: z.coerce.number().min(0).default(0),
//       shiftCode: z.string().trim().min(1).max(40).default('REGULAR'),
//       deviceId: z.string().max(150).optional(),
//       idempotencyKey: z.string().min(8).max(150),
//     }).parse(req.body);

//     const replay = await Shift.findOne({
//       merchant_id: u.merchant_id,
//       employee_id: u.id,
//       idempotency_key: body.idempotencyKey,
//     });
//     if (replay) return res.json(replay);

//     const booth = await Booth.findOne({
//       _id: u.booth_id,
//       status: 'ACTIVE',
//     }).lean();

//     if (!booth) throw new HttpError(403, 'Assigned booth is inactive');

//     const existing = await Shift.findOne({
//       merchant_id: u.merchant_id,
//       employee_id: u.id,
//       booth_id: u.booth_id,
//       status: 'OPEN',
//     });

//     if (existing) throw new HttpError(409, 'You already have an open shift');

//     const row = await Shift.create({
//       merchant_id: u.merchant_id,
//       booth_id: u.booth_id,
//       employee_id: u.id,
//       shift_code: body.shiftCode,
//       idempotency_key: body.idempotencyKey,
//       opening_cash: body.openingCash,
//       status: 'OPEN',
//       started_at: new Date(),
//       notes: '',
//     });

//     await Attendance.updateOne(
//       {
//         merchant_id: u.merchant_id,
//         employee_id: u.id,
//         shift_id: String(row._id),
//         event: 'CHECK_IN',
//       },
//       {
//         $setOnInsert: {
//           merchant_id: u.merchant_id,
//           booth_id: u.booth_id,
//           employee_id: u.id,
//           shift_id: String(row._id),
//           event: 'CHECK_IN',
//           event_at: new Date(),
//           device_id: body.deviceId || '',
//         },
//       },
//       { upsert: true }
//     );

//     res.status(201).json(row);
//   }));

//   desk.post('/shift/close', ah(async (req, res) => {
//     const u = req.user;
//     const body = z.object({
//       shiftId: z.string().optional(),
//       closingCash: z.coerce.number().min(0),
//       notes: z.string().max(500).optional(),
//     }).parse(req.body);

//     const shiftQuery: any = {
//       merchant_id: u.merchant_id,
//       employee_id: u.id,
//       booth_id: u.booth_id,
//     };
//     if (body.shiftId) shiftQuery._id = body.shiftId;
//     else shiftQuery.status = 'OPEN';

//     const shift: any = await Shift.findOne(shiftQuery);
//     if (!shift) throw new HttpError(404, 'Shift not found for this employee');

//     if (shift.status === 'CLOSED') {
//       return res.json({
//         shift,
//         reconciliation: {
//           openingCash: Number(shift.opening_cash || 0),
//           cashCollected: Number(shift.collected_cash || 0),
//           expectedCash: Number(shift.expected_cash || 0),
//           actualCash: Number(shift.closing_cash || 0),
//           difference: Number(shift.cash_difference || 0),
//         },
//       });
//     }
//     if (shift.status !== 'OPEN') throw new HttpError(409, 'Shift cannot be closed');

//     const cash = await Transaction.find({
//       merchant_id: u.merchant_id,
//       employee_id: u.id,
//       booth_id: u.booth_id,
//       method: 'CASH',
//       status: 'SUCCESS',
//       created_at: { $gte: shift.started_at, $lte: new Date() },
//     }).select('amount').lean();

//     const collected = cash.reduce(
//       (sum: number, tx: any) => sum + Number(tx.amount || 0), 0
//     );

//     // Accepted handovers have already left the toller's physical cash.
//     const acceptedHandovers = await CashHandover.find({
//       merchant_id: u.merchant_id,
//       shift_id: String(shift._id),
//       from_employee_id: u.id,
//       status: 'ACCEPTED',
//     }).select('amount').lean();

//     const handedOver = acceptedHandovers.reduce(
//       (sum: number, item: any) => sum + Number(item.amount || 0), 0
//     );

//     const expected = Number(shift.opening_cash || 0) + collected - handedOver;
//     const difference = body.closingCash - expected;
//     const closedAt = new Date();

//     // Atomic compare-and-set prevents concurrent duplicate shift closing.
//     const savedShift: any = await Shift.findOneAndUpdate(
//       {
//         _id: shift._id,
//         merchant_id: u.merchant_id,
//         employee_id: u.id,
//         booth_id: u.booth_id,
//         status: 'OPEN',
//       },
//       {
//         $set: {
//           collected_cash: collected,
//           expected_cash: expected,
//           closing_cash: body.closingCash,
//           cash_difference: difference,
//           ended_at: closedAt,
//           status: 'CLOSED',
//           closed_by: u.id,
//           notes: body.notes || '',
//         },
//       },
//       { new: true }
//     );

//     if (!savedShift) {
//       const replay: any = await Shift.findOne({
//         _id: shift._id,
//         merchant_id: u.merchant_id,
//         employee_id: u.id,
//         booth_id: u.booth_id,
//         status: 'CLOSED',
//       }).lean();

//       if (replay) {
//         return res.json({
//           shift: replay,
//           reconciliation: {
//             openingCash: Number(replay.opening_cash || 0),
//             cashCollected: Number(replay.collected_cash || 0),
//             acceptedHandovers: handedOver,
//             expectedCash: Number(replay.expected_cash || 0),
//             actualCash: Number(replay.closing_cash || 0),
//             difference: Number(replay.cash_difference || 0),
//           },
//         });
//       }

//       throw new HttpError(409, 'Shift is already being closed or is no longer open');
//     }

//     Object.assign(shift, savedShift.toObject());

//     await Attendance.updateOne(
//       {
//         merchant_id: u.merchant_id,
//         employee_id: u.id,
//         shift_id: String(shift._id),
//         event: 'CHECK_OUT',
//       },
//       {
//         $setOnInsert: {
//           merchant_id: u.merchant_id,
//           booth_id: u.booth_id,
//           employee_id: u.id,
//           shift_id: String(shift._id),
//           event: 'CHECK_OUT',
//           event_at: new Date(),
//         },
//       },
//       { upsert: true }
//     );

//     if (Math.abs(difference) > 0.009) {
//       await EnterpriseAlert.create({
//         merchant_id: u.merchant_id,
//         type: 'CASH_MISMATCH',
//         severity: 'WARNING',
//         title: 'Shift cash mismatch',
//         message: `Employee ${u.name} shift cash difference: ${difference}`,
//         target_type: 'shift',
//         target_id: String(shift._id),
//         metadata: {
//           employee_id: u.id,
//           expected_cash: expected,
//           actual_cash: body.closingCash,
//           difference,
//         },
//       });
//     }

//     res.json({
//       shift,
//       reconciliation: {
//         openingCash: Number(shift.opening_cash || 0),
//         cashCollected: collected,
//         acceptedHandovers: handedOver,
//         expectedCash: expected,
//         actualCash: body.closingCash,
//         difference,
//       },
//     });
//   }));

//   // Windows desktop cash handover.
//   // Desktop creates PENDING handovers only. Merchant approval is separate.
//   desk.post('/cash-handovers', ah(async (req, res) => {
//     const u = req.user;

//     const body = z.object({
//       shiftId: z.string().min(1),
//       amount: z.coerce.number().positive(),
//       idempotencyKey: z.string().min(8).max(150),
//       toEmployeeId: z.string().optional(),
//       notes: z.string().max(500).optional(),
//     }).parse(req.body);

//     const existingHandover = await CashHandover.findOne({
//       merchant_id: u.merchant_id,
//       idempotency_key: body.idempotencyKey,
//     });
//     if (existingHandover) {
//       if (existingHandover.from_employee_id !== u.id) {
//         throw new HttpError(409, 'Handover idempotency key already belongs to another employee');
//       }
//       return res.json(existingHandover);
//     }

//     const shift = await Shift.findOne({
//       _id: body.shiftId,
//       merchant_id: u.merchant_id,
//       employee_id: u.id,
//       status: 'OPEN',
//     }).lean();

// if (!shift) {
//   throw new HttpError(404, 'Open shift not found for this employee');
// }

//     const receiverId = String(body.toEmployeeId || '').trim();
//     if (receiverId) {
//       const receiver = await User.findOne({
//         _id: receiverId,
//         merchant_id: u.merchant_id,
//         role: 'EMPLOYEE',
//         status: 'ACTIVE',
//       }).lean();

// if (!receiver) {
//   throw new HttpError(400, 'Receiver must be an active employee of this merchant');
// }
//     }

//     const row = await CashHandover.findOneAndUpdate(
//       {
//         merchant_id: u.merchant_id,
//         idempotency_key: body.idempotencyKey,
//       },
//       {
//         $setOnInsert: {
//           merchant_id: u.merchant_id,
//           booth_id: shift.booth_id,
//           shift_id: String(shift._id),
//           idempotency_key: body.idempotencyKey,
//           from_employee_id: u.id,
//           to_employee_id: receiverId,
//           amount: body.amount,
//           notes: body.notes || '',
//           status: 'PENDING',
//         },
//       },
//       { new: true, upsert: true, setDefaultsOnInsert: true }
//     );

//     if (row.from_employee_id !== u.id) {
//       throw new HttpError(409, 'Handover idempotency key already belongs to another employee');
//     }

//     res.status(201).json(row);
//   }));

//   // Windows desktop heartbeat: printer and offline queue health
//   desk.post('/heartbeat', ah(async (req, res) => {
//     const u = req.user;
//     const body = z.object({
//       deviceId: z.string().max(150).optional(),
//       printerConnected: z.boolean().default(false),
//       pendingSync: z.coerce.number().int().min(0).max(100000).default(0),
//       appVersion: z.string().max(40).optional(),
//     }).parse(req.body);

//     const now = new Date();

//     const presence = await DevicePresence.findOneAndUpdate(
//       {
//         merchant_id: u.merchant_id,
//         employee_id: u.id,
//         booth_id: u.booth_id,
//       },
//       {
//         $set: {
//           device_id: body.deviceId || '',
//           online: true,
//           printer_connected: body.printerConnected,
//           pending_sync: body.pendingSync,
//           last_seen: now,
//           app_version: body.appVersion || '',
//           ip: req.ip || '',
//         },
//       },
//       { upsert: true, new: true, setDefaultsOnInsert: true },
//     );

//     if (!body.printerConnected) {
//       await EnterpriseAlert.updateOne(
//         {
//           merchant_id: u.merchant_id,
//           type: 'PRINTER_DISCONNECTED',
//           target_type: 'employee',
//           target_id: u.id,
//           is_resolved: false,
//         },
//         {
//           $setOnInsert: {
//             title: 'Printer disconnected',
//             message: `Printer disconnected at booth ${u.booth_id}`,
//             severity: 'WARNING',
//           },
//         },
//         { upsert: true },
//       );
//     } else {
//       await EnterpriseAlert.updateMany(
//         {
//           merchant_id: u.merchant_id,
//           type: 'PRINTER_DISCONNECTED',
//           target_type: 'employee',
//           target_id: u.id,
//           is_resolved: false,
//         },
//         { $set: { is_resolved: true, resolved_at: now, resolved_by: u.id } },
//       );
//     }

//     if (body.pendingSync > 0) {
//       await EnterpriseAlert.updateOne(
//         {
//           merchant_id: u.merchant_id,
//           type: 'PENDING_SYNC',
//           target_type: 'employee',
//           target_id: u.id,
//           is_resolved: false,
//         },
//         {
//           $set: {
//             title: 'Offline transactions pending sync',
//             message: `${body.pendingSync} transaction(s) are waiting to sync`,
//             severity: 'WARNING',
//           },
//         },
//         { upsert: true },
//       );
//     } else {
//       await EnterpriseAlert.updateMany(
//         {
//           merchant_id: u.merchant_id,
//           type: 'PENDING_SYNC',
//           target_type: 'employee',
//           target_id: u.id,
//           is_resolved: false,
//         },
//         { $set: { is_resolved: true, resolved_at: now, resolved_by: u.id } },
//       );
//     }

//     res.json({ ok: true, serverTime: now, presence });
//   }));

//   desk.get('/shift/history', ah(async (req, res) => {
//     const u = req.user;
//     const rows = await Shift.find({
//       merchant_id: u.merchant_id,
//       employee_id: u.id,
//       booth_id: u.booth_id,
//     }).sort({ started_at: -1 }).limit(100).lean();

//     res.json(rows);
//   }));

//   const subState = (merchantId: string) => Subscription.findOne({ merchant_id: merchantId }).lean().then(s => ({
//     status: subscriptionStatus(s), expires_at: s?.expires_at ?? null, server_time: new Date(),
//   }));
//   desk.get('/config', ah(async (req, res) => {
//     const u = req.user; const [sub, booth, categories, scanners] = await Promise.all([
//       subState(u.merchant_id), Booth.findById(u.booth_id).select('number name location status').lean(),
//       TollRate.find({ merchant_id: u.merchant_id }).sort({ amount: 1 }).select('category amount scanner_image').lean(),
//       ScannerConfig.find({ merchant_id: u.merchant_id, active: true }).sort({ name: 1 }).select('name kind').lean(),
//     ]);
//     res.json({ employee: { id: u.id, name: u.name }, merchantName: u.business_name,
//       booth: booth ? { id: String(booth._id), number: booth.number, name: booth.name, location: booth.location, status: booth.status } : null,
//       categories: categories.map(x => ({ category: x.category, amount: money(x.amount), scanner_image: x.scanner_image })),
//       slip: await SlipConfig.findOne({ merchant_id: u.merchant_id, booth_id: u.booth_id }).lean(),
//       scanners, subscription: sub, plateRegex: PLATE.source });
//   }));
//   desk.post('/transactions', ah(async (req, res) => {
//     const b = z.object({
//       vehicleNo: z.string()
//         .transform(s => s.toUpperCase().replace(/\s+/g, ''))
//         .refine(s => PLATE.test(s), 'Enter a valid vehicle number, e.g. MP09AB1234'),

//       category: z.string().trim().min(1),
//       scanner: z.string().trim().min(1),
//       method: z.enum(['CASH', 'ONLINE']),
//       status: z.enum(['SUCCESS', 'FAILED']),

//       reference: z.string().trim().min(1).max(80).optional(),

//       idempotencyKey: z.string().min(8).max(80),
//       confirmRepeat: z.boolean().optional(),
//       custom_amount: z.number().positive().max(100000).optional(),
//       journey: z.enum(['Single Journey', 'Double Journey']).default('Single Journey'),
//       ticket_no: z.string().regex(/^\d{6}$/).optional(),
//     }).parse(req.body);

//     const u = req.user;

//     const existing: any = await Transaction.findOne({
//       idempotency_key: b.idempotencyKey,
//     }).lean();

//     if (existing) {
//       if (existing.employee_id !== u.id) {
//         throw new HttpError(409, 'Idempotency key already used');
//       }

//       return res.status(200).json(
//         await receiptOf(String(existing._id), u.id)
//       );
//     }

//     const sub = await subState(u.merchant_id);

//     if (!['ACTIVE', 'EXPIRING_SOON'].includes(sub.status)) {
//       throw new HttpError(
//         403,
//         'SUBSCRIPTION EXPIRED. Collections are blocked. Contact your merchant.',
//         'SUBSCRIPTION_EXPIRED'
//       );
//     }

//     const booth: any = await Booth.findById(u.booth_id).lean();

//     if (!booth || booth.status !== 'ACTIVE') {
//       throw new HttpError(
//         403,
//         'This toll booth is deactivated.',
//         'BOOTH_INACTIVE'
//       );
//     }

//     const rate: any = await TollRate.findOne({
//       merchant_id: u.merchant_id,
//       category: b.category,
//     }).lean();

//     if (!rate) {
//       throw new HttpError(400, 'Unknown vehicle category');
//     }

//     const scannerExists = await ScannerConfig.exists({
//       merchant_id: u.merchant_id,
//       name: b.scanner,
//       active: true,
//     });

//     if (!scannerExists) {
//       throw new HttpError(400, 'Unknown scanner option');
//     }

//     if (
//       b.status === 'SUCCESS' &&
//       !b.confirmRepeat &&
//       await Transaction.exists({
//         booth_id: u.booth_id,
//         vehicle_no: b.vehicleNo,
//         status: 'SUCCESS',
//         created_at: {
//           $gt: new Date(Date.now() - 120000),
//         },
//       })
//     ) {
//       throw new HttpError(
//         409,
//         `${b.vehicleNo} was already collected in the last 2 minutes. Confirm to collect again.`,
//         'DUPLICATE_RECENT'
//       );
//     }

//     try {
//       const currentSlip: any = await SlipConfig.findOne({
//         merchant_id: u.merchant_id,
//         booth_id: u.booth_id,
//       }).lean();

//       const row: any = await Transaction.create({
//         txn_no: await nextTransactionNumber(),
//         merchant_id: u.merchant_id,
//         booth_id: u.booth_id,
//         employee_id: u.id,

//         vehicle_no: b.vehicleNo,
//         category: b.category,
//         scanner: b.scanner,
//         amount: b.method === 'CASH' && b.custom_amount ? b.custom_amount : rate.amount,
//         journey: b.journey,
//         ticket_no: b.ticket_no || String(Math.floor(100000 + Math.random() * 900000)),

//         method: b.method,
//         status: b.status,
//         reference: b.reference || null,

//         idempotency_key: b.idempotencyKey,

//         // Save booth receipt configuration permanently with transaction.
//         slip_snapshot: currentSlip ? { ...currentSlip } : null,
//       });

//       return res.status(201).json(
//         await receiptOf(row.id, u.id)
//       );

//     } catch (e: any) {
//       if (e.code === 11000) {
//         const replay: any = await Transaction.findOne({
//           idempotency_key: b.idempotencyKey,
//         }).lean();

//         if (replay?.employee_id === u.id) {
//           return res.status(200).json(
//             await receiptOf(String(replay._id), u.id)
//           );
//         }

//         throw new HttpError(409, 'Idempotency key already used');
//       }

//       throw e;
//     }
//   }));

//   async function receiptOf(id: string, employeeId: string) {
//     const x: any = await Transaction.findOne({ _id: id, employee_id: employeeId }).lean();
//     if (!x) throw new HttpError(404, 'Transaction not found');
//     const [booth, merchant, employee] = await Promise.all([
//       Booth.findById(x.booth_id).lean(), Merchant.findById(x.merchant_id).lean(), User.findById(x.employee_id).lean(),
//     ]);
//     const slip = x.slip_snapshot || await SlipConfig.findOne({
//       merchant_id: x.merchant_id,
//       booth_id: x.booth_id,
//     }).lean();

//     return {
//       ...plain(x),
//       slip,
//       amount: money(x.amount),
//       booth_number: booth?.number,
//       booth_name: booth?.name,
//       merchant_name: merchant?.business_name,
//       employee_name: employee?.name,
//     };
//   }
//   desk.get('/transactions', ah(async (req, res) => {
//     const rows: any[] = await Transaction.find({ employee_id: req.user.id }).sort({ created_at: -1 }).limit(20).lean();
//     res.json(rows.map(x => ({ id: String(x._id), txn_no: x.txn_no, vehicle_no: x.vehicle_no, category: x.category,
//       amount: money(x.amount), method: x.method, status: x.status, created_at: x.created_at, print_count: x.print_count })));
//   }));
//   desk.post('/transactions/:id/reprint', ah(async (req, res) => {
//     const row: any = await Transaction.findOneAndUpdate(
//       { _id: req.params.id, employee_id: req.user.id, status: 'SUCCESS' },
//       { $inc: { print_count: 1 } }, { returnDocument: 'after' },
//     );
//     if (!row) throw new HttpError(404, 'Only successful transactions can be reprinted');
//     res.json(await receiptOf(row.id, req.user.id));
//   }));

//   app.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
//   app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
//     if (e instanceof ZodError) return res.status(400).json({ error: e.issues[0]?.message || 'Invalid input', fields: e.issues.map(i => ({ path: i.path.join('.'), message: i.message })) });
//     if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, code: e.code });
//     if (e?.code === 11000) return res.status(409).json({ error: 'A record with these details already exists' });
//     if (e?.name === 'CastError') return res.status(400).json({ error: 'Invalid identifier' });
//     console.error(e); res.status(500).json({ error: 'Something went wrong on the server' });
//   });
//   return app;
// }

// // Vercel Express entry point
// const app = buildApp();
// export default app;





















import { slipRoutes } from './slip.js';
import { SlipConfig } from './models.js';
import 'dotenv/config';
import express, { Request, Response, NextFunction, Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { z, ZodError } from 'zod';
import {
  Merchant, Booth, User, LoginHistory, Plan, Subscription,
  SubscriptionHistory, TollRate, ScannerConfig, Transaction, AuditLog,
} from './models.js';
import { connectDB, nextTransactionNumber } from './db.js';
import { createMerchantWithDefaults, ROLE_PRESETS, subscriptionStatus } from './logic.js';
import { enterpriseRouter } from './enterprise.routes.js';
import { enterpriseEmployeeAccessRouter, ACCESS } from './enterprise.employee-access.routes.js';
import { enterpriseMerchantReportsRouter } from './enterprise.merchant-reports.routes.js';
import { enterpriseAdminRouter } from './enterprise.admin.routes.js';
import { enterpriseReportsRouter } from './enterprise.reports.routes.js';
import { enterpriseRolesRouter } from './enterprise.roles.routes.js';
import { enterpriseMonitoringRouter } from './enterprise.monitoring.routes.js';
import { DevicePresence } from './enterprise.presence.js';
import { Shift, Attendance, CashHandover, EnterpriseAlert } from './enterprise.models.js';

const SECRET = process.env.JWT_SECRET || 'dev-only-secret';
if (process.env.NODE_ENV === 'production' && SECRET === 'dev-only-secret') {
  throw new Error('JWT_SECRET must be set in production');
}
const PLATE = /^([A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$/;
class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}
const ah = (fn: (req: any, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };
const mw = (fn: (req: any, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => { void fn(req, res).then(() => next(), next); };
const plain = (v: any): any => {
  if (v == null) return v;
  if (Array.isArray(v)) return v.map(plain);
  const o = typeof v.toObject === 'function' ? v.toObject() : { ...v };
  if (o._id !== undefined) { o.id = String(o._id); delete o._id; }
  delete o.__v;
  return o;
};
const money = (v: any) => Number(v || 0).toFixed(2);
const sumTransactions = (rows: any[]) => {
  const success = rows.filter(x => x.status === 'SUCCESS');
  return {
    ok: success.length,
    failed: rows.filter(x => x.status === 'FAILED').length,
    total: money(success.reduce((a, x) => a + Number(x.amount || 0), 0)),
    cash: money(success.filter(x => x.method === 'CASH').reduce((a, x) => a + Number(x.amount || 0), 0)),
    online: money(success.filter(x => x.method === 'ONLINE').reduce((a, x) => a + Number(x.amount || 0), 0)),
  };
};
const cookieFor = (req: any): string => {
  const u = String(req.originalUrl);
  return u.includes('/api/v1/admin') ? 'tp_admin' :
    u.includes('/api/v1/merchant') ? 'tp_merchant' :
    req.query.app === 'admin' ? 'tp_admin' : 'tp_merchant';
};
const pub = (u: any) => ({
  id: u.id, name: u.name, username: u.username, role: u.role,
  title: u.title, permissions: u.permissions || [], merchantName: u.business_name,
});
const dateRange = (req: Request): [Date, Date] => {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const from = re.test(String(req.query.from)) ? String(req.query.from) : today;
  const to = re.test(String(req.query.to)) ? String(req.query.to) : from === today ? today : from;
  return [new Date(`${from}T00:00:00+05:30`), new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400e3)];
};
const subscriptionFor = async (merchantId: string) => {
  const s: any = await Subscription.findOne({ merchant_id: merchantId }).lean();
  const p: any = s ? await Plan.findById(s.plan_id).lean() : null;
  return {
    plan: p?.name ?? null, price: p?.price ?? null,
    starts_at: s?.starts_at ?? null, expires_at: s?.expires_at ?? null,
    suspended: s?.suspended ?? false,
    status: subscriptionStatus(s), server_time: new Date(),
  };
};
const audit = (actor: string | null, merchantId: string | null, action: string, detail: any = {}) =>
  AuditLog.create({ actor_id: actor, merchant_id: merchantId, action, detail });

export function buildApp() {
  const app = express();

  // Ensure MongoDB is connected before handling API requests.
  app.use((_req, _res, next) => {
    connectDB().then(() => next()).catch(next);
  });
  app.set('trust proxy', 1);
  const corsOptions: cors.CorsOptions = {
    origin: true, credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Idempotency-Key'],
    exposedHeaders: ['Content-Disposition'], optionsSuccessStatus: 204, maxAge: 86400,
  };
  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));
  app.use(helmet());
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const auth = mw(async (req: any) => {
    const token = req.cookies?.[cookieFor(req)] || (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!token) throw new HttpError(401, 'Please sign in');
    let p: any;
    try { p = jwt.verify(token, SECRET); } catch { throw new HttpError(401, 'Session expired, please sign in again'); }
    const u: any = await User.findById(p.sub).lean();
    if (!u || u.status !== 'ACTIVE' || u.token_version !== p.tv) throw new HttpError(401, 'Session no longer valid');
    if (u.merchant_id) {
      const m: any = await Merchant.findById(u.merchant_id).lean();
      if (!m || m.status !== 'ACTIVE' || m.deleted_at) {
        throw new HttpError(403, 'This merchant account is not active. Contact the platform administrator.', 'MERCHANT_INACTIVE');
      }
      u.business_name = m.business_name;
    }
    u.id = String(u._id); delete u._id;
    req.user = u;
  });
  const roles = (...r: string[]) => (req: any, _res: Response, next: NextFunction) =>
    r.includes(req.user.role) ? next() : next(new HttpError(403, 'You do not have access to this area'));
  const perm = (...p: string[]) => (req: any, _res: Response, next: NextFunction) =>
    req.user.role === 'SUPER_ADMIN' || p.some(x => (req.user.permissions || []).includes(x))
      ? next() : next(new HttpError(403, 'Your role does not include this permission'));
  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
  app.get('/health', (_q, r) => r.json({ ok: true }));
  const api = Router(); app.use('/api/v1', api);
  const APP_ROLES: Record<string, string[]> = {
    admin: ['SUPER_ADMIN', 'ADMIN'], merchant: ['MERCHANT'], desktop: ['EMPLOYEE'],
  };

  api.post('/auth/login', loginLimiter, ah(async (req, res) => {
    const b = z.object({ username: z.string().min(1), password: z.string().min(1), app: z.enum(['admin', 'merchant', 'desktop']) }).parse(req.body);
    const u: any = await User.findOne({ username: b.username.toLowerCase() }).lean();
    const ok = !!u && u.status === 'ACTIVE' && APP_ROLES[b.app].includes(u.role) && bcrypt.compareSync(b.password, u.password_hash);
    await LoginHistory.create({ user_id: u?._id ? String(u._id) : null, username: b.username, success: ok, ip: req.ip });
    if (!ok) throw new HttpError(401, 'Wrong username or password');
    let businessName;
    if (u.merchant_id) {
      const m: any = await Merchant.findById(u.merchant_id).lean();
      if (!m || m.status !== 'ACTIVE' || m.deleted_at) throw new HttpError(403, 'This merchant account is not active', 'MERCHANT_INACTIVE');
      businessName = m.business_name;
    }
    const user = { ...u, id: String(u._id), business_name: businessName }; delete user._id;
    const token = jwt.sign({ sub: user.id, tv: u.token_version }, SECRET, { expiresIn: b.app === 'desktop' ? '12h' : '8h' });
    if (b.app !== 'desktop') {
res.cookie(b.app === 'admin' ? 'tp_admin' : 'tp_merchant', token, {
  httpOnly: true,
  sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: 8 * 3600 * 1000,
});
      return res.json({ user: pub(user) });
    }
    res.json({ user: pub(user), token });
  }));
  api.post('/auth/logout', auth, ah(async (req, res) => {
    await User.updateOne({ _id: req.user.id }, { $inc: { token_version: 1 } });
    res.clearCookie(cookieFor(req), { domain: process.env.COOKIE_DOMAIN || undefined });
    res.json({ ok: true });
  }));
  api.get('/auth/me', auth, (req: any, res) => res.json({ user: pub(req.user) }));

  async function stats(merchantId: string | null, f: Date, t: Date) {
    const filter: any = { created_at: { $gte: f, $lt: t } };
    if (merchantId) filter.merchant_id = merchantId;
    const all = await Transaction.find(filter).select('amount method status created_at category').lean();
    const success = all.filter(x => x.status === 'SUCCESS');
    const dailyMap = new Map<string, { d: string; total: number; n: number }>();
    for (const x of success) {
      const d = new Date(new Date(x.created_at).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
      const v = dailyMap.get(d) || { d, total: 0, n: 0 }; v.total += Number(x.amount); v.n++; dailyMap.set(d, v);
    }
    const catMap = new Map<string, { category: string; n: number; total: number }>();
    for (const x of success) {
      const v = catMap.get(x.category) || { category: x.category, n: 0, total: 0 };
      v.n++; v.total += Number(x.amount); catMap.set(x.category, v);
    }
    const boothFilter: any = merchantId ? { merchant_id: merchantId } : {};
    const [active, inactive, employees] = await Promise.all([
      Booth.countDocuments({ ...boothFilter, status: 'ACTIVE' }),
      Booth.countDocuments({ ...boothFilter, status: { $ne: 'ACTIVE' } }),
      User.countDocuments({ role: 'EMPLOYEE', ...(merchantId ? { merchant_id: merchantId } : {}) }),
    ]);
    return {
      totals: sumTransactions(all),
      daily: [...dailyMap.values()].sort((a, b) => a.d.localeCompare(b.d)).map(x => ({ ...x, total: money(x.total) })),
      byCategory: [...catMap.values()].sort((a, b) => b.total - a.total).map(x => ({ ...x, total: money(x.total) })),
      booths: { active, inactive }, employees,
    };
  }

  function tenantRouter(mid: (req: any) => string) {
    const r = Router({ mergeParams: true });
    r.get('/dashboard', ah(async (req, res) => {
      const [f, t] = dateRange(req); const id = mid(req); const s = await stats(id, f, t);
      const now = Date.now() + 5.5 * 3600e3;
      const dayStart = new Date(now); dayStart.setUTCHours(0, 0, 0, 0);
      const todayStart = new Date(dayStart.getTime() - 5.5 * 3600e3);
      const yesterdayStart = new Date(todayStart.getTime() - 86400e3);
      const life = await Transaction.find({ merchant_id: id, status: 'SUCCESS' }).select('amount created_at').lean();
      const today = life.filter(x => new Date(x.created_at) >= todayStart).reduce((a, x) => a + Number(x.amount), 0);
      const yesterday = life.filter(x => new Date(x.created_at) >= yesterdayStart && new Date(x.created_at) < todayStart).reduce((a, x) => a + Number(x.amount), 0);
      res.json({ ...s, today: money(today), yesterday: money(yesterday), lifetime: money(life.reduce((a, x) => a + Number(x.amount), 0)), vehiclesLifetime: life.length });
    }));
    r.get('/booths', ah(async (req, res) => {
      const booths: any[] = await Booth.find({ merchant_id: mid(req) }).sort({ number: 1 }).lean();
      const rows = await Promise.all(booths.map(async b => {
        const tx = await Transaction.find({ booth_id: String(b._id) }).select('amount status created_at').lean();
        return { ...plain(b), revenue: money(tx.filter(x => x.status === 'SUCCESS').reduce((a, x) => a + Number(x.amount), 0)),
          vehicles: tx.filter(x => x.status === 'SUCCESS').length,
          employees: await User.countDocuments({ booth_id: String(b._id), role: 'EMPLOYEE' }),
          last_activity: tx.reduce((latest: Date | null, x) => !latest || new Date(x.created_at) > latest ? new Date(x.created_at) : latest, null) };
      }));
      res.json(rows);
    }));
    r.post('/booths', ah(async (req, res) => {
      const b = z.object({ number: z.string().min(1).max(20), name: z.string().min(2).max(80), location: z.string().max(200).optional() }).parse(req.body);
      try {
        const row = plain(await Booth.create({ merchant_id: mid(req), number: b.number, name: b.name, location: b.location || null }));
        await audit(req.user.id, mid(req), 'booth.create', row); res.status(201).json(row);
      } catch (e: any) { if (e.code === 11000) throw new HttpError(409, 'A booth with this number already exists'); throw e; }
    }));
    r.patch('/booths/:id', ah(async (req, res) => {
      const b = z.object({ number: z.string().min(1).max(20).optional(), name: z.string().min(2).max(80).optional(), location: z.string().max(200).optional(), status: z.enum(['ACTIVE', 'DEACTIVATED']).optional() }).parse(req.body);
      const row = await Booth.findOneAndUpdate({ _id: req.params.id, merchant_id: mid(req) }, { $set: b }, { returnDocument: 'after' });
      if (!row) throw new HttpError(404, 'Booth not found');
      await audit(req.user.id, mid(req), 'booth.update', { id: row.id, ...b }); res.json(plain(row));
    }));
    r.get('/employees', ah(async (req, res) => {
      const users: any[] = await User.find({ role: 'EMPLOYEE', merchant_id: mid(req) }).sort({ created_at: -1 }).lean();
      const rows = await Promise.all(users.map(async u => {
        const booth: any = u.booth_id ? await Booth.findById(u.booth_id).lean() : null;
        const tx = await Transaction.find({ employee_id: String(u._id), status: 'SUCCESS' }).select('amount').lean();
        return { id: String(u._id), name: u.name, username: u.username, mobile: u.mobile, email: u.email,
          status: u.status, booth_id: u.booth_id, created_at: u.created_at, booth_number: booth?.number,
          booth_name: booth?.name, collected: money(tx.reduce((a, x) => a + Number(x.amount), 0)), vehicles: tx.length };
      }));
      res.json(rows);
    }));
    const boothOk = async (id: string | null | undefined, m: string) => {
      if (id && !(await Booth.exists({ _id: id, merchant_id: m }))) throw new HttpError(400, 'Selected booth does not belong to this merchant');
    };
    r.post('/employees', ah(async (req, res) => {
      const b = z.object({ name: z.string().min(2).max(80), mobile: z.string().regex(/^[0-9]{10}$/, 'Mobile must be 10 digits'), email: z.string().email().optional().or(z.literal('')), username: z.string().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(3).max(100), boothId: z.string().uuid() }).parse(req.body);
      await boothOk(b.boothId, mid(req));
      try {
     const row: any = await User.create({
  role: 'EMPLOYEE',
  access_profile: 'TOLLER',
  permissions: [...ACCESS.TOLLER],
  merchant_id: mid(req),
  booth_id: b.boothId,
  name: b.name,
  username: b.username,
  email: b.email || null,
  mobile: b.mobile,
  password_hash: bcrypt.hashSync(b.password, 12)
});
        const out = { id: row.id, name: row.name, username: row.username };
        await audit(req.user.id, mid(req), 'employee.create', out); res.status(201).json(out);
      } catch (e: any) { if (e.code === 11000) throw new HttpError(409, 'This username is already taken'); throw e; }
    }));
    r.patch('/employees/:id', ah(async (req, res) => {
      const b = z.object({ name: z.string().min(2).optional(), mobile: z.string().regex(/^[0-9]{10}$/).optional(), email: z.string().email().optional(), boothId: z.string().uuid().optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).parse(req.body);
      await boothOk(b.boothId, mid(req));
      const set: any = {};
      if (b.name !== undefined) set.name = b.name;
      if (b.mobile !== undefined) set.mobile = b.mobile;
      if (b.email !== undefined) set.email = b.email;
      if (b.boothId !== undefined) set.booth_id = b.boothId;
      if (b.status !== undefined) set.status = b.status;
      const update: any = { $set: set }; if (b.status === 'INACTIVE') update.$inc = { token_version: 1 };
      const row: any = await User.findOneAndUpdate({ _id: req.params.id, merchant_id: mid(req), role: 'EMPLOYEE' }, update, { returnDocument: 'after' });
      if (!row) throw new HttpError(404, 'Employee not found');
      const out = { id: row.id, name: row.name, status: row.status };
      await audit(req.user.id, mid(req), 'employee.update', { id: row.id, ...b }); res.json(out);
    }));
    r.post('/employees/:id/reset-password', ah(async (req, res) => {
      const b = z.object({ password: z.string().min(3).max(100) }).parse(req.body);
      const row = await User.findOneAndUpdate({ _id: req.params.id, merchant_id: mid(req), role: 'EMPLOYEE' }, { $set: { password_hash: bcrypt.hashSync(b.password, 12) }, $inc: { token_version: 1 } }, { returnDocument: 'after' });
      if (!row) throw new HttpError(404, 'Employee not found');
      await audit(req.user.id, mid(req), 'employee.reset_password', { id: row.id }); res.json({ ok: true });
    }));

    const buildTxnFilter = (req: Request) => {
      const [f, t] = dateRange(req);
      const filter: any = { merchant_id: mid(req), created_at: { $gte: f, $lt: t } };
      for (const [q, field] of [['boothId', 'booth_id'], ['employeeId', 'employee_id'], ['category', 'category'], ['method', 'method'], ['status', 'status']]) {
        if (req.query[q]) filter[field] = String(req.query[q]);
      }
      if (req.query.search) filter.vehicle_no = { $regex: String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      return filter;
    };
    const enrichTx = async (x: any) => {
      const [booth, employee] = await Promise.all([Booth.findById(x.booth_id).lean(), User.findById(x.employee_id).lean()]);
      return { id: String(x._id), txn_no: x.txn_no, vehicle_no: x.vehicle_no, category: x.category, scanner: x.scanner,
        amount: money(x.amount), method: x.method, status: x.status, reference: x.reference, created_at: x.created_at,
        booth_number: booth?.number, employee_name: employee?.name };
    };
    r.get('/transactions', ah(async (req, res) => {
      const filter = buildTxnFilter(req);
      const size = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));
      const page = Math.max(1, Number(req.query.page) || 1);
      const [all, docs] = await Promise.all([
        Transaction.find(filter).select('amount method status').lean(),
        Transaction.find(filter).sort({ created_at: -1 }).skip((page - 1) * size).limit(size).lean(),
      ]);
      res.json({ rows: await Promise.all(docs.map(enrichTx)), total: all.length, summary: { n: all.length, ...sumTransactions(all) }, page, pageSize: size });
    }));
    r.get('/transactions/export.csv', ah(async (req, res) => {
      const docs = await Transaction.find(buildTxnFilter(req)).sort({ created_at: -1 }).limit(50000).lean();
      const rows = await Promise.all(docs.map(enrichTx));
      const esc = (v: any) => { let s = v instanceof Date ? v.toISOString() : String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
      const head = ['Txn No', 'Time (UTC)', 'Booth', 'Employee', 'Vehicle', 'Category', 'Scanner', 'Method', 'Status', 'Reference', 'Amount'];
      const body = rows.map(x => [x.txn_no, x.created_at, x.booth_number, x.employee_name, x.vehicle_no, x.category, x.scanner, x.method, x.status, x.reference, x.amount].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', 'attachment; filename="transactions.csv"');
      res.send([head.join(','), ...body].join('\n'));
    }));
    r.get('/rates', ah(async (req, res) => res.json((await TollRate.find({ merchant_id: mid(req) }).sort({ amount: 1 }).select('category amount').lean()).map(x => ({ category: x.category, amount: money(x.amount) })))));
    r.put('/rates', ah(async (req, res) => {
      const b = z.object({ category: z.string().min(1), amount: z.coerce.number().min(0).max(100000) }).parse(req.body);
      const row = await TollRate.findOneAndUpdate({ merchant_id: mid(req), category: b.category }, { $set: { amount: b.amount } }, { upsert: true, returnDocument: 'after' });
      await audit(req.user.id, mid(req), 'rate.update', b); res.json(plain(row));
    }));
    r.get('/subscription', ah(async (req, res) => res.json(await subscriptionFor(mid(req)))));
    r.use(enterpriseRouter(mid));
    r.use(enterpriseEmployeeAccessRouter(mid));
    r.use(enterpriseMerchantReportsRouter(mid));
    r.use(enterpriseMonitoringRouter(mid));
    return r;
  }

  api.use('/admin/merchants/:id', auth, roles('SUPER_ADMIN'), slipRoutes(req => req.params.id));
  api.use('/merchant', auth, roles('MERCHANT'), slipRoutes(req => req.user.merchant_id));
  api.use('/merchant', auth, roles('MERCHANT'), tenantRouter(req => req.user.merchant_id));
  const admin = Router(); api.use('/admin', auth, roles('SUPER_ADMIN', 'ADMIN'), admin);
  admin.use('/enterprise', enterpriseAdminRouter());
  admin.use('/enterprise/access', roles('SUPER_ADMIN'), enterpriseRolesRouter());
  admin.use('/enterprise/reports', perm('reports.view', 'revenue.view'), enterpriseReportsRouter());
  admin.get('/dashboard', perm('revenue.view'), ah(async (req, res) => {
    const [f, t] = dateRange(req); const s = await stats(null, f, t);
    const merchantsRaw: any[] = await Merchant.find({ deleted_at: null }).lean();
    const subs: any[] = await Subscription.find({ merchant_id: { $in: merchantsRaw.map(m => String(m._id)) } }).lean();
    const subMap = new Map(subs.map(x => [x.merchant_id, x]));
    const merchants = { total: merchantsRaw.length, active: 0, expired: 0 };
    for (const m of merchantsRaw) {
      const st = subscriptionStatus(subMap.get(String(m._id)));
      if (m.status === 'ACTIVE' && ['ACTIVE', 'EXPIRING_SOON'].includes(st)) merchants.active++;
      if (st === 'EXPIRED') merchants.expired++;
    }
    const tx = await Transaction.find({ created_at: { $gte: f, $lt: t } }).lean();
    const table = await Promise.all(merchantsRaw.map(async m => {
      const own = tx.filter(x => x.merchant_id === String(m._id));
      const sums = sumTransactions(own);
      const booths = await Booth.find({ merchant_id: String(m._id) }).lean();
      return { id: String(m._id), business_name: m.business_name, subscription_status: subscriptionStatus(subMap.get(String(m._id))),
        booths: booths.length, active_booths: booths.filter(x => x.status === 'ACTIVE').length,
        vehicles: sums.ok, cash: sums.cash, online: sums.online, turnover: sums.total };
    })).then(x => x.sort((a, b) => Number(b.turnover) - Number(a.turnover)));
    res.json({ ...s, merchants, table });
  }));
  admin.get('/merchants', perm('merchants.view'), ah(async (_req, res) => {
    const ms: any[] = await Merchant.find({ deleted_at: null }).sort({ created_at: -1 }).lean();
    const rows = await Promise.all(ms.map(async m => {
      const [s, u, booths, employees] = await Promise.all([
        Subscription.findOne({ merchant_id: String(m._id) }).lean(),
        User.findOne({ merchant_id: String(m._id), role: 'MERCHANT' }).lean(),
        Booth.countDocuments({ merchant_id: String(m._id) }),
        User.countDocuments({ merchant_id: String(m._id), role: 'EMPLOYEE' }),
      ]);
      return { ...plain(m), subscription_status: subscriptionStatus(s), expires_at: s?.expires_at ?? null, username: u?.username, booths, employees };
    }));
    res.json(rows);
  }));
  admin.post('/merchants', perm('merchants.manage'), ah(async (req, res) => {
    const b = z.object({ businessName: z.string().min(2), contactPerson: z.string().min(2), mobile: z.string().regex(/^[0-9]{10}$/, 'Mobile must be 10 digits'), email: z.string().email().optional().or(z.literal('')), address: z.string().optional(), state: z.string().optional(), city: z.string().optional(), gst: z.string().max(15).optional(), username: z.string().min(3).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(3) }).parse(req.body);
    try { const m = await createMerchantWithDefaults(b); await audit(req.user.id, m.id, 'merchant.create', { id: m.id }); res.status(201).json(m); }
    catch (e: any) { if (e.code === 11000) throw new HttpError(409, 'This username is already taken'); throw e; }
  }));
  admin.patch('/merchants/:id', perm('merchants.manage'), ah(async (req, res) => {
    const b = z.object({ businessName: z.string().min(2).optional(), contactPerson: z.string().optional(), mobile: z.string().regex(/^[0-9]{10}$/).optional(), email: z.string().email().optional(), address: z.string().optional(), state: z.string().optional(), city: z.string().optional(), gst: z.string().optional(), status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional() }).parse(req.body);
    const set: any = {};
    const map: any = { businessName: 'business_name', contactPerson: 'contact_person', mobile: 'mobile', email: 'email', address: 'address', state: 'state', city: 'city', gst: 'gst', status: 'status' };
    for (const [k, v] of Object.entries(b)) set[map[k]] = v;
    const row = await Merchant.findOneAndUpdate({ _id: req.params.id, deleted_at: null }, { $set: set }, { returnDocument: 'after' });
    if (!row) throw new HttpError(404, 'Merchant not found');
    await audit(req.user.id, row.id, 'merchant.update', b); res.json(plain(row));
  }));
  admin.delete('/merchants/:id', perm('merchants.manage'), ah(async (req, res) => {
    const row: any = await Merchant.findOneAndUpdate({ _id: req.params.id, deleted_at: null }, { $set: { deleted_at: new Date(), status: 'DEACTIVATED' } }, { returnDocument: 'after' });
    if (!row) throw new HttpError(404, 'Merchant not found');
    await User.updateMany({ merchant_id: row.id }, { $set: { status: 'INACTIVE' }, $inc: { token_version: 1 } });
    await audit(req.user.id, row.id, 'merchant.archive'); res.json({ ok: true });
  }));
  admin.post('/merchants/:id/reset-password', perm('merchants.manage'), ah(async (req, res) => {
    const b = z.object({ password: z.string().min(3) }).parse(req.body);
    const row = await User.findOneAndUpdate({ merchant_id: req.params.id, role: 'MERCHANT' }, { $set: { password_hash: bcrypt.hashSync(b.password, 12) }, $inc: { token_version: 1 } }, { returnDocument: 'after' });
    if (!row) throw new HttpError(404, 'Merchant not found');
    await audit(req.user.id, req.params.id, 'merchant.reset_password'); res.json({ ok: true });
  }));
  admin.get('/merchants/:id/logins', perm('merchants.view'), ah(async (req, res) => {
    const users: any[] = await User.find({ merchant_id: req.params.id }).select('_id').lean();
    const ids = users.map(x => String(x._id));
    res.json((await LoginHistory.find({ user_id: { $in: ids } }).sort({ created_at: -1 }).limit(100).lean()).map(x => ({ username: x.username, success: x.success, ip: x.ip, created_at: x.created_at })));
  }));
  const asTenant = tenantRouter(req => req.params.mid);
  admin.use('/merchants/:mid', mw(async (req: any) => {
    if (!z.string().uuid().safeParse(req.params.mid).success) throw new HttpError(400, 'Invalid merchant id');
    if (!(await Merchant.exists({ _id: req.params.mid, deleted_at: null }))) throw new HttpError(404, 'Merchant not found');
    const need = req.method !== 'GET' ? ['merchants.manage', 'booths.manage', 'employees.manage'] : ['merchants.view'];
    if (req.user.role !== 'SUPER_ADMIN' && !need.some((p: string) => (req.user.permissions || []).includes(p))) throw new HttpError(403, 'Your role does not include this permission');
  }) as any, asTenant);

  admin.get('/plans', perm('merchants.view', 'subscriptions.manage'), ah(async (_r, res) => res.json((await Plan.find().sort({ duration_days: 1 }).lean()).map(plain))));
  admin.post('/plans', perm('subscriptions.manage'), ah(async (req, res) => {
    const b = z.object({ name: z.string().min(2), price: z.coerce.number().min(0), durationDays: z.coerce.number().int().min(1) }).parse(req.body);
    res.status(201).json(plain(await Plan.create({ name: b.name, price: b.price, duration_days: b.durationDays })));
  }));
  admin.get('/subscriptions', perm('merchants.view', 'subscriptions.manage'), ah(async (_r, res) => {
    const ms: any[] = await Merchant.find({ deleted_at: null }).lean();
    const rows = await Promise.all(ms.map(async m => {
      const s: any = await Subscription.findOne({ merchant_id: String(m._id) }).lean();
      const p: any = s ? await Plan.findById(s.plan_id).lean() : null;
      return { merchant_id: String(m._id), business_name: m.business_name, plan: p?.name ?? null,
        starts_at: s?.starts_at ?? null, expires_at: s?.expires_at ?? null, suspended: s?.suspended ?? false,
        status: subscriptionStatus(s), server_time: new Date() };
    }));
    rows.sort((a, b) => (a.expires_at ? new Date(a.expires_at).getTime() : 0) - (b.expires_at ? new Date(b.expires_at).getTime() : 0));
    res.json(rows);
  }));
  admin.get('/subscriptions/:mid/history', perm('merchants.view', 'subscriptions.manage'), ah(async (req, res) => {
    const hs: any[] = await SubscriptionHistory.find({ merchant_id: req.params.mid }).sort({ created_at: -1 }).lean();
    res.json(await Promise.all(hs.map(async h => {
      const u: any = await User.findById(h.admin_id).lean();
      return { ...plain(h), admin_name: u?.name };
    })));
  }));
  admin.post('/subscriptions/:mid', perm('subscriptions.manage'), ah(async (req, res) => {
    const b = z.object({ action: z.enum(['ASSIGN', 'RENEW', 'EXTEND', 'SUSPEND', 'REACTIVATE']), planId: z.string().uuid().optional(), startsAt: z.string().datetime().optional(), days: z.coerce.number().int().min(1).max(3650).optional() }).parse(req.body);
    const merchantId = req.params.mid;
    if (!(await Merchant.exists({ _id: merchantId, deleted_at: null }))) throw new HttpError(404, 'Merchant not found');
    const prev: any = await Subscription.findOne({ merchant_id: merchantId }).lean();
    let next: any;
    if (b.action === 'ASSIGN' || b.action === 'RENEW') {
      const planId = b.planId || prev?.plan_id; if (!planId) throw new HttpError(400, 'Choose a plan');
      const plan: any = await Plan.findById(planId).lean(); if (!plan) throw new HttpError(400, 'Plan not found');
      const start = b.startsAt ? new Date(b.startsAt) : (b.action === 'RENEW' && prev && new Date(prev.expires_at) > new Date() ? new Date(prev.expires_at) : new Date());
      const days = b.days || plan.duration_days;
      next = { plan_id: planId, starts_at: b.action === 'RENEW' && prev ? prev.starts_at : start, expires_at: new Date(start.getTime() + days * 86400e3), suspended: false };
    } else {
      if (!prev) throw new HttpError(400, 'This merchant has no subscription yet');
      next = { plan_id: prev.plan_id, starts_at: prev.starts_at, expires_at: prev.expires_at, suspended: prev.suspended };
      if (b.action === 'EXTEND') {
        if (!b.days) throw new HttpError(400, 'Enter number of days');
        const base = new Date(prev.expires_at) > new Date() ? new Date(prev.expires_at) : new Date();
        next.expires_at = new Date(base.getTime() + b.days * 86400e3);
      } else next.suspended = b.action === 'SUSPEND';
    }
    const saved = await Subscription.findOneAndUpdate({ merchant_id: merchantId }, { $set: { ...next, updated_at: new Date() } }, { upsert: true, returnDocument: 'after' });
    await SubscriptionHistory.create({ merchant_id: merchantId, admin_id: req.user.id, action: b.action, previous: prev, new: next });
    res.json(plain(saved));
  }));

  admin.get('/admins', roles('SUPER_ADMIN'), ah(async (_r, res) => {
    const rows = await User.find({ role: { $in: ['SUPER_ADMIN', 'ADMIN'] } }).sort({ created_at: 1 }).lean();
    res.json(rows.map(u => ({ id: String(u._id), name: u.name, username: u.username, email: u.email, title: u.title, role: u.role, permissions: u.permissions, status: u.status, created_at: u.created_at })));
  }));
  admin.get('/admins/presets', roles('SUPER_ADMIN'), (_r, res) => res.json(ROLE_PRESETS));
  admin.post('/admins', roles('SUPER_ADMIN'), ah(async (req, res) => {
    const b = z.object({ name: z.string().min(2), username: z.string().min(3).regex(/^[a-zA-Z0-9._-]+$/), email: z.string().email().optional(), password: z.string().min(3), title: z.string(), permissions: z.array(z.string()).optional() }).parse(req.body);
    const perms = b.permissions ?? ROLE_PRESETS[b.title]; if (!perms) throw new HttpError(400, 'Unknown role');
    try {
      const u: any = await User.create({ role: 'ADMIN', title: b.title, permissions: perms, name: b.name, username: b.username, email: b.email || null, password_hash: bcrypt.hashSync(b.password, 12) });
      res.status(201).json({ id: u.id, name: u.name, username: u.username, title: u.title, permissions: u.permissions });
    } catch (e: any) { if (e.code === 11000) throw new HttpError(409, 'This username is already taken'); throw e; }
  }));
  admin.patch('/admins/:id', roles('SUPER_ADMIN'), ah(async (req, res) => {
    const b = z.object({ title: z.string().optional(), permissions: z.array(z.string()).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), password: z.string().min(3).optional() }).parse(req.body);
    const perms = b.permissions ?? (b.title ? ROLE_PRESETS[b.title] : undefined);
    if (b.title && !perms) throw new HttpError(400, 'Unknown role');
    const set: any = {}; if (b.title !== undefined) set.title = b.title; if (perms !== undefined) set.permissions = perms;
    if (b.status !== undefined) set.status = b.status; if (b.password) set.password_hash = bcrypt.hashSync(b.password, 12);
    const row: any = await User.findOneAndUpdate({ _id: req.params.id, role: 'ADMIN' }, { $set: set, $inc: { token_version: 1 } }, { returnDocument: 'after' });
    if (!row) throw new HttpError(404, 'Administrator not found');
    res.json({ id: row.id, name: row.name, title: row.title, permissions: row.permissions, status: row.status });
  }));
  admin.get('/admins/:id/logins', roles('SUPER_ADMIN'), ah(async (req, res) => {
    res.json((await LoginHistory.find({ user_id: req.params.id }).sort({ created_at: -1 }).limit(100).lean()).map(x => ({ username: x.username, success: x.success, ip: x.ip, created_at: x.created_at })));
  }));

  const desk = Router(); api.use('/desk', auth, roles('EMPLOYEE'), desk);

  // Enforce employee permissions at the desktop API boundary.
  desk.use((req: any, _res: Response, next: NextFunction) => {
    const method = req.method.toUpperCase();
    const path = req.path;
    const permissions: string[] = req.user?.permissions || [];

    let required: string[] | null = null;

    if (method === 'GET' && ['/shift/current', '/shift/history'].includes(path)) {
      required = ['shifts.view.own', 'shifts.view'];
    } else if (method === 'POST' && ['/shift/open', '/shift/close'].includes(path)) {
      required = ['shifts.manage.own', 'shifts.manage'];
    } else if (method === 'POST' && path === '/cash-handovers') {
      required = ['handover.create'];
    } else if (method === 'POST' && path === '/transactions') {
      required = ['transactions.create'];
    } else if (
      method === 'GET' && path === '/transactions'
    ) {
      required = ['transactions.view.own', 'transactions.view'];
    } else if (
      method === 'POST' && /^\/transactions\/[^/]+\/reprint$/.test(path)
    ) {
      required = ['transactions.view.own', 'transactions.view'];
    }

    // /config is needed by every authenticated desktop employee.
    if (required && !required.some(permission => permissions.includes(permission))) {
      return next(new HttpError(403, 'Your employee profile does not allow this desktop action'));
    }

    next();
  });

  // Employee shift and attendance self-service
  desk.get('/shift/current', ah(async (req, res) => {
    const u = req.user;
    const shift = await Shift.findOne({
      merchant_id: u.merchant_id,
      employee_id: u.id,
      booth_id: u.booth_id,
      status: 'OPEN',
    }).sort({ started_at: -1 }).lean();

    res.json(shift || null);
  }));

  desk.post('/shift/open', ah(async (req, res) => {
    const u = req.user;
    const body = z.object({
      openingCash: z.coerce.number().min(0).default(0),
      shiftCode: z.string().trim().min(1).max(40).default('REGULAR'),
      deviceId: z.string().max(150).optional(),
      idempotencyKey: z.string().min(8).max(150),
    }).parse(req.body);

    const replay = await Shift.findOne({
      merchant_id: u.merchant_id,
      employee_id: u.id,
      idempotency_key: body.idempotencyKey,
    });
    if (replay) return res.json(replay);

    const booth = await Booth.findOne({
      _id: u.booth_id,
      status: 'ACTIVE',
    }).lean();

    if (!booth) throw new HttpError(403, 'Assigned booth is inactive');

    const existing = await Shift.findOne({
      merchant_id: u.merchant_id,
      employee_id: u.id,
      booth_id: u.booth_id,
      status: 'OPEN',
    });

    if (existing) throw new HttpError(409, 'You already have an open shift');

    const row = await Shift.create({
      merchant_id: u.merchant_id,
      booth_id: u.booth_id,
      employee_id: u.id,
      shift_code: body.shiftCode,
      idempotency_key: body.idempotencyKey,
      opening_cash: body.openingCash,
      status: 'OPEN',
      started_at: new Date(),
      notes: '',
    });

    await Attendance.updateOne(
      {
        merchant_id: u.merchant_id,
        employee_id: u.id,
        shift_id: String(row._id),
        event: 'CHECK_IN',
      },
      {
        $setOnInsert: {
          merchant_id: u.merchant_id,
          booth_id: u.booth_id,
          employee_id: u.id,
          shift_id: String(row._id),
          event: 'CHECK_IN',
          event_at: new Date(),
          device_id: body.deviceId || '',
        },
      },
      { upsert: true }
    );

    res.status(201).json(row);
  }));

  desk.post('/shift/close', ah(async (req, res) => {
    const u = req.user;
    const body = z.object({
      shiftId: z.string().optional(),
      closingCash: z.coerce.number().min(0),
      notes: z.string().max(500).optional(),
    }).parse(req.body);

    const shiftQuery: any = {
      merchant_id: u.merchant_id,
      employee_id: u.id,
      booth_id: u.booth_id,
    };
    if (body.shiftId) shiftQuery._id = body.shiftId;
    else shiftQuery.status = 'OPEN';

    const shift: any = await Shift.findOne(shiftQuery);
    if (!shift) throw new HttpError(404, 'Shift not found for this employee');

    if (shift.status === 'CLOSED') {
      return res.json({
        shift,
        reconciliation: {
          openingCash: Number(shift.opening_cash || 0),
          cashCollected: Number(shift.collected_cash || 0),
          expectedCash: Number(shift.expected_cash || 0),
          actualCash: Number(shift.closing_cash || 0),
          difference: Number(shift.cash_difference || 0),
        },
      });
    }
    if (shift.status !== 'OPEN') throw new HttpError(409, 'Shift cannot be closed');

    const cash = await Transaction.find({
      merchant_id: u.merchant_id,
      employee_id: u.id,
      booth_id: u.booth_id,
      method: 'CASH',
      status: 'SUCCESS',
      created_at: { $gte: shift.started_at, $lte: new Date() },
    }).select('amount').lean();

    const collected = cash.reduce(
      (sum: number, tx: any) => sum + Number(tx.amount || 0), 0
    );

    // Accepted handovers have already left the toller's physical cash.
    const acceptedHandovers = await CashHandover.find({
      merchant_id: u.merchant_id,
      shift_id: String(shift._id),
      from_employee_id: u.id,
      status: 'ACCEPTED',
    }).select('amount').lean();

    const handedOver = acceptedHandovers.reduce(
      (sum: number, item: any) => sum + Number(item.amount || 0), 0
    );

    const expected = Number(shift.opening_cash || 0) + collected - handedOver;
    const difference = body.closingCash - expected;
    const closedAt = new Date();

    // Atomic compare-and-set prevents concurrent duplicate shift closing.
    const savedShift: any = await Shift.findOneAndUpdate(
      {
        _id: shift._id,
        merchant_id: u.merchant_id,
        employee_id: u.id,
        booth_id: u.booth_id,
        status: 'OPEN',
      },
      {
        $set: {
          collected_cash: collected,
          expected_cash: expected,
          closing_cash: body.closingCash,
          cash_difference: difference,
          ended_at: closedAt,
          status: 'CLOSED',
          closed_by: u.id,
          notes: body.notes || '',
        },
      },
      { new: true }
    );

    if (!savedShift) {
      const replay: any = await Shift.findOne({
        _id: shift._id,
        merchant_id: u.merchant_id,
        employee_id: u.id,
        booth_id: u.booth_id,
        status: 'CLOSED',
      }).lean();

      if (replay) {
        return res.json({
          shift: replay,
          reconciliation: {
            openingCash: Number(replay.opening_cash || 0),
            cashCollected: Number(replay.collected_cash || 0),
            acceptedHandovers: handedOver,
            expectedCash: Number(replay.expected_cash || 0),
            actualCash: Number(replay.closing_cash || 0),
            difference: Number(replay.cash_difference || 0),
          },
        });
      }

      throw new HttpError(409, 'Shift is already being closed or is no longer open');
    }

    Object.assign(shift, savedShift.toObject());

    await Attendance.updateOne(
      {
        merchant_id: u.merchant_id,
        employee_id: u.id,
        shift_id: String(shift._id),
        event: 'CHECK_OUT',
      },
      {
        $setOnInsert: {
          merchant_id: u.merchant_id,
          booth_id: u.booth_id,
          employee_id: u.id,
          shift_id: String(shift._id),
          event: 'CHECK_OUT',
          event_at: new Date(),
        },
      },
      { upsert: true }
    );

    if (Math.abs(difference) > 0.009) {
      await EnterpriseAlert.create({
        merchant_id: u.merchant_id,
        type: 'CASH_MISMATCH',
        severity: 'WARNING',
        title: 'Shift cash mismatch',
        message: `Employee ${u.name} shift cash difference: ${difference}`,
        target_type: 'shift',
        target_id: String(shift._id),
        metadata: {
          employee_id: u.id,
          expected_cash: expected,
          actual_cash: body.closingCash,
          difference,
        },
      });
    }

    res.json({
      shift,
      reconciliation: {
        openingCash: Number(shift.opening_cash || 0),
        cashCollected: collected,
        acceptedHandovers: handedOver,
        expectedCash: expected,
        actualCash: body.closingCash,
        difference,
      },
    });
  }));

  // Windows desktop cash handover.
  // Desktop creates PENDING handovers only. Merchant approval is separate.
  desk.post('/cash-handovers', ah(async (req, res) => {
    const u = req.user;

    const body = z.object({
      shiftId: z.string().min(1),
      amount: z.coerce.number().positive(),
      idempotencyKey: z.string().min(8).max(150),
      toEmployeeId: z.string().optional(),
      notes: z.string().max(500).optional(),
    }).parse(req.body);

    const existingHandover = await CashHandover.findOne({
      merchant_id: u.merchant_id,
      idempotency_key: body.idempotencyKey,
    });
    if (existingHandover) {
      if (existingHandover.from_employee_id !== u.id) {
        throw new HttpError(409, 'Handover idempotency key already belongs to another employee');
      }
      return res.json(existingHandover);
    }

    const shift = await Shift.findOne({
      _id: body.shiftId,
      merchant_id: u.merchant_id,
      employee_id: u.id,
      status: 'OPEN',
    }).lean();

if (!shift) {
  throw new HttpError(404, 'Open shift not found for this employee');
}

    const receiverId = String(body.toEmployeeId || '').trim();
    if (receiverId) {
      const receiver = await User.findOne({
        _id: receiverId,
        merchant_id: u.merchant_id,
        role: 'EMPLOYEE',
        status: 'ACTIVE',
      }).lean();

if (!receiver) {
  throw new HttpError(400, 'Receiver must be an active employee of this merchant');
}
    }

    const row = await CashHandover.findOneAndUpdate(
      {
        merchant_id: u.merchant_id,
        idempotency_key: body.idempotencyKey,
      },
      {
        $setOnInsert: {
          merchant_id: u.merchant_id,
          booth_id: shift.booth_id,
          shift_id: String(shift._id),
          idempotency_key: body.idempotencyKey,
          from_employee_id: u.id,
          to_employee_id: receiverId,
          amount: body.amount,
          notes: body.notes || '',
          status: 'PENDING',
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );

    if (row.from_employee_id !== u.id) {
      throw new HttpError(409, 'Handover idempotency key already belongs to another employee');
    }

    res.status(201).json(row);
  }));

  // Windows desktop heartbeat: printer and offline queue health
  desk.post('/heartbeat', ah(async (req, res) => {
    const u = req.user;
    const body = z.object({
      deviceId: z.string().max(150).optional(),
      printerConnected: z.boolean().default(false),
      pendingSync: z.coerce.number().int().min(0).max(100000).default(0),
      appVersion: z.string().max(40).optional(),
    }).parse(req.body);

    const now = new Date();

    const presence = await DevicePresence.findOneAndUpdate(
      {
        merchant_id: u.merchant_id,
        employee_id: u.id,
        booth_id: u.booth_id,
      },
      {
        $set: {
          device_id: body.deviceId || '',
          online: true,
          printer_connected: body.printerConnected,
          pending_sync: body.pendingSync,
          last_seen: now,
          app_version: body.appVersion || '',
          ip: req.ip || '',
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    if (!body.printerConnected) {
      await EnterpriseAlert.updateOne(
        {
          merchant_id: u.merchant_id,
          type: 'PRINTER_DISCONNECTED',
          target_type: 'employee',
          target_id: u.id,
          is_resolved: false,
        },
        {
          $setOnInsert: {
            title: 'Printer disconnected',
            message: `Printer disconnected at booth ${u.booth_id}`,
            severity: 'WARNING',
          },
        },
        { upsert: true },
      );
    } else {
      await EnterpriseAlert.updateMany(
        {
          merchant_id: u.merchant_id,
          type: 'PRINTER_DISCONNECTED',
          target_type: 'employee',
          target_id: u.id,
          is_resolved: false,
        },
        { $set: { is_resolved: true, resolved_at: now, resolved_by: u.id } },
      );
    }

    if (body.pendingSync > 0) {
      await EnterpriseAlert.updateOne(
        {
          merchant_id: u.merchant_id,
          type: 'PENDING_SYNC',
          target_type: 'employee',
          target_id: u.id,
          is_resolved: false,
        },
        {
          $set: {
            title: 'Offline transactions pending sync',
            message: `${body.pendingSync} transaction(s) are waiting to sync`,
            severity: 'WARNING',
          },
        },
        { upsert: true },
      );
    } else {
      await EnterpriseAlert.updateMany(
        {
          merchant_id: u.merchant_id,
          type: 'PENDING_SYNC',
          target_type: 'employee',
          target_id: u.id,
          is_resolved: false,
        },
        { $set: { is_resolved: true, resolved_at: now, resolved_by: u.id } },
      );
    }

    res.json({ ok: true, serverTime: now, presence });
  }));

  desk.get('/shift/history', ah(async (req, res) => {
    const u = req.user;
    const rows = await Shift.find({
      merchant_id: u.merchant_id,
      employee_id: u.id,
      booth_id: u.booth_id,
    }).sort({ started_at: -1 }).limit(100).lean();

    res.json(rows);
  }));

  const subState = (merchantId: string) => Subscription.findOne({ merchant_id: merchantId }).lean().then(s => ({
    status: subscriptionStatus(s), expires_at: s?.expires_at ?? null, server_time: new Date(),
  }));
  desk.get('/config', ah(async (req, res) => {
    const u = req.user; const [sub, booth, categories, scanners] = await Promise.all([
      subState(u.merchant_id), Booth.findById(u.booth_id).select('number name location status').lean(),
      TollRate.find({ merchant_id: u.merchant_id }).sort({ amount: 1 }).select('category amount scanner_image shortcut enabled fine_percent').lean(),
      ScannerConfig.find({ merchant_id: u.merchant_id, active: true }).sort({ name: 1 }).select('name kind').lean(),
    ]);
    res.json({ employee: { id: u.id, name: u.name }, merchantName: u.business_name,
      booth: booth ? { id: String(booth._id), number: booth.number, name: booth.name, location: booth.location, status: booth.status } : null,
      categories: categories.filter((x: any) => x.enabled !== false).map(x => ({ category: x.category, amount: money(x.amount), scanner_image: x.scanner_image, shortcut: (x as any).shortcut, fine_percent: (x as any).fine_percent ?? 25 })),
      slip: await SlipConfig.findOne({ merchant_id: u.merchant_id, booth_id: u.booth_id }).lean(),
      scanners, subscription: sub, plateRegex: PLATE.source });
  }));
  desk.post('/transactions', ah(async (req, res) => {
    const b = z.object({
      vehicleNo: z.string()
        .transform(s => s.toUpperCase().replace(/\s+/g, ''))
        .refine(s => s.length >= 1 && s.length <= 30, 'Enter vehicle number'),
      ref_no: z.string().regex(/^TR\d{14}T1$/).optional(),

      category: z.string().trim().min(1),
      scanner: z.string().trim().min(1),
      method: z.enum(['CASH', 'ONLINE']),
      status: z.enum(['SUCCESS', 'FAILED']),

      reference: z.string().trim().min(1).max(80).optional(),

      idempotencyKey: z.string().min(8).max(80),
      confirmRepeat: z.boolean().optional(),
      custom_amount: z.number().positive().max(100000).optional(),
      journey: z.enum(['Single Journey', 'Double Journey']).default('Single Journey'),
      ticket_no: z.string().regex(/^\d{6}$/).optional(),
    }).parse(req.body);

    const u = req.user;

    const existing: any = await Transaction.findOne({
      idempotency_key: b.idempotencyKey,
    }).lean();

    if (existing) {
      if (existing.employee_id !== u.id) {
        throw new HttpError(409, 'Idempotency key already used');
      }

      return res.status(200).json(
        await receiptOf(String(existing._id), u.id)
      );
    }

    const sub = await subState(u.merchant_id);

    if (!['ACTIVE', 'EXPIRING_SOON'].includes(sub.status)) {
      throw new HttpError(
        403,
        'SUBSCRIPTION EXPIRED. Collections are blocked. Contact your merchant.',
        'SUBSCRIPTION_EXPIRED'
      );
    }

    const booth: any = await Booth.findById(u.booth_id).lean();

    if (!booth || booth.status !== 'ACTIVE') {
      throw new HttpError(
        403,
        'This toll booth is deactivated.',
        'BOOTH_INACTIVE'
      );
    }

    const rate: any = await TollRate.findOne({
      merchant_id: u.merchant_id,
      category: b.category,
    }).lean();

    if (!rate) {
      throw new HttpError(400, 'Unknown vehicle category');
    }

    const scannerExists = await ScannerConfig.exists({
      merchant_id: u.merchant_id,
      name: b.scanner,
      active: true,
    });

    if (!scannerExists) {
      throw new HttpError(400, 'Unknown scanner option');
    }

    if (
      b.status === 'SUCCESS' &&
      !b.confirmRepeat &&
      await Transaction.exists({
        booth_id: u.booth_id,
        vehicle_no: b.vehicleNo,
        status: 'SUCCESS',
        created_at: {
          $gt: new Date(Date.now() - 120000),
        },
      })
    ) {
      throw new HttpError(
        409,
        `${b.vehicleNo} was already collected in the last 2 minutes. Confirm to collect again.`,
        'DUPLICATE_RECENT'
      );
    }

    try {
      const currentSlip: any = await SlipConfig.findOne({
        merchant_id: u.merchant_id,
        booth_id: u.booth_id,
      }).lean();

      const row: any = await Transaction.create({
        txn_no: await nextTransactionNumber(),
        merchant_id: u.merchant_id,
        booth_id: u.booth_id,
        employee_id: u.id,

        vehicle_no: b.vehicleNo,
        category: b.category,
        scanner: b.scanner,
        ...(() => { const fee = Number(b.method === 'CASH' && b.custom_amount ? b.custom_amount : rate.amount); const fine = Math.round(fee * Number((rate as any).fine_percent ?? 25)) / 100; return { fee, fine, amount: fee + fine }; })(),
        ref_no: b.ref_no,
        journey: b.journey,
        ticket_no: b.ticket_no || String(Math.floor(100000 + Math.random() * 900000)),

        method: b.method,
        status: b.status,
        reference: b.reference || null,

        idempotency_key: b.idempotencyKey,

        // Save booth receipt configuration permanently with transaction.
        slip_snapshot: currentSlip ? { ...currentSlip } : null,
      });

      return res.status(201).json(
        await receiptOf(row.id, u.id)
      );

    } catch (e: any) {
      if (e.code === 11000) {
        const replay: any = await Transaction.findOne({
          idempotency_key: b.idempotencyKey,
        }).lean();

        if (replay?.employee_id === u.id) {
          return res.status(200).json(
            await receiptOf(String(replay._id), u.id)
          );
        }

        throw new HttpError(409, 'Idempotency key already used');
      }

      throw e;
    }
  }));

  async function receiptOf(id: string, employeeId: string) {
    const x: any = await Transaction.findOne({ _id: id, employee_id: employeeId }).lean();
    if (!x) throw new HttpError(404, 'Transaction not found');
    const [booth, merchant, employee] = await Promise.all([
      Booth.findById(x.booth_id).lean(), Merchant.findById(x.merchant_id).lean(), User.findById(x.employee_id).lean(),
    ]);
    const slip = x.slip_snapshot || await SlipConfig.findOne({
      merchant_id: x.merchant_id,
      booth_id: x.booth_id,
    }).lean();

    return {
      ...plain(x),
      slip,
      amount: money(x.amount),
      booth_number: booth?.number,
      booth_name: booth?.name,
      merchant_name: merchant?.business_name,
      employee_name: employee?.name,
    };
  }
  desk.get('/transactions', ah(async (req, res) => {
    const rows: any[] = await Transaction.find({ employee_id: req.user.id }).sort({ created_at: -1 }).limit(20).lean();
    res.json(rows.map(x => ({ id: String(x._id), txn_no: x.txn_no, vehicle_no: x.vehicle_no, category: x.category,
      amount: money(x.amount), method: x.method, status: x.status, created_at: x.created_at, print_count: x.print_count })));
  }));
  desk.post('/transactions/:id/reprint', ah(async (req, res) => {
    const row: any = await Transaction.findOneAndUpdate(
      { _id: req.params.id, employee_id: req.user.id, status: 'SUCCESS' },
      { $inc: { print_count: 1 } }, { returnDocument: 'after' },
    );
    if (!row) throw new HttpError(404, 'Only successful transactions can be reprinted');
    res.json(await receiptOf(row.id, req.user.id));
  }));

  app.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
  app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof ZodError) return res.status(400).json({ error: e.issues[0]?.message || 'Invalid input', fields: e.issues.map(i => ({ path: i.path.join('.'), message: i.message })) });
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, code: e.code });
    if (e?.code === 11000) return res.status(409).json({ error: 'A record with these details already exists' });
    if (e?.name === 'CastError') return res.status(400).json({ error: 'Invalid identifier' });
    console.error(e); res.status(500).json({ error: 'Something went wrong on the server' });
  });
  return app;
}

// Vercel Express entry point
const app = buildApp();
export default app;