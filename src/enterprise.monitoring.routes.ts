import { Router, type Request, type Response, type NextFunction } from 'express';
import { Booth, User, Transaction } from './models.js';
import { Shift, EnterpriseAlert } from './enterprise.models.js';
import { DevicePresence } from './enterprise.presence.js';

type Resolver = (req: any) => string;

export function enterpriseMonitoringRouter(resolveMerchantId: Resolver) {
  const r = Router();

  const ah = (fn: (req: Request, res: Response) => Promise<any>) =>
    (req: Request, res: Response, next: NextFunction) => {
      void fn(req, res).catch(next);
    };

  r.get('/monitoring/live', ah(async (req, res) => {
    const merchantId = resolveMerchantId(req);
    const now = new Date();
    const onlineCutoff = new Date(now.getTime() - 90_000);
    // Calculate today's start in India Standard Time, independent of server timezone.
    const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
    const istNow = new Date(now.getTime() + IST_OFFSET_MS);
    istNow.setUTCHours(0, 0, 0, 0);
    const today = new Date(istNow.getTime() - IST_OFFSET_MS);

    const [
      booths,
      employees,
      presenceRows,
      openShifts,
      todayTransactions,
      unresolvedAlerts,
    ] = await Promise.all([
      Booth.find({ merchant_id: merchantId })
        .select('_id number name location status')
        .lean(),

      User.find({ merchant_id: merchantId, role: 'EMPLOYEE' })
        .select('_id name status booth_id')
        .lean(),

      DevicePresence.find({ merchant_id: merchantId })
        .sort({ last_seen: -1 })
        .lean(),

      Shift.find({ merchant_id: merchantId, status: 'OPEN' })
        .sort({ started_at: -1 })
        .lean(),

      Transaction.aggregate([
        {
          $match: {
            merchant_id: merchantId,
            status: 'SUCCESS',
            created_at: { $gte: today },
          },
        },
        {
          $group: {
            _id: '$booth_id',
            transactions: { $sum: 1 },
            collection: { $sum: '$amount' },
            cash: {
              $sum: {
                $cond: [{ $eq: ['$method', 'CASH'] }, '$amount', 0],
              },
            },
            online: {
              $sum: {
                $cond: [{ $eq: ['$method', 'ONLINE'] }, '$amount', 0],
              },
            },
            lastTransaction: { $max: '$created_at' },
          },
        },
      ]),

      EnterpriseAlert.find({
        merchant_id: merchantId,
        is_resolved: false,
      }).sort({ createdAt: -1 }).limit(100).lean(),
    ]);

    const presenceByEmployee = new Map(
      presenceRows.map((p: any) => [String(p.employee_id), p])
    );

    const shiftByEmployee = new Map(
      openShifts.map((s: any) => [String(s.employee_id), s])
    );

    const statsByBooth = new Map(
      todayTransactions.map((x: any) => [String(x._id), x])
    );

    const tollers = employees.map((employee: any) => {
      const presence: any = presenceByEmployee.get(String(employee._id));
      const shift: any = shiftByEmployee.get(String(employee._id));
      const online = Boolean(
        presence &&
        presence.online &&
        presence.last_seen &&
        new Date(presence.last_seen).getTime() >= onlineCutoff.getTime()
      );

      return {
        employeeId: String(employee._id),
        name: employee.name,
        boothId: String(employee.booth_id || ''),
        employeeStatus: employee.status,
        online,
        lastSeen: presence?.last_seen || null,
        printerConnected: presence?.printer_connected ?? false,
        pendingSync: presence?.pending_sync ?? 0,
        deviceId: presence?.device_id || '',
        appVersion: presence?.app_version || '',
        currentShift: shift || null,
      };
    });

    const boothResults = booths.map((booth: any) => {
      const boothId = String(booth._id);
      const boothTollers = tollers.filter(t => t.boothId === boothId);
      const stats: any = statsByBooth.get(boothId);

      return {
        id: boothId,
        number: booth.number,
        name: booth.name,
        location: booth.location,
        status: booth.status,
        tollers: boothTollers,
        onlineTollers: boothTollers.filter(t => t.online).length,
        offlineTollers: boothTollers.filter(t => !t.online).length,
        printerDisconnected: boothTollers.filter(
          t => t.online && !t.printerConnected
        ).length,
        pendingSync: boothTollers.reduce(
          (sum, t) => sum + t.pendingSync, 0
        ),
        today: {
          transactions: stats?.transactions || 0,
          collection: stats?.collection || 0,
          cash: stats?.cash || 0,
          online: stats?.online || 0,
          lastTransaction: stats?.lastTransaction || null,
        },
      };
    });

    res.json({
      serverTime: now,
      heartbeatTimeoutSeconds: 90,
      summary: {
        totalBooths: booths.length,
        activeBooths: booths.filter((b: any) => b.status === 'ACTIVE').length,
        onlineTollers: tollers.filter(t => t.online).length,
        offlineTollers: tollers.filter(t => !t.online).length,
        activeShifts: openShifts.length,
        pendingSync: tollers.reduce((sum, t) => sum + t.pendingSync, 0),
        unresolvedAlerts: unresolvedAlerts.length,
        todayCollection: todayTransactions.reduce(
          (sum: number, x: any) => sum + Number(x.collection || 0), 0
        ),
        todayTransactions: todayTransactions.reduce(
          (sum: number, x: any) => sum + Number(x.transactions || 0), 0
        ),
      },
      booths: boothResults,
      tollers,
      alerts: unresolvedAlerts,
    });
  }));

  return r;
}

