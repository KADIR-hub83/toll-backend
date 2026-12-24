import { Router } from 'express';
import { z } from 'zod';
import { User } from './models.js';
import { EnterpriseAuditEvent } from './enterprise.models.js';

const PROFILES: Record<string, string[]> = {
  SUPER_ADMIN: ['*'],
  ADMIN: [
    'dashboard.view','merchants.view','merchants.manage','plazas.view',
    'plazas.manage','booths.view','booths.manage','employees.view',
    'employees.manage','transactions.view','reports.view','revenue.view',
    'refunds.view','refunds.approve','reconciliation.view',
    'reconciliation.approve','handover.approve','alerts.view',
    'audit.view','settings.manage'
  ],
  SUB_ADMIN: [
    'dashboard.view','merchants.view','plazas.view','booths.view',
    'employees.view','transactions.view','reports.view','alerts.view'
  ],
  MERCHANT: [
    'dashboard.view','plazas.view','plazas.manage','booths.view',
    'booths.manage','employees.view','employees.manage','transactions.view',
    'reports.view','reconciliation.view','reconciliation.prepare',
    'reconciliation.approve','refunds.view','refunds.approve',
    'shifts.view','shifts.manage','attendance.view','attendance.manage',
    'handover.create','handover.approve','alerts.view','settings.manage'
  ],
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

const PROFILE_ROLE: Record<string, string> = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  SUB_ADMIN: 'ADMIN',
  MERCHANT: 'MERCHANT',
  SUPERVISOR: 'EMPLOYEE',
  TOLLER: 'EMPLOYEE'
};

const isSuperAdmin = (req: any) => req.user?.role === 'SUPER_ADMIN';

async function audit(req: any, target: any, action: string, before: any, after: any) {
  await EnterpriseAuditEvent.create({
    merchant_id: target.merchant_id ? String(target.merchant_id) : null,
    actor_id: String(req.user?.id || req.user?._id || ''),
    actor_role: String(req.user?.role || ''),
    action,
    target: { type: 'USER', id: String(target._id), username: target.username || '' },
    before,
    after,
    ip: req.ip || '',
    device: String(req.headers['user-agent'] || ''),
    metadata: { source: 'ADMIN_ACCESS_MANAGEMENT' }
  });
}

export function enterpriseRolesRouter() {
  const router = Router();

  router.get('/profiles', (_req, res) => {
    res.json({
      success: true,
      profiles: Object.entries(PROFILES).map(([name, permissions]) => ({
        name, baseRole: PROFILE_ROLE[name], permissions
      }))
    });
  });

  router.get('/users', async (req, res, next) => {
    try {
      const filter: any = {};
      if (req.query.merchantId) filter.merchant_id = String(req.query.merchantId);
      if (req.query.role) filter.role = String(req.query.role).toUpperCase();
      if (req.query.status) filter.status = String(req.query.status).toUpperCase();

      const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 200));
      const users = await User.find(filter)
        .select('-password -password_hash -otp -refresh_token')
        .sort({ createdAt: -1 }).limit(limit).lean();

      res.json({
        success: true,
        rows: users.map((u: any) => ({
          ...u,
          id: String(u._id),
          access_profile: u.access_profile || null,
          permissions: u.permissions || []
        }))
      });
    } catch (error) { next(error); }
  });

  router.patch('/users/:id/profile', async (req, res, next) => {
    try {
      if (!isSuperAdmin(req)) return res.status(403).json({
        success: false, error: 'Only Super Admin can change access profiles.'
      });

      const body = z.object({
        profile: z.enum(['ADMIN','SUB_ADMIN','MERCHANT','SUPERVISOR','TOLLER'])
      }).parse(req.body);

      const target = await User.findById(req.params.id);
      if (!target) return res.status(404).json({ success: false, error: 'User not found.' });

      const before = {
        role: target.role,
        access_profile: (target as any).access_profile || null,
        permissions: (target as any).permissions || []
      };

      const permissions = PROFILES[body.profile];
      const role = PROFILE_ROLE[body.profile];
      target.role = role as any;
      (target as any).access_profile = body.profile;
      (target as any).permissions = permissions;
      await target.save();

      await audit(req, target, 'USER_ACCESS_PROFILE_CHANGED', before, {
        role, access_profile: body.profile, permissions
      });

      res.json({
        success: true,
        message: 'User access profile updated.',
        user: { id: String(target._id), role, profile: body.profile, permissions }
      });
    } catch (error) { next(error); }
  });

  router.patch('/users/:id/permissions', async (req, res, next) => {
    try {
      if (!isSuperAdmin(req)) return res.status(403).json({
        success: false, error: 'Only Super Admin can modify user permissions.'
      });

      const body = z.object({
        permissions: z.array(z.string().min(2).max(100)).max(150)
      }).parse(req.body);

      const target = await User.findById(req.params.id);
      if (!target) return res.status(404).json({ success: false, error: 'User not found.' });
      if (target.role === 'SUPER_ADMIN') return res.status(400).json({
        success: false, error: 'Super Admin permissions cannot be restricted here.'
      });

      const before = [...((target as any).permissions || [])];
      const permissions = [...new Set(body.permissions)];
      (target as any).permissions = permissions;
      await target.save();

      await audit(req, target, 'USER_PERMISSIONS_CHANGED', { permissions: before }, { permissions });

      res.json({
        success: true, message: 'User permissions updated.',
        user: { id: String(target._id), role: target.role, permissions }
      });
    } catch (error) { next(error); }
  });

  router.post('/users/:id/reset-permissions', async (req, res, next) => {
    try {
      if (!isSuperAdmin(req)) return res.status(403).json({
        success: false, error: 'Only Super Admin can reset permissions.'
      });

      const body = z.object({
        profile: z.enum(['ADMIN','SUB_ADMIN','MERCHANT','SUPERVISOR','TOLLER'])
      }).parse(req.body);

      const target = await User.findById(req.params.id);
      if (!target) return res.status(404).json({ success: false, error: 'User not found.' });

      const before = {
        access_profile: (target as any).access_profile || null,
        permissions: (target as any).permissions || []
      };
      const permissions = PROFILES[body.profile];

      (target as any).access_profile = body.profile;
      (target as any).permissions = permissions;
      await target.save();

      await audit(req, target, 'USER_PERMISSIONS_RESET', before, {
        access_profile: body.profile, permissions
      });

      res.json({
        success: true, message: 'Default profile permissions restored.',
        profile: body.profile, permissions
      });
    } catch (error) { next(error); }
  });

  return router;
}
