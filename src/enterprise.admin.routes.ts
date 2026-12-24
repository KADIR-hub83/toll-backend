import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {
  Merchant,
  Booth,
  User,
  Transaction,
} from './models.js';
import {
  Shift,
  CashReconciliation,
  CashHandover,
  RefundRequest,
  EnterpriseAlert,
  EnterpriseAuditEvent,
} from './enterprise.models.js';

const router = Router();

const ah = (fn: (req: Request, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res).catch(next);
  };

// Admin enterprise endpoints require explicit permissions.
router.use((req: any, res: Response, next: NextFunction) => {
  if (req.user?.role === 'SUPER_ADMIN') return next();

  const path = req.path;
  let required: string[] = [];

  if (path === '/dashboard') required = ['dashboard.view', 'revenue.view'];
  else if (path === '/merchant-financials') required = ['revenue.view'];
  else if (path === '/reconciliation') required = ['reconciliation.view'];
  else if (path === '/handovers') required = ['handover.approve'];
  else if (path === '/refunds') required = ['refunds.view'];
  else if (path === '/alerts') required = ['alerts.view'];
  else if (path === '/audit-logs') required = ['audit.view'];
  else if (path.startsWith('/reports/')) required = ['reports.view', 'revenue.view'];

  if (!required.length || required.some(p =>
    (req.user?.permissions || []).includes(p)
  )) return next();

  return res.status(403).json({
    error: 'Your administrator profile does not allow this action.',
    requiredPermissions: required
  });
});

function dateRange(req: Request) {
  const from = req.query.from ? new Date(String(req.query.from)) : new Date(new Date().setHours(0, 0, 0, 0));
  const to = req.query.to ? new Date(String(req.query.to)) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw Object.assign(new Error('Invalid date range'), { status: 400 });
  }
  return { $gte: from, $lte: to };
}

router.get('/dashboard', ah(async (_req, res) => {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);

  const [
    merchants,
    activeMerchants,
    booths,
    employees,
    today,
    methods,
    statuses,
    liveShifts,
    pendingRefunds,
    pendingReconciliations,
    unresolvedAlerts,
  ] = await Promise.all([
    Merchant.countDocuments({ deleted_at: null }),
    Merchant.countDocuments({ deleted_at: null, status: 'ACTIVE' }),
    Booth.countDocuments({}),
    User.countDocuments({ role: 'EMPLOYEE', status: 'ACTIVE' }),
    Transaction.aggregate([
      { $match: { created_at: { $gte: start }, status: 'SUCCESS' } },
      { $group: {
        _id: null,
        total: { $sum: '$amount' },
        count: { $sum: 1 },
      } },
    ]),
    Transaction.aggregate([
      { $match: { created_at: { $gte: start }, status: 'SUCCESS' } },
      { $group: { _id: '$method', amount: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]),
    Transaction.aggregate([
      { $match: { created_at: { $gte: start } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Shift.countDocuments({ status: 'OPEN' }),
    RefundRequest.countDocuments({ status: 'PENDING' }),
    CashReconciliation.countDocuments({ status: 'PENDING' }),
    EnterpriseAlert.countDocuments({ resolved: false }),
  ]);

  res.json({
    merchants,
    activeMerchants,
    inactiveMerchants: merchants - activeMerchants,
    booths,
    activeEmployees: employees,
    liveShifts,
    today: {
      collection: today[0]?.total || 0,
      transactions: today[0]?.count || 0,
      methods: methods.map((x: any) => ({
        method: x._id,
        amount: x.amount,
        count: x.count,
      })),
      statuses: statuses.map((x: any) => ({
        status: x._id,
        count: x.count,
      })),
    },
    pendingRefunds,
    pendingReconciliations,
    unresolvedAlerts,
  });
}));

router.get('/merchant-financials', ah(async (req, res) => {
  const range = dateRange(req);

  const rows = await Transaction.aggregate([
    { $match: { created_at: range, status: 'SUCCESS' } },
    { $group: {
      _id: '$merchant_id',
      collection: { $sum: '$amount' },
      transactions: { $sum: 1 },
      cash: {
        $sum: { $cond: [{ $eq: ['$method', 'CASH'] }, '$amount', 0] },
      },
      online: {
        $sum: { $cond: [{ $eq: ['$method', 'ONLINE'] }, '$amount', 0] },
      },
    } },
    { $sort: { collection: -1 } },
  ]);

  const ids = rows.map((x: any) => String(x._id));
  const merchantRows = await Merchant.find({ _id: { $in: ids } })
    .select('_id name business_name status')
    .lean();

  const byId = new Map(merchantRows.map((m: any) => [String(m._id), m]));

  res.json(rows.map((row: any) => ({
    merchant: byId.get(String(row._id)) || null,
    merchantId: String(row._id),
    collection: row.collection,
    transactions: row.transactions,
    cash: row.cash,
    online: row.online,
  })));
}));

router.get('/reconciliation', ah(async (req, res) => {
  const filter: any = {};
  if (req.query.status) filter.status = String(req.query.status).toUpperCase();

  const rows = await CashReconciliation.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(req.query.limit) || 100, 500))
    .lean();

  res.json(rows);
}));

router.get('/handovers', ah(async (req, res) => {
  const filter: any = {};
  if (req.query.status) filter.status = String(req.query.status).toUpperCase();

  const rows = await CashHandover.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(req.query.limit) || 100, 500))
    .lean();

  res.json(rows);
}));

router.get('/refunds', ah(async (req, res) => {
  const filter: any = {};
  if (req.query.status) filter.status = String(req.query.status).toUpperCase();

  const rows = await RefundRequest.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(req.query.limit) || 100, 500))
    .lean();

  res.json(rows);
}));