// Background monitoring: runs independently of dashboard requests.
export async function runEnterpriseMonitoringSweep() {
  const now = new Date();
  const cutoff = new Date(now.getTime() - 90_000);

  // Include already-offline devices too, so missed alerts are recovered
  // even after the first sweep has changed online=true to false.
  const staleDevices: any[] = await DevicePresence.find({
    employee_id: { $exists: true, $ne: '' },
    last_seen: { $lt: cutoff }
  }).lean();

  async function createAlert(
    device: any,
    type: string,
    severity: string,
    title: string,
    message: string
  ) {
    const metadata = {
      employee_id: String(device.employee_id),
      booth_id: String(device.booth_id),
      device_id: String(device.device_id || '')
    };

    const existing = await EnterpriseAlert.findOne({
      merchant_id: String(device.merchant_id),
      type,
      is_resolved: false,
      'metadata.employee_id': metadata.employee_id
    });

    if (!existing) {
      await EnterpriseAlert.create({
        merchant_id: String(device.merchant_id),
        type,
        severity,
        title,
        message,
        is_read: false,
        is_resolved: false,
        metadata
      });
    }
  }

  async function resolveAlert(device: any, type: string) {
    await EnterpriseAlert.updateMany({
      merchant_id: String(device.merchant_id),
      type,
      is_resolved: false,
      'metadata.employee_id': String(device.employee_id)
    }, {
      $set: {
        is_resolved: true,
        resolved_at: now,
        resolved_by: 'SYSTEM'
      }
    });
  }

  // Mark stale devices offline and create deduplicated alerts.
  for (const device of staleDevices) {
    await DevicePresence.updateOne(
      { _id: device._id, online: true },
      { $set: { online: false } }
    );

    await createAlert(
      device,
      'TOLLER_OFFLINE',
      'CRITICAL',
      'Toller device offline',
      `Toller ${device.employee_id} at booth ${device.booth_id} has missed heartbeat for more than 90 seconds.`
    );
  }

  // Monitor active devices for printer and sync issues.
  const activeDevices: any[] = await DevicePresence.find({
    online: true,
    last_seen: { $gte: cutoff }
  }).lean();

  for (const device of activeDevices) {
    if (!device.printer_connected) {
      await createAlert(
        device,
        'PRINTER_DISCONNECTED',
        'WARNING',
        'Printer disconnected',
        `Printer is disconnected for toller ${device.employee_id} at booth ${device.booth_id}.`
      );
    } else {
      await resolveAlert(device, 'PRINTER_DISCONNECTED');
    }

    if (Number(device.pending_sync || 0) > 0) {
      await createAlert(
        device,
        'PENDING_SYNC',
        Number(device.pending_sync) > 50 ? 'CRITICAL' : 'WARNING',
        'Offline transactions pending sync',
        `${device.pending_sync} transactions are waiting to sync for toller ${device.employee_id}.`
      );
    } else {
      await resolveAlert(device, 'PENDING_SYNC');
    }

    await resolveAlert(device, 'TOLLER_OFFLINE');
  }

  // Booth is offline only when it has assigned active employees
  // and none of those employees has a fresh heartbeat.
  const [activeBooths, assignedEmployees, freshPresence] = await Promise.all([
    Booth.find({ status: 'ACTIVE' }).select('_id merchant_id number name').lean(),
    User.find({
      role: 'EMPLOYEE',
      status: 'ACTIVE',
      booth_id: { $exists: true, $ne: '' },
      merchant_id: { $exists: true, $ne: '' }
    }).select('_id merchant_id booth_id').lean(),
    DevicePresence.find({
      online: true,
      last_seen: { $gte: cutoff }
    }).select('merchant_id employee_id booth_id').lean()
  ]);

  const freshEmployeeIds = new Set(
    freshPresence.map((x: any) => `${x.merchant_id}:${x.employee_id}`)
  );

  for (const booth of activeBooths as any[]) {
    const boothId = String(booth._id);
    const merchantId = String(booth.merchant_id);

    const boothEmployees = (assignedEmployees as any[]).filter(
      (employee: any) =>
        String(employee.merchant_id) === merchantId &&
        String(employee.booth_id) === boothId
    );

    if (!boothEmployees.length) continue;

    const onlineEmployees = boothEmployees.filter(
      (employee: any) =>
        freshEmployeeIds.has(`${merchantId}:${String(employee._id)}`)
    );

    const alertFilter = {
      merchant_id: merchantId,
      type: 'BOOTH_OFFLINE',
      is_resolved: false,
      'metadata.booth_id': boothId
    };

    if (onlineEmployees.length === 0) {
      const existing = await EnterpriseAlert.findOne(alertFilter).lean();

      if (!existing) {
        await EnterpriseAlert.create({
          merchant_id: merchantId,
          type: 'BOOTH_OFFLINE',
          severity: 'CRITICAL',
          title: 'Toll booth offline',
          message: `Booth ${booth.number || booth.name || boothId} has no active toller heartbeat.`,
          is_read: false,
          is_resolved: false,
          metadata: {
            booth_id: boothId,
            booth_number: String(booth.number || ''),
            assigned_employee_ids: boothEmployees.map(
              (employee: any) => String(employee._id)
            )
          }
        });
      }
    } else {
      await EnterpriseAlert.updateMany(alertFilter, {
        $set: {
          is_resolved: true,
          resolved_at: now,
          resolved_by: 'SYSTEM'
        }
      });
    }
  }
}
