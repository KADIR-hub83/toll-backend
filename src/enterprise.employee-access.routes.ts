import { Router } from 'express';
import { z } from 'zod';
import { User } from './models.js';
import { EnterpriseAuditEvent } from './enterprise.models.js';

export const ACCESS: Record<string, string[]> = {
  SUPERVISOR: [
    'dashboard.view','booths.view','employees.view','transactions.view',
    'reports.view','shifts.view','shifts.manage','attendance.view',
    'handover.create','handover.approve','reconciliation.view',
    'reconciliation.prepare','alerts.view'
  ],
  TOLLER: [
    'transactions.create','transactions.view.own','shifts.view.own',
    'shifts.manage.own','attendance.checkin','attendance.checkout',
    'handover.create','offline.sync'
  ]
};

async function audit(req: any, merchantId: string, user: any, action: string, before: any, after: any) {
  await EnterpriseAuditEvent.create({
    merchant_id: merchantId,
    actor_id: String(req.user?.id || req.user?._id || ''),
    actor_role: String(req.user?.role || ''),
    action,
    target: { type: 'USER', id: String(user._id), username: user.username || '' },
    before,
    after,
    ip: req.ip || '',
    device: String(req.headers['user-agent'] || ''),
    metadata: { source: 'MERCHANT_EMPLOYEE_ACCESS' }
  });
}

export function enterpriseEmployeeAccessRouter(merchantId: (req: any) => string) {
  const router = Router();

  router.get('/access/users', async (req, res, next) => {
    try {
      const filter: any = { merchant_id: merchantId(req), role: 'EMPLOYEE' };
      if (req.query.search) {
        const term = String(req.query.search).trim().slice(0, 80);
        filter.$or = [
          { name: { $regex: term, $options: 'i' } },
          { username: { $regex: term, $options: 'i' } },
          { mobile: { $regex: term, $options: 'i' } }
        ];
      }

      const users = await User.find(filter)
        .select('-password -password_hash -otp -refresh_token')
        .sort({ createdAt: -1 }).limit(500).lean();

      res.json({
        success: true,
        rows: users.map((u: any) => ({
          id: String(u._id), name: u.name || '', username: u.username || '',
          mobile: u.mobile || '', status: u.status || '',
          profile: u.access_profile || 'TOLLER',
          permissions: u.permissions || [],
          created_at: u.createdAt || u.created_at || null
        }))
      });
    } catch (error) { next(error); }
  });

  router.patch('/access/users/:id/profile', async (req, res, next) => {
    try {
      const body = z.object({ profile: z.enum(['SUPERVISOR','TOLLER']) }).parse(req.body);
      const mid = merchantId(req);

      const user = await User.findOne({
        _id: req.params.id, merchant_id: mid, role: 'EMPLOYEE'
      });
      if (!user) return res.status(404).json({
        success: false, error: 'Employee not found in this merchant account.'
      });

      const before = {
        profile: (user as any).access_profile || 'TOLLER',
        permissions: (user as any).permissions || []
      };

      (user as any).access_profile = body.profile;
      (user as any).permissions = ACCESS[body.profile];
      await user.save();

      await audit(req, mid, user, 'EMPLOYEE_ACCESS_PROFILE_CHANGED', before, {
        profile: body.profile, permissions: ACCESS[body.profile]
      });

      res.json({
        success: true, message: 'Employee access profile updated.',
        user: { id: String(user._id), profile: body.profile, permissions: ACCESS[body.profile] }
      });
    } catch (error) { next(error); }
  });

  router.patch('/access/users/:id/permissions', async (req, res, next) => {
    try {
      const body = z.object({
        permissions: z.array(z.string().min(2).max(100)).max(50)
      }).parse(req.body);
      const mid = merchantId(req);

      const user = await User.findOne({
        _id: req.params.id, merchant_id: mid, role: 'EMPLOYEE'
      });
      if (!user) return res.status(404).json({
        success: false, error: 'Employee not found in this merchant account.'
      });

      const allowed = new Set([...ACCESS.SUPERVISOR, ...ACCESS.TOLLER]);
      const invalid = body.permissions.filter(x => !allowed.has(x));
      if (invalid.length) return res.status(400).json({
        success: false, error: 'One or more permissions are not allowed.', invalid
      });

      const before = [...((user as any).permissions || [])];
      const permissions = [...new Set(body.permissions)];
      (user as any).permissions = permissions;
      await user.save();

      await audit(req, mid, user, 'EMPLOYEE_PERMISSIONS_CHANGED',
        { permissions: before }, { permissions });

      res.json({
        success: true, message: 'Employee permissions updated.', permissions
      });
    } catch (error) { next(error); }
  });

  return router;
}