router.get('/alerts', ah(async (req, res) => {
  const filter: any = {};
  if (req.query.severity) filter.severity = String(req.query.severity).toUpperCase();
  if (req.query.type) filter.type = String(req.query.type).toUpperCase();
  if (req.query.unresolved === 'true') filter.resolved = false;

  const rows = await EnterpriseAlert.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(req.query.limit) || 100, 500))
    .lean();

  res.json(rows);
}));

router.get('/audit-logs', ah(async (req, res) => {
  const filter: any = {};
  if (req.query.merchantId) filter.merchant_id = String(req.query.merchantId);
  if (req.query.actorId) filter.actor_id = String(req.query.actorId);
  if (req.query.action) filter.action = String(req.query.action);

  const rows = await EnterpriseAuditEvent.find(filter)
    .sort({ createdAt: -1 })
    .limit(Math.min(Number(req.query.limit) || 100, 500))
    .lean();

  res.json(rows);
}));

router.get('/reports/transactions', ah(async (req, res) => {
  const range = dateRange(req);
  const match: any = { created_at: range };
  if (req.query.merchantId) match.merchant_id = String(req.query.merchantId);
  if (req.query.status) match.status = String(req.query.status).toUpperCase();
  if (req.query.method) match.method = String(req.query.method).toUpperCase();

  const rows = await Transaction.find(match)
    .sort({ created_at: -1 })
    .limit(Math.min(Number(req.query.limit) || 500, 2000))
    .lean();

  res.json({
    count: rows.length,
    rows,
  });
}));

router.get('/reports/collection-summary', ah(async (req, res) => {
  const range = dateRange(req);
  const match: any = { created_at: range };
  if (req.query.merchantId) match.merchant_id = String(req.query.merchantId);

  const [summary] = await Transaction.aggregate([
    { $match: match },
    { $group: {
      _id: null,
      totalTransactions: { $sum: 1 },
      successfulTransactions: {
        $sum: { $cond: [{ $eq: ['$status', 'SUCCESS'] }, 1, 0] },
      },
      failedTransactions: {
        $sum: { $cond: [{ $eq: ['$status', 'FAILED'] }, 1, 0] },
      },
      successfulCollection: {
        $sum: { $cond: [{ $eq: ['$status', 'SUCCESS'] }, '$amount', 0] },
      },
      cashCollection: {
        $sum: {
          $cond: [
            { $and: [{ $eq: ['$status', 'SUCCESS'] }, { $eq: ['$method', 'CASH'] }] },
            '$amount',
            0,
          ],
        },
      },
      onlineCollection: {
        $sum: {
          $cond: [
            { $and: [{ $eq: ['$status', 'SUCCESS'] }, { $eq: ['$method', 'ONLINE'] }] },
            '$amount',
            0,
          ],
        },
      },
    } },
  ]);

  res.json(summary || {
    totalTransactions: 0,
    successfulTransactions: 0,
    failedTransactions: 0,
    successfulCollection: 0,
    cashCollection: 0,
    onlineCollection: 0,
  });
}));

export function enterpriseAdminRouter() {
  return router;
}
