import { Router } from 'express';
import { Transaction } from './models.js';

export function enterpriseMerchantReportsRouter(merchantId: (req: any) => string) {
    const router = Router();

  function filters(req: any) {
const filter: any = { merchant_id: merchantId(req) };
    const dateClauses: any[] = [];

    // Report dates are interpreted as India Standard Time (UTC+05:30).
    const parseDay = (value: unknown, endOfDay = false) => {
      const day = String(value ?? '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;

      const date = new Date(
        `${day}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}+05:30`
      );
      return Number.isNaN(date.getTime()) ? null : date;
    };

    if (req.query.from) {
      const from = parseDay(req.query.from);
      if (from) {
        dateClauses.push({
          $or: [
            { created_at: { $gte: from } },
            { createdAt: { $gte: from } }
          ]
        });
      }
    }

    if (req.query.to) {
      const to = parseDay(req.query.to, true);
      if (to) {
        dateClauses.push({
          $or: [
            { created_at: { $lte: to } },
            { createdAt: { $lte: to } }
          ]
        });
      }
    }

    if (dateClauses.length) filter.$and = dateClauses;

    if (req.query.status) {
      filter.status = String(req.query.status).toUpperCase();
    }

    if (req.query.boothId) filter.booth_id = String(req.query.boothId);
    if (req.query.employeeId) filter.employee_id = String(req.query.employeeId);

    return filter;
  }

  const amount = (x: any) => {
    const n = Number(x.amount ?? x.total_amount ?? 0);
    return Number.isFinite(n) ? n : 0;
  };

  const paid = (x: any) =>
    String(x.status || '').toUpperCase() === 'SUCCESS';

  const method = (x: any) =>
    String(x.method || x.payment_method || x.payment_type || x.mode || 'UNKNOWN').toUpperCase();

  router.get('/transactions', async (req, res, next) => {
    try {
      const limit = Math.min(5000, Math.max(1, Number(req.query.limit) || 1000));
      const rows: any[] = await Transaction.find(filters(req))
        .sort({ created_at: -1 })
        .limit(limit)
        .lean();

      const successful = rows.filter(paid);
      const failed = rows.filter(x => !paid(x));

      res.json({
        success: true,
        summary: {
          total_transactions: rows.length,
          successful_transactions: successful.length,
          failed_transactions: failed.length,
          total_collection: Number(successful.reduce((s, x) => s + amount(x), 0).toFixed(2))
        },
        rows: rows.map(x => ({
          id: String(x._id),
          ticket_no: x.ticket_no || x.ticket_number || '',
          vehicle_number: x.vehicle_number || x.vehicle_no || '',
          vehicle_type: x.vehicle_type || '',
          booth_id: x.booth_id || '',
          employee_id: x.employee_id || x.toller_id || '',
          amount: amount(x),
          payment_method: method(x),
          status: x.status || '',
          created_at: x.created_at || x.createdAt || null
        }))
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/collection-summary', async (req, res, next) => {
    try {
      const rows: any[] = await Transaction.find(filters(req))
        .sort({ created_at: -1 })
        .limit(10000)
        .lean();

      const collected = rows.filter(paid);
      const summary: any = {
        transaction_count: collected.length,
        total_collection: 0,
        cash_collection: 0,
        online_collection: 0,
        by_payment_method: {},
        by_booth: {},
        by_employee: {},
        by_date: {}
      };

      for (const x of collected) {
        const value = amount(x);
        const payment = method(x);
        const booth = String(x.booth_id || 'UNASSIGNED');
        const employee = String(x.employee_id || x.toller_id || 'UNASSIGNED');
        const createdAt = x.created_at || x.createdAt;
        const date = createdAt
          ? new Intl.DateTimeFormat('en-CA', {
              timeZone: 'Asia/Kolkata',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit'
            }).format(new Date(createdAt))
          : 'UNKNOWN';

        summary.total_collection += value;

        if (payment.includes('CASH')) summary.cash_collection += value;
        else if (payment !== 'UNKNOWN') summary.online_collection += value;

        summary.by_payment_method[payment] =
          (summary.by_payment_method[payment] || 0) + value;
        summary.by_booth[booth] =
          (summary.by_booth[booth] || 0) + value;
        summary.by_employee[employee] =
          (summary.by_employee[employee] || 0) + value;
        summary.by_date[date] =
          (summary.by_date[date] || 0) + value;
      }

      for (const key of ['total_collection', 'cash_collection', 'online_collection']) {
        summary[key] = Number(summary[key].toFixed(2));
      }

      for (const key of ['by_payment_method', 'by_booth', 'by_employee', 'by_date']) {
        for (const name of Object.keys(summary[key])) {
          summary[key][name] = Number(summary[key][name].toFixed(2));
        }
      }

      res.json({ success: true, summary });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
