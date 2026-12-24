import 'dotenv/config';
import express, { Request, Response, NextFunction, Router } from 'express';
import cors from 'cors'; import helmet from 'helmet'; import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit'; import jwt from 'jsonwebtoken'; import bcrypt from 'bcryptjs';
import { z, ZodError } from 'zod';
import { q, one, tx } from './db.js';
import { createMerchantWithDefaults, ROLE_PRESETS, SUB_SQL } from './logic.js';

const SECRET = process.env.JWT_SECRET || 'dev-only-secret';
if (process.env.NODE_ENV === 'production' && SECRET === 'dev-only-secret') throw new Error('JWT_SECRET must be set in production');
const cookieFor = (req: any): string => { const u = String(req.originalUrl); return u.includes('/api/v1/admin') ? 'tp_admin' : u.includes('/api/v1/merchant') ? 'tp_merchant' : req.query.app === 'admin' ? 'tp_admin' : 'tp_merchant'; };
const PLATE = /^([A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$/;

class HttpError extends Error { constructor(public status: number, message: string, public code?: string) { super(message); } }
const mw = (fn: (req: any, res: Response) => Promise<any>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).then(() => next(), next);
const ah = (fn: (req: any, res: Response) => Promise<any>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

export function buildApp() {
  const app = express();
  app.set('trust proxy', 1);

  // TEMPORARY DEVELOPMENT CONFIGURATION:
  // Reflect any requesting Origin so all local apps / domains can call this API.
  // `credentials: true` cannot be combined with a literal `Access-Control-Allow-Origin: *`.
  // The cors package reflects the request Origin when `origin: true` is used.
  // Restrict this to an explicit allowlist before production deployment.
  const corsOptions: cors.CorsOptions = {
    origin: true,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Idempotency-Key'],
    exposedHeaders: ['Content-Disposition'],
    optionsSuccessStatus: 204,
    maxAge: 86400,
  };
  // Register CORS before Helmet, parsers, authentication and routes so OPTIONS
  // preflight requests are answered before they reach protected endpoints.
  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));
  app.use(helmet());
  app.use(express.json({ limit: '200kb' }));
  app.use(cookieParser());

  // ---------- auth ----------
  const auth = mw(async (req, _res) => {
    const token = req.cookies?.[cookieFor(req)] || (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!token) throw new HttpError(401, 'Please sign in');
    let p: any; try { p = jwt.verify(token, SECRET); } catch { throw new HttpError(401, 'Session expired, please sign in again'); }
    const u = await one(`select u.*, m.status as merchant_status, m.business_name from users u left join merchants m on m.id=u.merchant_id where u.id=$1`, [p.sub]);
    if (!u || u.status !== 'ACTIVE' || u.token_version !== p.tv) throw new HttpError(401, 'Session no longer valid');
    if (u.merchant_id && u.merchant_status !== 'ACTIVE') throw new HttpError(403, 'This merchant account is not active. Contact the platform administrator.', 'MERCHANT_INACTIVE');
    req.user = u;
  });
  const authed = auth;
  const roles = (...r: string[]) => (req: any, _res: Response, next: NextFunction) => r.includes(req.user.role) ? next() : next(new HttpError(403, 'You do not have access to this area'));
  const perm = (...p: string[]) => (req: any, _res: Response, next: NextFunction) =>
    req.user.role === 'SUPER_ADMIN' || p.some(x => req.user.permissions.includes(x)) ? next() : next(new HttpError(403, 'Your role does not include this permission'));
  const audit = (actor: string | null, merchantId: string | null, action: string, detail: any = {}) =>
    q('insert into audit_logs(actor_id,merchant_id,action,detail) values($1,$2,$3,$4)', [actor, merchantId, action, detail]);

  const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
  app.get('/health', (_q, r) => r.json({ ok: true }));

  const api = Router(); app.use('/api/v1', api);
  const APP_ROLES: Record<string, string[]> = { admin: ['SUPER_ADMIN', 'ADMIN'], merchant: ['MERCHANT'], desktop: ['EMPLOYEE'] };

  api.post('/auth/login', loginLimiter, ah(async (req, res) => {
    const b = z.object({ username: z.string().min(1), password: z.string().min(1), app: z.enum(['admin', 'merchant', 'desktop']) }).parse(req.body);
    const u = await one(`select * from users where lower(username)=lower($1)`, [b.username]);
    const ok = !!u && u.status === 'ACTIVE' && APP_ROLES[b.app].includes(u.role) && bcrypt.compareSync(b.password, u.password_hash);
    await q('insert into login_history(user_id,username,success,ip) values($1,$2,$3,$4)', [u?.id ?? null, b.username, ok, req.ip]);
    if (!ok) throw new HttpError(401, 'Wrong username or password');
    if (u.merchant_id) { const m = await one('select status from merchants where id=$1', [u.merchant_id]); if (m?.status !== 'ACTIVE') throw new HttpError(403, 'This merchant account is not active', 'MERCHANT_INACTIVE'); }
    const token = jwt.sign({ sub: u.id, tv: u.token_version }, SECRET, { expiresIn: b.app === 'desktop' ? '12h' : '8h' });
    if (b.app !== 'desktop') {
      res.cookie(b.app === 'admin' ? 'tp_admin' : 'tp_merchant', token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', domain: process.env.COOKIE_DOMAIN || undefined, maxAge: 8 * 3600 * 1000 });
      return res.json({ user: pub(u) });
    }
    res.json({ user: pub(u), token });
  }));
  api.post('/auth/logout', authed, ah(async (req, res) => {
    await q('update users set token_version=token_version+1 where id=$1', [req.user.id]); // revokes every session of this user
    res.clearCookie(cookieFor(req), { domain: process.env.COOKIE_DOMAIN || undefined }); res.json({ ok: true });
  }));
  api.get('/auth/me', authed, (req: any, res) => res.json({ user: pub(req.user) }));
  const pub = (u: any) => ({ id: u.id, name: u.name, username: u.username, role: u.role, title: u.title, permissions: u.permissions, merchantName: u.business_name });

  // ---------- shared helpers ----------
  const dateRange = (req: Request): [string, string] => {
    const re = /^\d{4}-\d{2}-\d{2}$/; const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    const from = re.test(String(req.query.from)) ? String(req.query.from) : today;
    const to = re.test(String(req.query.to)) ? String(req.query.to) : from === today ? today : from;
    return [new Date(`${from}T00:00:00+05:30`).toISOString(), new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400e3).toISOString()];
  };
  const SUMS = `count(*) filter(where status='SUCCESS')::int ok, count(*) filter(where status='FAILED')::int failed,
    coalesce(sum(amount) filter(where status='SUCCESS'),0) total,
    coalesce(sum(amount) filter(where status='SUCCESS' and method='CASH'),0) cash,
    coalesce(sum(amount) filter(where status='SUCCESS' and method='ONLINE'),0) online`;

  async function stats(mid: string | null, f: string, t: string) {
    const w = mid ? 'merchant_id=$3 and' : ''; const p = mid ? [f, t, mid] : [f, t];
    const totals = await one(`select ${SUMS} from transactions where ${w} created_at>=$1 and created_at<$2`, p);
    const daily = await q(`select to_char(created_at at time zone 'Asia/Kolkata','YYYY-MM-DD') d, coalesce(sum(amount),0) total, count(*)::int n
      from transactions where ${w} status='SUCCESS' and created_at>=$1 and created_at<$2 group by 1 order by 1`, p);
    const byCategory = await q(`select category, count(*)::int n, coalesce(sum(amount),0) total from transactions where ${w} status='SUCCESS' and created_at>=$1 and created_at<$2 group by 1 order by 3 desc`, p);
    const m = mid ? [mid] : [];
    const mwhere = mid ? 'where merchant_id=$1' : '';
    const booths = await one(`select count(*) filter(where status='ACTIVE')::int active, count(*) filter(where status<>'ACTIVE')::int inactive from toll_booths ${mwhere}`, m);
    const employees = await one(`select count(*)::int n from users where role='EMPLOYEE' ${mid ? 'and merchant_id=$1' : ''}`, m);
    return { totals, daily, byCategory, booths, employees: employees.n };
  }

  // ---------- tenant router: used by merchants (own data) and by admins (any merchant) ----------
  function tenantRouter(mid: (req: any) => string) {
    const r = Router({ mergeParams: true });

    r.get('/dashboard', ah(async (req, res) => {
      const [f, t] = dateRange(req); const id = mid(req);
      const s = await stats(id, f, t);
      const now = Date.now(); const day = 86400e3; const kolkata = new Date(now + 5.5 * 3600e3); kolkata.setUTCHours(0, 0, 0, 0);
      const todayStart = new Date(kolkata.getTime() - 5.5 * 3600e3);
      const cmp = await one(`select
        coalesce(sum(amount) filter(where created_at>=$2),0) today,
        coalesce(sum(amount) filter(where created_at>=$3 and created_at<$2),0) yesterday,
        coalesce(sum(amount),0) lifetime, count(*)::int vehicles_lifetime
        from transactions where merchant_id=$1 and status='SUCCESS'`, [id, todayStart.toISOString(), new Date(todayStart.getTime() - day).toISOString()]);
      res.json({ ...s, today: cmp.today, yesterday: cmp.yesterday, lifetime: cmp.lifetime, vehiclesLifetime: cmp.vehicles_lifetime });
    }));

    r.get('/booths', ah(async (req, res) => {
      res.json(await q(`select b.*,
        (select coalesce(sum(amount),0) from transactions t where t.booth_id=b.id and t.status='SUCCESS') revenue,
        (select count(*)::int from transactions t where t.booth_id=b.id and t.status='SUCCESS') vehicles,
        (select count(*)::int from users u where u.booth_id=b.id and u.role='EMPLOYEE') employees,
        (select max(created_at) from transactions t where t.booth_id=b.id) last_activity
        from toll_booths b where b.merchant_id=$1 order by b.number`, [mid(req)]));
    }));
    r.post('/booths', ah(async (req, res) => {
      const b = z.object({ number: z.string().min(1).max(20), name: z.string().min(2).max(80), location: z.string().max(200).optional() }).parse(req.body);
      try {
        const row = await one(`insert into toll_booths(merchant_id,number,name,location) values($1,$2,$3,$4) returning *`, [mid(req), b.number, b.name, b.location || null]);
        await audit(req.user.id, mid(req), 'booth.create', row); res.status(201).json(row);
      } catch (e: any) { if (e.code === '23505') throw new HttpError(409, 'A booth with this number already exists'); throw e; }
    }));
    r.patch('/booths/:id', ah(async (req, res) => {
      const b = z.object({ number: z.string().min(1).max(20).optional(), name: z.string().min(2).max(80).optional(), location: z.string().max(200).optional(), status: z.enum(['ACTIVE', 'DEACTIVATED']).optional() }).parse(req.body);
      const row = await one(`update toll_booths set number=coalesce($3,number), name=coalesce($4,name), location=coalesce($5,location), status=coalesce($6,status)
        where id=$1 and merchant_id=$2 returning *`, [req.params.id, mid(req), b.number, b.name, b.location, b.status]);
      if (!row) throw new HttpError(404, 'Booth not found');
      await audit(req.user.id, mid(req), 'booth.update', { id: row.id, ...b }); res.json(row);
    }));

    r.get('/employees', ah(async (req, res) => {
      res.json(await q(`select u.id,u.name,u.username,u.mobile,u.email,u.status,u.booth_id,u.created_at,b.number booth_number,b.name booth_name,
        (select coalesce(sum(amount),0) from transactions t where t.employee_id=u.id and t.status='SUCCESS') collected,
        (select count(*)::int from transactions t where t.employee_id=u.id and t.status='SUCCESS') vehicles
        from users u left join toll_booths b on b.id=u.booth_id where u.role='EMPLOYEE' and u.merchant_id=$1 order by u.created_at desc`, [mid(req)]));
    }));
    const boothOk = async (id: string | null | undefined, m: string) => { if (id && !(await one('select 1 from toll_booths where id=$1 and merchant_id=$2', [id, m]))) throw new HttpError(400, 'Selected booth does not belong to this merchant'); };
    r.post('/employees', ah(async (req, res) => {
      const b = z.object({ name: z.string().min(2).max(80), mobile: z.string().regex(/^[0-9]{10}$/, 'Mobile must be 10 digits'), email: z.string().email().optional().or(z.literal('')), username: z.string().min(4).max(40).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(8).max(100), boothId: z.string().uuid() }).parse(req.body);
      await boothOk(b.boothId, mid(req));
      try {
        const row = await one(`insert into users(role,merchant_id,booth_id,name,username,email,mobile,password_hash) values('EMPLOYEE',$1,$2,$3,$4,$5,$6,$7) returning id,name,username`,
          [mid(req), b.boothId, b.name, b.username, b.email || null, b.mobile, bcrypt.hashSync(b.password, 12)]);
        await audit(req.user.id, mid(req), 'employee.create', row); res.status(201).json(row);
      } catch (e: any) { if (e.code === '23505') throw new HttpError(409, 'This username is already taken'); throw e; }
    }));
    r.patch('/employees/:id', ah(async (req, res) => {
      const b = z.object({ name: z.string().min(2).optional(), mobile: z.string().regex(/^[0-9]{10}$/).optional(), email: z.string().email().optional(), boothId: z.string().uuid().optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).parse(req.body);
      await boothOk(b.boothId, mid(req));
      const row = await one(`update users set name=coalesce($3,name), mobile=coalesce($4,mobile), email=coalesce($5,email), booth_id=coalesce($6,booth_id), status=coalesce($7,status),
        token_version = case when $7='INACTIVE' then token_version+1 else token_version end
        where id=$1 and merchant_id=$2 and role='EMPLOYEE' returning id,name,status`, [req.params.id, mid(req), b.name, b.mobile, b.email, b.boothId, b.status]);
      if (!row) throw new HttpError(404, 'Employee not found');
      await audit(req.user.id, mid(req), 'employee.update', { id: row.id, ...b }); res.json(row);
    }));
    r.post('/employees/:id/reset-password', ah(async (req, res) => {
      const b = z.object({ password: z.string().min(8).max(100) }).parse(req.body);
      const row = await one(`update users set password_hash=$3, token_version=token_version+1 where id=$1 and merchant_id=$2 and role='EMPLOYEE' returning id`, [req.params.id, mid(req), bcrypt.hashSync(b.password, 12)]);
      if (!row) throw new HttpError(404, 'Employee not found');
      await audit(req.user.id, mid(req), 'employee.reset_password', { id: row.id }); res.json({ ok: true });
    }));

    const txnFilter = (req: Request) => {
      const [f, t] = dateRange(req); const p: any[] = [mid(req), f, t]; let w = 'x.merchant_id=$1 and x.created_at>=$2 and x.created_at<$3';
      const add = (col: string, v: any) => { if (v) { p.push(v); w += ` and ${col}=$${p.length}`; } };
      add('x.booth_id', req.query.boothId); add('x.employee_id', req.query.employeeId); add('x.category', req.query.category);
      add('x.method', req.query.method); add('x.status', req.query.status);
      if (req.query.search) { p.push(`%${String(req.query.search).toUpperCase()}%`); w += ` and x.vehicle_no like $${p.length}`; }
      return { w, p };
    };
    const TXN_COLS = `x.id,x.txn_no,x.vehicle_no,x.category,x.scanner,x.amount,x.method,x.status,x.reference,x.created_at,b.number booth_number,u.name employee_name`;
    r.get('/transactions', ah(async (req, res) => {
      const { w, p } = txnFilter(req); const size = Math.min(100, Number(req.query.pageSize) || 25); const page = Math.max(1, Number(req.query.page) || 1);
      const sum = await one(`select count(*)::int n, ${SUMS} from transactions x where ${w}`, p);
      const rows = await q(`select ${TXN_COLS} from transactions x join toll_booths b on b.id=x.booth_id join users u on u.id=x.employee_id where ${w} order by x.created_at desc limit ${size} offset ${(page - 1) * size}`, p);
      res.json({ rows, total: sum.n, summary: sum, page, pageSize: size });
    }));
    r.get('/transactions/export.csv', ah(async (req, res) => {
      const { w, p } = txnFilter(req);
      const rows = await q(`select ${TXN_COLS} from transactions x join toll_booths b on b.id=x.booth_id join users u on u.id=x.employee_id where ${w} order by x.created_at desc limit 50000`, p);
      const esc = (v: any) => { let s = v instanceof Date ? v.toISOString() : String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
      const head = ['Txn No', 'Time (UTC)', 'Booth', 'Employee', 'Vehicle', 'Category', 'Scanner', 'Method', 'Status', 'Reference', 'Amount'];
      const body = rows.map(x => [x.txn_no, x.created_at, x.booth_number, x.employee_name, x.vehicle_no, x.category, x.scanner, x.method, x.status, x.reference, x.amount].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv'); res.setHeader('Content-Disposition', 'attachment; filename="transactions.csv"');
      res.send([head.join(','), ...body].join('\n'));
    }));

    r.get('/rates', ah(async (req, res) => res.json(await q('select category,amount from toll_rates where merchant_id=$1 order by amount', [mid(req)]))));
    r.put('/rates', ah(async (req, res) => {
      const b = z.object({ category: z.string().min(1), amount: z.coerce.number().min(0).max(100000) }).parse(req.body);
      const row = await one(`insert into toll_rates(merchant_id,category,amount) values($1,$2,$3) on conflict(merchant_id,category) do update set amount=excluded.amount returning *`, [mid(req), b.category, b.amount.toFixed(2)]);
      await audit(req.user.id, mid(req), 'rate.update', b); res.json(row);
    }));
    r.get('/subscription', ah(async (req, res) => {
      const row = await one(`select p.name plan, p.price, s.starts_at, s.expires_at, ${SUB_SQL} status, now() server_time
        from merchants m left join subscriptions s on s.merchant_id=m.id left join plans p on p.id=s.plan_id where m.id=$1`, [mid(req)]);
      res.json(row);
    }));
    return r;
  }

  // ---------- merchant panel ----------
  api.use('/merchant', authed, roles('MERCHANT'), tenantRouter(req => req.user.merchant_id));

  // ---------- super admin panel ----------
  const admin = Router(); api.use('/admin', authed, roles('SUPER_ADMIN', 'ADMIN'), admin);
  admin.get('/dashboard', perm('revenue.view'), ah(async (req, res) => {
    const [f, t] = dateRange(req); const s = await stats(null, f, t);
    const merchants = await one(`select count(*)::int total, count(*) filter(where m.status='ACTIVE' and (${SUB_SQL}) in ('ACTIVE','EXPIRING_SOON'))::int active,
      count(*) filter(where (${SUB_SQL})='EXPIRED')::int expired from merchants m left join subscriptions s on s.merchant_id=m.id where m.deleted_at is null`);
    const table = await q(`select m.id, m.business_name, (${SUB_SQL}) subscription_status,
      (select count(*)::int from toll_booths b where b.merchant_id=m.id) booths,
      (select count(*)::int from toll_booths b where b.merchant_id=m.id and b.status='ACTIVE') active_booths,
      coalesce(t.ok,0) vehicles, coalesce(t.cash,0) cash, coalesce(t.online,0) online, coalesce(t.total,0) turnover
      from merchants m left join subscriptions s on s.merchant_id=m.id
      left join (select merchant_id, ${SUMS} from transactions where created_at>=$1 and created_at<$2 group by merchant_id) t on t.merchant_id=m.id
      where m.deleted_at is null order by turnover desc`, [f, t]);
    res.json({ ...s, merchants, table });
  }));

  admin.get('/merchants', perm('merchants.view'), ah(async (_req, res) => {
    res.json(await q(`select m.*, (${SUB_SQL}) subscription_status, s.expires_at, u.username,
      (select count(*)::int from toll_booths b where b.merchant_id=m.id) booths,
      (select count(*)::int from users e where e.merchant_id=m.id and e.role='EMPLOYEE') employees
      from merchants m left join subscriptions s on s.merchant_id=m.id left join users u on u.merchant_id=m.id and u.role='MERCHANT'
      where m.deleted_at is null order by m.created_at desc`));
  }));
  admin.post('/merchants', perm('merchants.manage'), ah(async (req, res) => {
    const b = z.object({ businessName: z.string().min(2), contactPerson: z.string().min(2), mobile: z.string().regex(/^[0-9]{10}$/, 'Mobile must be 10 digits'), email: z.string().email().optional().or(z.literal('')),
      address: z.string().optional(), state: z.string().optional(), city: z.string().optional(), gst: z.string().max(15).optional(), username: z.string().min(4).regex(/^[a-zA-Z0-9._-]+$/), password: z.string().min(8) }).parse(req.body);
    try { const m = await createMerchantWithDefaults(b); await audit(req.user.id, m.id, 'merchant.create', { id: m.id }); res.status(201).json(m); }
    catch (e: any) { if (e.code === '23505') throw new HttpError(409, 'This username is already taken'); throw e; }
  }));
  admin.patch('/merchants/:id', perm('merchants.manage'), ah(async (req, res) => {
    const b = z.object({ businessName: z.string().min(2).optional(), contactPerson: z.string().optional(), mobile: z.string().regex(/^[0-9]{10}$/).optional(), email: z.string().email().optional(), address: z.string().optional(), state: z.string().optional(), city: z.string().optional(), gst: z.string().optional(), status: z.enum(['ACTIVE', 'SUSPENDED', 'DEACTIVATED']).optional() }).parse(req.body);
    const row = await one(`update merchants set business_name=coalesce($2,business_name), contact_person=coalesce($3,contact_person), mobile=coalesce($4,mobile), email=coalesce($5,email),
      address=coalesce($6,address), state=coalesce($7,state), city=coalesce($8,city), gst=coalesce($9,gst), status=coalesce($10,status) where id=$1 and deleted_at is null returning *`,
      [req.params.id, b.businessName, b.contactPerson, b.mobile, b.email, b.address, b.state, b.city, b.gst, b.status]);
    if (!row) throw new HttpError(404, 'Merchant not found');
    await audit(req.user.id, row.id, 'merchant.update', b); res.json(row);
  }));
  admin.delete('/merchants/:id', perm('merchants.manage'), ah(async (req, res) => { // soft delete: history is preserved
    const row = await one(`update merchants set deleted_at=now(), status='DEACTIVATED' where id=$1 and deleted_at is null returning id`, [req.params.id]);
    if (!row) throw new HttpError(404, 'Merchant not found');
    await q(`update users set status='INACTIVE', token_version=token_version+1 where merchant_id=$1`, [row.id]);
    await audit(req.user.id, row.id, 'merchant.archive'); res.json({ ok: true });
  }));
  admin.post('/merchants/:id/reset-password', perm('merchants.manage'), ah(async (req, res) => {
    const b = z.object({ password: z.string().min(8) }).parse(req.body);
    const row = await one(`update users set password_hash=$2, token_version=token_version+1 where merchant_id=$1 and role='MERCHANT' returning id`, [req.params.id, bcrypt.hashSync(b.password, 12)]);
    if (!row) throw new HttpError(404, 'Merchant not found');
    await audit(req.user.id, req.params.id, 'merchant.reset_password'); res.json({ ok: true });
  }));
  admin.get('/merchants/:id/logins', perm('merchants.view'), ah(async (req, res) => {
    res.json(await q(`select h.username,h.success,h.ip,h.created_at from login_history h join users u on u.id=h.user_id where u.merchant_id=$1 order by h.created_at desc limit 100`, [req.params.id]));
  }));
  // Admins get the full booth/employee/report toolset of any merchant.
  const asTenant = tenantRouter(req => req.params.mid);
  admin.use('/merchants/:mid', mw(async (req, _res) => {
    if (!z.string().uuid().safeParse(req.params.mid).success) throw new HttpError(400, 'Invalid merchant id');
    if (!(await one('select 1 from merchants where id=$1 and deleted_at is null', [req.params.mid]))) throw new HttpError(404, 'Merchant not found');
    const write = req.method !== 'GET';
    const need = write ? ['merchants.manage', 'booths.manage', 'employees.manage'] : ['merchants.view'];
    if (req.user.role !== 'SUPER_ADMIN' && !need.some(p => req.user.permissions.includes(p))) throw new HttpError(403, 'Your role does not include this permission');
  }) as any, asTenant);

  admin.get('/plans', perm('merchants.view', 'subscriptions.manage'), ah(async (_r, res) => res.json(await q('select * from plans order by duration_days'))));
  admin.post('/plans', perm('subscriptions.manage'), ah(async (req, res) => {
    const b = z.object({ name: z.string().min(2), price: z.coerce.number().min(0), durationDays: z.coerce.number().int().min(1) }).parse(req.body);
    res.status(201).json(await one('insert into plans(name,price,duration_days) values($1,$2,$3) returning *', [b.name, b.price.toFixed(2), b.durationDays]));
  }));
  admin.get('/subscriptions', perm('merchants.view', 'subscriptions.manage'), ah(async (_r, res) => {
    res.json(await q(`select m.id merchant_id, m.business_name, p.name plan, s.starts_at, s.expires_at, s.suspended, (${SUB_SQL}) status, now() server_time
      from merchants m left join subscriptions s on s.merchant_id=m.id left join plans p on p.id=s.plan_id where m.deleted_at is null order by s.expires_at nulls first`));
  }));
  admin.get('/subscriptions/:mid/history', perm('merchants.view', 'subscriptions.manage'), ah(async (req, res) => {
    res.json(await q(`select h.*, u.name admin_name from subscription_history h join users u on u.id=h.admin_id where h.merchant_id=$1 order by h.created_at desc`, [req.params.mid]));
  }));
  admin.post('/subscriptions/:mid', perm('subscriptions.manage'), ah(async (req, res) => {
    const b = z.object({ action: z.enum(['ASSIGN', 'RENEW', 'EXTEND', 'SUSPEND', 'REACTIVATE']), planId: z.string().uuid().optional(), startsAt: z.string().datetime().optional(), days: z.coerce.number().int().min(1).max(3650).optional() }).parse(req.body);
    const mid = req.params.mid;
    const out = await tx(async c => {
      if (!(await c.query('select 1 from merchants where id=$1 and deleted_at is null', [mid])).rowCount) throw new HttpError(404, 'Merchant not found');
      const prev = (await c.query('select * from subscriptions where merchant_id=$1 for update', [mid])).rows[0] || null;
      let next: any;
      if (b.action === 'ASSIGN' || b.action === 'RENEW') {
        const planId = b.planId || prev?.plan_id; if (!planId) throw new HttpError(400, 'Choose a plan');
        const plan = (await c.query('select * from plans where id=$1', [planId])).rows[0]; if (!plan) throw new HttpError(400, 'Plan not found');
        const start = b.startsAt ? new Date(b.startsAt) : (b.action === 'RENEW' && prev && new Date(prev.expires_at) > new Date() ? new Date(prev.expires_at) : new Date());
        const days = b.days || plan.duration_days;
        next = { plan_id: planId, starts_at: b.action === 'RENEW' && prev ? prev.starts_at : start, expires_at: new Date(start.getTime() + days * 86400e3), suspended: false };
      } else {
        if (!prev) throw new HttpError(400, 'This merchant has no subscription yet');
        if (b.action === 'EXTEND') { if (!b.days) throw new HttpError(400, 'Enter number of days'); const base = new Date(prev.expires_at) > new Date() ? new Date(prev.expires_at) : new Date(); next = { ...prev, expires_at: new Date(base.getTime() + b.days * 86400e3) }; }
        else next = { ...prev, suspended: b.action === 'SUSPEND' };
      }
      await c.query(`insert into subscriptions(merchant_id,plan_id,starts_at,expires_at,suspended) values($1,$2,$3,$4,$5)
        on conflict(merchant_id) do update set plan_id=$2,starts_at=$3,expires_at=$4,suspended=$5,updated_at=now()`, [mid, next.plan_id, next.starts_at, next.expires_at, next.suspended]);
      await c.query('insert into subscription_history(merchant_id,admin_id,action,previous,new) values($1,$2,$3,$4,$5)', [mid, req.user.id, b.action, prev, next]);
      return next;
    });
    res.json(out);
  }));

  // Admin management: super admin only
  admin.get('/admins', roles('SUPER_ADMIN'), ah(async (_r, res) => res.json(await q(`select id,name,username,email,title,role,permissions,status,created_at from users where role in ('SUPER_ADMIN','ADMIN') order by created_at`))));
  admin.get('/admins/presets', roles('SUPER_ADMIN'), (_r, res) => res.json(ROLE_PRESETS));
  admin.post('/admins', roles('SUPER_ADMIN'), ah(async (req, res) => {
    const b = z.object({ name: z.string().min(2), username: z.string().min(4).regex(/^[a-zA-Z0-9._-]+$/), email: z.string().email().optional(), password: z.string().min(8), title: z.string(), permissions: z.array(z.string()).optional() }).parse(req.body);
    const perms = b.permissions ?? ROLE_PRESETS[b.title]; if (!perms) throw new HttpError(400, 'Unknown role');
    try { res.status(201).json(await one(`insert into users(role,title,permissions,name,username,email,password_hash) values('ADMIN',$1,$2,$3,$4,$5,$6) returning id,name,username,title,permissions`, [b.title, perms, b.name, b.username, b.email || null, bcrypt.hashSync(b.password, 12)])); }
    catch (e: any) { if (e.code === '23505') throw new HttpError(409, 'This username is already taken'); throw e; }
  }));
  admin.patch('/admins/:id', roles('SUPER_ADMIN'), ah(async (req, res) => {
    const b = z.object({ title: z.string().optional(), permissions: z.array(z.string()).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), password: z.string().min(8).optional() }).parse(req.body);
    const perms = b.permissions ?? (b.title ? ROLE_PRESETS[b.title] : undefined);
    const row = await one(`update users set title=coalesce($2,title), permissions=coalesce($3,permissions), status=coalesce($4,status), password_hash=coalesce($5,password_hash),
      token_version=token_version+1 where id=$1 and role='ADMIN' returning id,name,title,permissions,status`, [req.params.id, b.title, perms, b.status, b.password ? bcrypt.hashSync(b.password, 12) : null]);
    if (!row) throw new HttpError(404, 'Administrator not found'); res.json(row);
  }));
  admin.get('/admins/:id/logins', roles('SUPER_ADMIN'), ah(async (req, res) => res.json(await q('select username,success,ip,created_at from login_history where user_id=$1 order by created_at desc limit 100', [req.params.id]))));

  // ---------- toll desk (Windows app) ----------
  const desk = Router(); api.use('/desk', authed, roles('EMPLOYEE'), desk);
  const subState = async (mid: string) => one(`select ${SUB_SQL} status, s.expires_at, now() server_time from merchants m left join subscriptions s on s.merchant_id=m.id where m.id=$1`, [mid]);

  desk.get('/config', ah(async (req, res) => {
    const u = req.user; const sub = await subState(u.merchant_id);
    const booth = await one('select id,number,name,location,status from toll_booths where id=$1', [u.booth_id]);
    const categories = await q('select category,amount from toll_rates where merchant_id=$1 order by amount', [u.merchant_id]);
    const scanners = await q('select name,kind from scanner_configs where merchant_id=$1 and active order by name', [u.merchant_id]);
    res.json({ employee: { id: u.id, name: u.name }, merchantName: u.business_name, booth, categories, scanners, subscription: sub, plateRegex: PLATE.source });
  }));

  desk.post('/transactions', ah(async (req, res) => {
    const b = z.object({
      vehicleNo: z.string().transform(s => s.toUpperCase().replace(/\s+/g, '')).refine(s => PLATE.test(s), 'Enter a valid vehicle number, e.g. MP09AB1234'),
      category: z.string().min(1), scanner: z.string().min(1), method: z.enum(['CASH', 'ONLINE']), status: z.enum(['SUCCESS', 'FAILED']),
      reference: z.string().max(80).optional(), idempotencyKey: z.string().min(8).max(80), confirmRepeat: z.boolean().optional(),
    }).parse(req.body);
    const u = req.user;
    const out = await tx(async c => {
      const dup = (await c.query('select * from transactions where idempotency_key=$1', [b.idempotencyKey])).rows[0];
      if (dup) { if (dup.employee_id !== u.id) throw new HttpError(409, 'Idempotency key already used'); return { row: dup, replay: true }; }
      const sub = (await c.query(`select ${SUB_SQL} status from merchants m left join subscriptions s on s.merchant_id=m.id where m.id=$1`, [u.merchant_id])).rows[0];
      if (!['ACTIVE', 'EXPIRING_SOON'].includes(sub.status)) throw new HttpError(403, 'SUBSCRIPTION EXPIRED. Collections are blocked. Contact your merchant.', 'SUBSCRIPTION_EXPIRED');
      const booth = (await c.query('select status from toll_booths where id=$1', [u.booth_id])).rows[0];
      if (!booth || booth.status !== 'ACTIVE') throw new HttpError(403, 'This toll booth is deactivated.', 'BOOTH_INACTIVE');
      const rate = (await c.query('select amount from toll_rates where merchant_id=$1 and category=$2', [u.merchant_id, b.category])).rows[0];
      if (!rate) throw new HttpError(400, 'Unknown vehicle category');
      if (!(await c.query('select 1 from scanner_configs where merchant_id=$1 and name=$2 and active', [u.merchant_id, b.scanner])).rowCount) throw new HttpError(400, 'Unknown scanner option');
      if (b.status === 'SUCCESS' && b.method === 'ONLINE' && !b.reference) throw new HttpError(422, 'A payment reference is required to mark an online payment as PAID', 'REFERENCE_REQUIRED');
      if (b.status === 'SUCCESS' && !b.confirmRepeat && (await c.query(`select 1 from transactions where booth_id=$1 and vehicle_no=$2 and status='SUCCESS' and created_at > now() - interval '2 minutes'`, [u.booth_id, b.vehicleNo])).rowCount)
        throw new HttpError(409, `${b.vehicleNo} was already collected in the last 2 minutes. Confirm to collect again.`, 'DUPLICATE_RECENT');
      const row = (await c.query(`insert into transactions(merchant_id,booth_id,employee_id,vehicle_no,category,scanner,amount,method,status,reference,idempotency_key)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`, [u.merchant_id, u.booth_id, u.id, b.vehicleNo, b.category, b.scanner, rate.amount, b.method, b.status, b.reference || null, b.idempotencyKey])).rows[0];
      return { row, replay: false };
    });
    res.status(out.replay ? 200 : 201).json(await receiptOf(out.row.id, u.id));
  }));
  async function receiptOf(id: string, employeeId: string) {
    const r = await one(`select x.*, b.number booth_number, b.name booth_name, m.business_name merchant_name, u.name employee_name
      from transactions x join toll_booths b on b.id=x.booth_id join merchants m on m.id=x.merchant_id join users u on u.id=x.employee_id where x.id=$1 and x.employee_id=$2`, [id, employeeId]);
    if (!r) throw new HttpError(404, 'Transaction not found'); return r;
  }
  desk.get('/transactions', ah(async (req, res) => {
    res.json(await q(`select id,txn_no,vehicle_no,category,amount,method,status,created_at,print_count from transactions where employee_id=$1 order by created_at desc limit 20`, [req.user.id]));
  }));
  desk.post('/transactions/:id/reprint', ah(async (req, res) => { // never creates a transaction
    const row = await one(`update transactions set print_count=print_count+1 where id=$1 and employee_id=$2 and status='SUCCESS' returning id`, [req.params.id, req.user.id]);
    if (!row) throw new HttpError(404, 'Only successful transactions can be reprinted');
    res.json(await receiptOf(row.id, req.user.id));
  }));

  app.use((_req, _res, next) => next(new HttpError(404, 'Not found')));
  app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
    if (e instanceof ZodError) return res.status(400).json({ error: e.issues[0]?.message || 'Invalid input', fields: e.issues.map(i => ({ path: i.path.join('.'), message: i.message })) });
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, code: e.code });
    if (e?.code === '22P02') return res.status(400).json({ error: 'Invalid identifier' });
    console.error(e); res.status(500).json({ error: 'Something went wrong on the server' });
  });
  return app;
}
