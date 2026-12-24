import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { timingSafeEqual } from 'node:crypto';
import {
  Shift,
  Attendance,
  CashHandover,
  CashReconciliation,
  RefundRequest,
  RefundBalance,
  EnterpriseAlert,
  EnterpriseNotification,
  EnterpriseAuditEvent,
} from './enterprise.models.js';
import { Transaction } from './models.js';

type Resolver = (req: any) => string;

export function enterpriseRouter(resolveMerchantId: Resolver) {
  const r = Router();

  // Express 4 does not automatically forward rejected async route promises.
  const ah = (fn: (req: any, res: Response) => Promise<any>) =>
    (req: Request, res: Response, next: NextFunction) => {
      void fn(req, res).catch(next);
    };


  const merchant = (req: any) => resolveMerchantId(req);
  const actor = (req: any) => String(req.user.id);
  const fail = (res: Response, status: number, message: string) =>
    res.status(status).json({ error: message });

  const can = (req: any, permission: string) =>
    req.user?.role === 'SUPER_ADMIN' ||
    (req.user?.permissions || []).includes(permission);

  // Enforce permissions at the API boundary, not only in the UI.
  r.use((req: any, res: Response, next: any) => {
    if (req.user?.role === 'SUPER_ADMIN') return next();

    const path = req.path;
    const method = req.method.toUpperCase();
    let required: string[] = [];

    if (path === '/shifts' && method === 'GET') required = ['shifts.view'];
    else if ((path === '/shifts/open' || path.match(/^\/shifts\/[^/]+\/close$/)) && method === 'POST') required = ['shifts.manage'];
    else if (path === '/attendance' && method === 'GET') required = ['attendance.view'];
    else if (path === '/attendance/check-in' && method === 'POST') required = ['attendance.checkin', 'attendance.manage'];
    else if (path === '/attendance/check-out' && method === 'POST') required = ['attendance.checkout', 'attendance.manage'];
    else if (path === '/cash-handovers' && method === 'GET') required = ['handover.create', 'handover.approve'];
    else if (path === '/cash-handovers' && method === 'POST') required = ['handover.create'];
    else if (path.match(/^\/cash-handovers\/[^/]+\/review$/) && method === 'POST') required = ['handover.approve'];
    else if (path === '/reconciliations' && method === 'GET') required = ['reconciliation.view'];
    else if (path === '/reconciliations' && method === 'POST') required = ['reconciliation.prepare', 'reconciliation.approve'];
    else if (path.match(/^\/reconciliations\/[^/]+\/review$/) && method === 'POST') required = ['reconciliation.approve'];
    else if (path === '/refunds' && method === 'GET') required = ['refunds.view'];
    else if (path === '/refunds' && method === 'POST') required = ['refunds.view', 'refunds.approve'];
    else if (path.match(/^\/refunds\/[^/]+\/(review|complete)$/)) required = ['refunds.approve'];
    else if (path === '/alerts' || path.startsWith('/alerts/')) required = ['alerts.view'];
    else if (path === '/notifications' || path.startsWith('/notifications/')) required = ['dashboard.view'];

    if (!required.length || required.some(permission =>
      (req.user?.permissions || []).includes(permission)
    )) return next();

    return res.status(403).json({
      error: 'Your access profile does not allow this action.',
      requiredPermissions: required
    });
  });

  const audit = async (
    req: any,
    action: string,
    targetType: string,
    targetId: string,
    before: any = null,
    after: any = null,
  ) => {
    await EnterpriseAuditEvent.create({
      merchant_id: merchant(req),
      actor_id: actor(req),
      actor_role: req.user.role,
      action,
      target_type: targetType,
      target_id: targetId,
      before,
      after,
      ip: req.ip || '',
    });
  };

  // --------------------------------------------------
  // SHIFT MANAGEMENT
  // --------------------------------------------------

  r.get('/shifts', ah(async (req: any, res) => {
    const filter: any = { merchant_id: merchant(req) };

    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.employeeId) filter.employee_id = String(req.query.employeeId);
    if (req.query.boothId) filter.booth_id = String(req.query.boothId);

    const rows = await Shift.find(filter)
      .sort({ started_at: -1 })
      .limit(500)
      .lean();

    res.json(rows);
  }));

  r.post('/shifts/open', ah(async (req: any, res) => {
    const body = z.object({
      boothId: z.string().min(1),
      openingCash: z.coerce.number().min(0).default(0),
      shiftCode: z.string().min(1).max(40),
      notes: z.string().max(500).optional(),
    }).parse(req.body);

    const mid = merchant(req);
    const employeeId = actor(req);

    const existing = await Shift.findOne({
      merchant_id: mid,
      employee_id: employeeId,
      booth_id: body.boothId,
      status: 'OPEN',
    });

    if (existing) {
      return fail(res, 409, 'An open shift already exists for this employee and booth');
    }

    const row = await Shift.create({
      merchant_id: mid,
      booth_id: body.boothId,
      employee_id: employeeId,
      shift_code: body.shiftCode,
      opening_cash: body.openingCash,
      notes: body.notes || '',
      status: 'OPEN',
      started_at: new Date(),
    });

    await audit(req, 'shift.open', 'shift', String(row._id), null, row.toObject());

    res.status(201).json(row);
  }));

  r.post('/shifts/:id/close', ah(async (req: any, res) => {
    const body = z.object({
      closingCash: z.coerce.number().min(0),
      notes: z.string().max(500).optional(),
    }).parse(req.body);

    const mid = merchant(req);

    const shift: any = await Shift.findOne({
      _id: req.params.id,
      merchant_id: mid,
      status: 'OPEN',
    });

    if (!shift) return fail(res, 404, 'Open shift not found');

    if (
      shift.employee_id !== actor(req) &&
      !can(req, 'shifts.manage')
    ) {
      return fail(res, 403, 'You cannot close another employee shift');
    }

    const cashTransactions: any[] = await Transaction.find({
      merchant_id: mid,
      booth_id: shift.booth_id,
      employee_id: shift.employee_id,
      method: 'CASH',
      status: 'SUCCESS',
      created_at: {
        $gte: shift.started_at,
        $lte: new Date(),
      },
    }).select('amount').lean();

    const collected = cashTransactions.reduce(
      (sum, tx) => sum + Number(tx.amount || 0), 0
    );

    const expected = Number(shift.opening_cash || 0) + collected;
    const difference = body.closingCash - expected;

    shift.collected_cash = collected;
    shift.expected_cash = expected;
    shift.closing_cash = body.closingCash;
    shift.cash_difference = difference;
    shift.ended_at = new Date();
    shift.status = 'CLOSED';
    shift.closed_by = actor(req);
    shift.notes = body.notes || shift.notes;

    await shift.save();

    await audit(req, 'shift.close', 'shift', String(shift._id), null, {
      expected,
      actual: body.closingCash,
      difference,
    });

    res.json({
      shift,
      reconciliation: {
        expectedCash: expected,
        actualCash: body.closingCash,
        difference,
      },
    });
  }));

  // --------------------------------------------------
  // ATTENDANCE
  // --------------------------------------------------

  r.get('/attendance', ah(async (req: any, res) => {
    const filter: any = { merchant_id: merchant(req) };

    if (req.query.employeeId) filter.employee_id = String(req.query.employeeId);

    if (req.query.from || req.query.to) {
      filter.event_at = {};
      if (req.query.from) filter.event_at.$gte = new Date(String(req.query.from));
      if (req.query.to) filter.event_at.$lte = new Date(String(req.query.to));
    }

    const rows = await Attendance.find(filter)
      .sort({ event_at: -1 })
      .limit(1000)
      .lean();

    res.json(rows);
  }));

  r.post('/attendance/check-in', ah(async (req: any, res) => {
    const body = z.object({
      boothId: z.string().min(1),
      shiftId: z.string().optional(),
      deviceId: z.string().max(150).optional(),
    }).parse(req.body);

    const mid = merchant(req);
    const employeeId = actor(req);

    const previous = await Attendance.findOne({
      merchant_id: mid,
      employee_id: employeeId,
      event: 'CHECK_IN',
    }).sort({ event_at: -1 }).lean();

    if (previous) {
      const checkout = await Attendance.findOne({
        merchant_id: mid,
        employee_id: employeeId,
        event: 'CHECK_OUT',
        event_at: { $gt: previous.event_at },
      });

      if (!checkout) return fail(res, 409, 'Employee is already checked in');
    }

    const row = await Attendance.create({
      merchant_id: mid,
      booth_id: body.boothId,
      employee_id: employeeId,
      shift_id: body.shiftId || '',
      event: 'CHECK_IN',
      event_at: new Date(),
      device_id: body.deviceId || '',
    });

    await audit(req, 'attendance.check_in', 'attendance', String(row._id));

    res.status(201).json(row);
  }));

  r.post('/attendance/check-out', ah(async (req: any, res) => {
    const body = z.object({
      notes: z.string().max(500).optional(),
    }).parse(req.body);

    const mid = merchant(req);
    const employeeId = actor(req);

    const latest = await Attendance.findOne({
      merchant_id: mid,
      employee_id: employeeId,
    }).sort({ event_at: -1 }).lean();

    if (!latest || latest.event !== 'CHECK_IN') {
      return fail(res, 409, 'Employee is not checked in');
    }

    const row = await Attendance.create({
      merchant_id: mid,
      booth_id: latest.booth_id,
      employee_id: employeeId,
      shift_id: latest.shift_id,
      event: 'CHECK_OUT',
      event_at: new Date(),
      notes: body.notes || '',
    });

    await audit(req, 'attendance.check_out', 'attendance', String(row._id));

    res.status(201).json(row);
  }));

  // --------------------------------------------------
  // CASH HANDOVER
  // --------------------------------------------------

  r.get('/cash-handovers', ah(async (req: any, res) => {
    const rows = await CashHandover.find({
      merchant_id: merchant(req),
    }).sort({ createdAt: -1 }).limit(500).lean();

    res.json(rows);
  }));

  r.post('/cash-handovers', ah(async (req: any, res) => {
    const body = z.object({
      shiftId: z.string().min(1),
      amount: z.coerce.number().positive(),
      toEmployeeId: z.string().optional(),
      denomination: z.record(z.string(), z.number().int().min(0)).optional(),
      notes: z.string().max(500).optional(),
    }).parse(req.body);

    const mid = merchant(req);

    const shift = await Shift.findOne({
      _id: body.shiftId,
      merchant_id: mid,
    }).lean();

    if (!shift) return fail(res, 404, 'Shift not found');

    const row = await CashHandover.create({
      merchant_id: mid,
      booth_id: shift.booth_id,
      shift_id: body.shiftId,
      from_employee_id: actor(req),
      to_employee_id: body.toEmployeeId || '',
      amount: body.amount,
      denomination: body.denomination || {},
      notes: body.notes || '',
      status: 'PENDING',
    });

    await audit(req, 'cash_handover.create', 'cash_handover', String(row._id));

    res.status(201).json(row);
  }));

  r.post('/cash-handovers/:id/review', ah(async (req: any, res) => {
    if (!can(req, 'handover.approve')) {
      return fail(res, 403, 'Cash handover review permission required');
    }

    const body = z.object({
      decision: z.enum(['ACCEPTED', 'REJECTED']),
      notes: z.string().max(500).optional(),
    }).parse(req.body);

    const now = new Date();
    const row: any = await CashHandover.findOneAndUpdate(
      {
        _id: req.params.id,
        merchant_id: merchant(req),
        status: 'PENDING',
      },
      {
        $set: {
          status: body.decision,
          supervisor_id: actor(req),
          reference: body.notes || '',
          ...(body.decision === 'ACCEPTED'
            ? { accepted_at: now }
            : { rejected_at: now }),
        },
      },
      { new: true }
    );

    if (!row) return fail(res, 409, 'Handover is no longer pending');

    await audit(req, 'cash_handover.review', 'cash_handover', String(row._id), null, {
      decision: body.decision,
    });

    res.json(row);
  }));

  // --------------------------------------------------
  // CASH RECONCILIATION
  // --------------------------------------------------

  r.get('/reconciliations', ah(async (req: any, res) => {
    const rows = await CashReconciliation.find({
      merchant_id: merchant(req),
    }).sort({ createdAt: -1 }).limit(500).lean();

    res.json(rows);
  }));

  r.post('/reconciliations', ah(async (req: any, res) => {
    const body = z.object({
      shiftId: z.string().min(1),
      actualCash: z.coerce.number().min(0),
    }).parse(req.body);

    const mid = merchant(req);

    const shift: any = await Shift.findOne({
      _id: body.shiftId,
      merchant_id: mid,
      status: 'CLOSED',
    }).lean();

    if (!shift) return fail(res, 404, 'Closed shift not found');

    const acceptedHandovers = await CashHandover.find({
      merchant_id: mid,
      shift_id: String(shift._id),
      status: 'ACCEPTED',
    }).select('amount').lean();

    const handoverTotal = acceptedHandovers.reduce(
      (sum: number, item: any) => sum + Number(item.amount || 0), 0
    );

    const expected = Number(shift.expected_cash || 0);
    const actual = body.actualCash;
    const difference = actual - expected;

    try {
      const row = await CashReconciliation.create({
        merchant_id: mid,
        booth_id: shift.booth_id,
        shift_id: String(shift._id),
        employee_id: shift.employee_id,
        prepared_by: actor(req),
        opening_cash: shift.opening_cash,
        cash_collected: shift.collected_cash,
        cash_handover: handoverTotal,
        expected_cash: expected,
        actual_cash: actual,
        difference,
        status: 'PENDING',
      });

      await audit(req, 'reconciliation.submit', 'reconciliation', String(row._id));

      res.status(201).json(row);
    } catch (error: any) {
      if (error.code === 11000) {
        return fail(res, 409, 'Reconciliation already submitted for this shift');
      }
      throw error;
    }
  }));

  r.post('/reconciliations/:id/review', ah(async (req: any, res) => {
    if (!can(req, 'reconciliation.approve')) {
      return fail(res, 403, 'Reconciliation approval permission required');
    }

    const body = z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      note: z.string().max(500).optional(),
    }).parse(req.body);

    const row: any = await CashReconciliation.findOneAndUpdate(
      {
        _id: req.params.id,
        merchant_id: merchant(req),
        status: 'PENDING',
      },
      {
        $set: {
          status: body.decision,
          reviewed_by: actor(req),
          review_note: body.note || '',
          reviewed_at: new Date(),
        },
      },
      { new: true }
    );

    if (!row) return fail(res, 409, 'Reconciliation is no longer pending');

    await audit(req, 'reconciliation.review', 'reconciliation', String(row._id), null, {
      decision: body.decision,
    });

    res.json(row);
  }));

  // --------------------------------------------------
  // REFUND REQUESTS - ORIGINAL TRANSACTION IS IMMUTABLE
  // --------------------------------------------------

  r.get('/refunds', ah(async (req: any, res) => {
    const rows = await RefundRequest.find({
      merchant_id: merchant(req),
    }).sort({ createdAt: -1 }).limit(500).lean();

    res.json(rows);
  }));

  r.post('/refunds', ah(async (req: any, res) => {
    const body = z.object({
      transactionId: z.string().min(1),
      amount: z.coerce.number().positive(),
      reason: z.string().min(3).max(500),
      idempotencyKey: z.string().min(8).max(150),
    }).parse(req.body);

    const mid = merchant(req);

    const txn: any = await Transaction.findOne({
      _id: body.transactionId,
      merchant_id: mid,
      status: 'SUCCESS',
    }).lean();

    if (!txn) return fail(res, 404, 'Successful transaction not found');

    const existing = await RefundRequest.findOne({
      merchant_id: mid,
      idempotency_key: body.idempotencyKey,
    });

    if (existing) {
      if (String(existing.transaction_id) !== String(txn._id) ||
          Number(existing.amount) !== body.amount) {
        return fail(res, 409, 'Idempotency key was already used for a different refund');
      }
      return res.json(existing);
    }

    // Include refunds created before the balance model was introduced.
    const legacyRefunds: any[] = await RefundRequest.find({
      merchant_id: mid,
      transaction_id: String(txn._id),
      status: { $in: ['PENDING', 'APPROVED', 'COMPLETED'] },
    }).select('amount').lean();

    const legacyReserved = legacyRefunds.reduce(
      (sum: number, item: any) => sum + Number(item.amount || 0), 0
    );

    // Create the balance once. Concurrent upsert collisions are safe because
    // the compound unique index permits only one balance per transaction.
    try {
      await RefundBalance.updateOne(
        { merchant_id: mid, transaction_id: String(txn._id) },
        { $setOnInsert: {
          merchant_id: mid,
          transaction_id: String(txn._id),
          original_amount: Number(txn.amount),
          reserved_amount: legacyReserved,
        } },
        { upsert: true }
      );
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
    }

    // MongoDB performs this conditional increment atomically. Concurrent
    // requests cannot reserve more than the original transaction amount.
    const balance: any = await RefundBalance.findOneAndUpdate(
      {
        merchant_id: mid,
        transaction_id: String(txn._id),
        $expr: {
          $lte: [
            { $add: ['$reserved_amount', body.amount] },
            '$original_amount',
          ],
        },
      },
      { $inc: { reserved_amount: body.amount } },
      { new: true }
    );

    if (!balance) {
      return fail(res, 400, 'Total requested and completed refunds would exceed transaction amount');
    }

    let row: any;
    try {
      row = await RefundRequest.create({
        merchant_id: mid,
        booth_id: txn.booth_id,
        transaction_id: String(txn._id),
        employee_id: txn.employee_id,
        requested_by: actor(req),
        amount: body.amount,
        reason: body.reason,
        idempotency_key: body.idempotencyKey,
        status: 'PENDING',
      });
    } catch (error: any) {
      // Release this reservation if request creation failed.
      await RefundBalance.updateOne(
        {
          merchant_id: mid,
          transaction_id: String(txn._id),
          reserved_amount: { $gte: body.amount },
        },
        { $inc: { reserved_amount: -body.amount } }
      );

      if (error?.code === 11000) {
        const replay: any = await RefundRequest.findOne({
          merchant_id: mid,
          idempotency_key: body.idempotencyKey,
        });
        if (replay) {
          if (
            String(replay.transaction_id) !== String(txn._id) ||
            Number(replay.amount) !== body.amount
          ) {
            return fail(res, 409, 'Idempotency key was already used for a different refund');
          }
          return res.json(replay);
        }
        return fail(res, 409, 'Refund idempotency conflict');
      }
      throw error;
    }

    await audit(req, 'refund.request', 'refund', String(row._id));

    res.status(201).json(row);
  }));

  r.post('/refunds/:id/review', ah(async (req: any, res) => {
    if (!can(req, 'refunds.approve')) {
      return fail(res, 403, 'Refund review permission required');
    }

    const body = z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      note: z.string().max(500).optional(),
    }).parse(req.body);

    const row: any = await RefundRequest.findOneAndUpdate(
      {
        _id: req.params.id,
        merchant_id: merchant(req),
        status: 'PENDING',
      },
      {
        $set: {
          status: body.decision,
          reviewed_by: actor(req),
          review_note: body.note || '',
          reviewed_at: new Date(),
        },
      },
      { new: true }
    );

    if (!row) return fail(res, 409, 'Refund request is no longer pending');

    if (body.decision === 'REJECTED') {
      const released = await RefundBalance.updateOne(
        {
          merchant_id: merchant(req),
          transaction_id: String(row.transaction_id),
          reserved_amount: { $gte: Number(row.amount) },
        },
        { $inc: { reserved_amount: -Number(row.amount) } }
      );

      if (!released.modifiedCount) {
        return fail(res, 409, 'Refund rejected, but its reserved balance needs reconciliation');
      }
    }

    await audit(req, 'refund.review', 'refund', String(row._id), null, {
      decision: body.decision,
    });

    res.json(row);
  }));

  // Completion is a separate operation. A gateway refund must be verified
  // before this endpoint is called by a trusted payment integration.
  // Keep the reservation consumed after completion to prevent a second refund.
  r.post('/refunds/:id/complete', ah(async (req: any, res) => {
    if (!can(req, 'refunds.approve')) {
      return fail(res, 403, 'Refund management permission required');
    }

    const verificationSecret = process.env.REFUND_VERIFICATION_SECRET;
    const suppliedSecret = String(req.headers['x-refund-verification-secret'] || '');

    if (!verificationSecret) {
      return fail(res, 503, 'Refund verification integration is not configured');
    }

    if (suppliedSecret.length !== verificationSecret.length ||
        !timingSafeEqual(
          Buffer.from(suppliedSecret),
          Buffer.from(verificationSecret)
        )) {
      return fail(res, 403, 'Trusted refund verification required');
    }

    const body = z.object({
      gatewayReference: z.string().min(1).max(200),
    }).parse(req.body);

    // Idempotent retry: the same verified gateway reference must not
    // execute a second completion or create a duplicate financial record.
    const alreadyCompleted: any = await RefundRequest.findOne({
      _id: req.params.id,
      merchant_id: merchant(req),
      status: 'COMPLETED',
    });

    if (alreadyCompleted) {
      if (alreadyCompleted.gateway_reference !== body.gatewayReference) {
        return fail(res, 409, 'Refund was already completed with a different gateway reference');
      }
      return res.json(alreadyCompleted);
    }

    const row: any = await RefundRequest.findOneAndUpdate(
      {
        _id: req.params.id,
        merchant_id: merchant(req),
        status: 'APPROVED',
      },
      {
        $set: {
          status: 'COMPLETED',
          gateway_reference: body.gatewayReference,
          completed_at: new Date(),
        },
      },
      { new: true }
    );

    if (!row) return fail(res, 409, 'Refund is not approved or has already been completed');

    await audit(req, 'refund.complete', 'refund', String(row._id));

    res.json(row);
  }));

  // --------------------------------------------------
  // ALERTS AND NOTIFICATIONS
  // --------------------------------------------------

  r.get('/alerts', ah(async (req: any, res) => {
    const filter: any = { merchant_id: merchant(req) };
    if (req.query.unresolved === 'true') filter.is_resolved = false;

    const rows = await EnterpriseAlert.find(filter)
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();

    res.json(rows);
  }));

  r.patch('/alerts/:id', ah(async (req: any, res) => {
    const body = z.object({
      read: z.boolean().optional(),
      resolved: z.boolean().optional(),
    }).refine(x => x.read !== undefined || x.resolved !== undefined).parse(req.body);

    const update: any = {};
    if (body.read !== undefined) update.is_read = body.read;
    if (body.resolved !== undefined) {
      update.is_resolved = body.resolved;
      update.resolved_by = body.resolved ? actor(req) : '';
      update.resolved_at = body.resolved ? new Date() : null;
    }

    const row = await EnterpriseAlert.findOneAndUpdate(
      { _id: req.params.id, merchant_id: merchant(req) },
      { $set: update },
      { new: true },
    );

    if (!row) return fail(res, 404, 'Alert not found');

    await audit(req, 'alert.update', 'alert', String(row._id), null, update);

    res.json(row);
  }));

  r.get('/notifications', ah(async (req: any, res) => {
    const rows = await EnterpriseNotification.find({
      recipient_id: actor(req),
      merchant_id: merchant(req),
    }).sort({ createdAt: -1 }).limit(200).lean();

    res.json(rows);
  }));

  r.patch('/notifications/:id/read', ah(async (req: any, res) => {
    const row = await EnterpriseNotification.findOneAndUpdate(
      {
        _id: req.params.id,
        recipient_id: actor(req),
        merchant_id: merchant(req),
        read_at: null,
      },
      { $set: { read_at: new Date() } },
      { new: true },
    );

    if (!row) return fail(res, 404, 'Unread notification not found');

    res.json(row);
  }));

  return r;
}
