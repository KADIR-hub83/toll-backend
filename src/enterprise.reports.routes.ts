import { Router } from 'express';
import { Transaction } from './models.js';

export function enterpriseReportsRouter() {
  const router = Router();

  function getDateFilter(req: any) {
    const filter: any = {};

    if (req.query.from || req.query.to) {
      filter.created_at = {};
      if (req.query.from) {
        const from = new Date(String(req.query.from));
        if (!Number.isNaN(from.getTime())) filter.created_at.$gte = from;
      }
      if (req.query.to) {
        const to = new Date(String(req.query.to));
        if (!Number.isNaN(to.getTime())) {
          to.setHours(23, 59, 59, 999);
          filter.created_at.$lte = to;
        }
      }
    }

    if (req.query.merchantId) {
      filter.merchant_id = String(req.query.merchantId);
    }

    if (req.query.status) {
      filter.status = String(req.query.status).toUpperCase();
    }

    return filter;
  }

  function amountOf(row: any): number {
    const amount = Number(row.amount ?? row.total_amount ?? 0);
    return Number.isFinite(amount) ? amount : 0;
  }

  function isCollected(row: any): boolean {
    const status = String(row.status || '').toUpperCase();
    return ['SUCCESS', 'PAID', 'COMPLETED'].includes(status);
  }

  function paymentType(row: any): string {
    return String(row.payment_method || row.payment_type || row.mode || 'UNKNOWN').toUpperCase();
  }

  router.get('/transactions', async (req, res, next) => {
    try {
      const filter = getDateFilter(req);
      const limit = Math.min(5000, Math.max(1, Number(req.query.limit) || 1000));

      const transactions = await Transaction.find(filter)
        .sort({ created_at: -1 })
        .limit(limit)
        .lean();

      const rows = transactions.map((item: any) => ({
        id: String(item._id || item.id || ''),
        ticket_no: item.ticket_no || item.ticket_number || '',
        vehicle_number: item.vehicle_number || item.vehicle_no || '',
        vehicle_type: item.vehicle_type || '',
        merchant_id: item.merchant_id || '',
        plaza_id: item.plaza_id || '',
        booth_id: item.booth_id || '',
        employee_id: item.employee_id || item.toller_id || '',
        amount: amountOf(item),
        payment_method: paymentType(item),
        status: item.status || '',
        created_at: item.created_at || item.createdAt || null
      }));

      const successful = transactions.filter(isCollected);
      const totalCollection = successful.reduce((sum: number, item: any) => sum + amountOf(item), 0);

      res.json({
        success: true,
        summary: {
          total_transactions: transactions.length,
          successful_transactions: successful.length,
          failed_transactions: transactions.length - successful.length,
          total_collection: Number(totalCollection.toFixed(2))
        },
        rows
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/collection-summary', async (req, res, next) => {
    try {
      const filter = getDateFilter(req);
      const transactions = await Transaction.find(filter)
        .sort({ created_at: -1 })
        .limit(10000)
        .lean();

      const collected = transactions.filter(isCollected);
      const merchants = new Map<string, any>();

      for (const item of collected as any[]) {
        const merchantId = String(item.merchant_id || 'UNKNOWN');
        const payment = paymentType(item);
        const amount = amountOf(item);

        if (!merchants.has(merchantId)) {
          merchants.set(merchantId, {
            merchant_id: merchantId,
            transaction_count: 0,
            total_collection: 0,
            cash_collection: 0,
            online_collection: 0
          });
        }

        const row = merchants.get(merchantId);
        row.transaction_count += 1;
        row.total_collection += amount;

        if (payment.includes('CASH')) {
          row.cash_collection += amount;
        } else if (payment !== 'UNKNOWN') {
          row.online_collection += amount;
        }
      }

      const rows = Array.from(merchants.values()).map(row => ({
        ...row,
        total_collection: Number(row.total_collection.toFixed(2)),
        cash_collection: Number(row.cash_collection.toFixed(2)),
        online_collection: Number(row.online_collection.toFixed(2))
      }));

      const totalCollection = rows.reduce((sum, row) => sum + row.total_collection, 0);
      const cashCollection = rows.reduce((sum, row) => sum + row.cash_collection, 0);
      const onlineCollection = rows.reduce((sum, row) => sum + row.online_collection, 0);

      res.json({
        success: true,
        summary: {
          merchant_count: rows.length,
          transaction_count: collected.length,
          total_collection: Number(totalCollection.toFixed(2)),
          cash_collection: Number(cashCollection.toFixed(2)),
          online_collection: Number(onlineCollection.toFixed(2))
        },
        rows
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
