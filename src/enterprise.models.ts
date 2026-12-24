import mongoose, { Schema } from 'mongoose';

const { model, models } = mongoose;

const base = {
  merchant_id: { type: String, required: true, index: true },
  plaza_id: { type: String, default: '' },
  booth_id: { type: String, default: '', index: true },
};

const shiftSchema = new Schema({
  ...base,
  employee_id: { type: String, required: true, index: true },
  idempotency_key: { type: String, default: '' },
  supervisor_id: { type: String, default: '' },
  shift_code: { type: String, required: true },
  status: {
    type: String,
    enum: ['OPEN', 'CLOSED', 'CANCELLED'],
    default: 'OPEN',
    index: true,
  },
  started_at: { type: Date, required: true, default: Date.now },
  ended_at: { type: Date, default: null },
  opening_cash: { type: Number, required: true, min: 0, default: 0 },
  closing_cash: { type: Number, min: 0, default: null },
  expected_cash: { type: Number, min: 0, default: 0 },
  collected_cash: { type: Number, min: 0, default: 0 },
  cash_difference: { type: Number, default: 0 },
  total_transactions: { type: Number, default: 0 },
  successful_transactions: { type: Number, default: 0 },
  failed_transactions: { type: Number, default: 0 },
  notes: { type: String, default: '' },
  closed_by: { type: String, default: '' },
}, { timestamps: true, strict: true });

shiftSchema.index(
  { merchant_id: 1, employee_id: 1, booth_id: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'OPEN' },
    name: 'one_open_shift_per_employee_booth',
  }
);
shiftSchema.index(
  { merchant_id: 1, employee_id: 1, idempotency_key: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotency_key: { $type: 'string', $gt: '' } },
    name: 'unique_employee_shift_idempotency',
  }
);
shiftSchema.index({ merchant_id: 1, started_at: -1 });

const attendanceSchema = new Schema({
  ...base,
  employee_id: { type: String, required: true, index: true },
  shift_id: { type: String, default: '', index: true },
  event: {
    type: String,
    enum: ['CHECK_IN', 'CHECK_OUT'],
    required: true,
  },
  event_at: { type: Date, required: true, default: Date.now },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  device_id: { type: String, default: '' },
  notes: { type: String, default: '' },
}, { timestamps: true });

attendanceSchema.index(
  { merchant_id: 1, employee_id: 1, shift_id: 1, event: 1 },
  {
    unique: true,
    partialFilterExpression: { shift_id: { $type: 'string', $gt: '' } },
    name: 'unique_shift_attendance_event',
  }
);
attendanceSchema.index({ merchant_id: 1, employee_id: 1, event_at: -1 });

const handoverSchema = new Schema({
  ...base,
  shift_id: { type: String, required: true, index: true },
  idempotency_key: { type: String, default: '' },
  from_employee_id: { type: String, required: true },
  to_employee_id: { type: String, default: '' },
  supervisor_id: { type: String, default: '' },
  amount: { type: Number, required: true, min: 0 },
  denomination: { type: Schema.Types.Mixed, default: {} },
  status: {
    type: String,
    enum: ['PENDING', 'ACCEPTED', 'REJECTED'],
    default: 'PENDING',
    index: true,
  },
  reference: { type: String, default: '' },
  notes: { type: String, default: '' },
  accepted_at: { type: Date, default: null },
  rejected_at: { type: Date, default: null },
}, { timestamps: true });

handoverSchema.index(
  { merchant_id: 1, idempotency_key: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotency_key: { $type: 'string', $gt: '' } },
    name: 'unique_merchant_handover_idempotency',
  }
);
handoverSchema.index({ merchant_id: 1, createdAt: -1 });

const reconciliationSchema = new Schema({
  ...base,
  shift_id: { type: String, required: true, unique: true },
  employee_id: { type: String, required: true, index: true },
  prepared_by: { type: String, required: true },
  reviewed_by: { type: String, default: '' },
  opening_cash: { type: Number, min: 0, default: 0 },
  cash_collected: { type: Number, min: 0, default: 0 },
  cash_handover: { type: Number, min: 0, default: 0 },
  expected_cash: { type: Number, min: 0, required: true },
  actual_cash: { type: Number, min: 0, required: true },
  difference: { type: Number, required: true },
  status: {
    type: String,
    enum: ['PENDING', 'APPROVED', 'REJECTED'],
    default: 'PENDING',
    index: true,
  },
  review_note: { type: String, default: '' },
  reviewed_at: { type: Date, default: null },
}, { timestamps: true });

reconciliationSchema.index({ merchant_id: 1, status: 1, createdAt: -1 });

const refundSchema = new Schema({
  ...base,
  transaction_id: { type: String, required: true, index: true },
  employee_id: { type: String, default: '' },
  requested_by: { type: String, required: true },
  reviewed_by: { type: String, default: '' },
  amount: { type: Number, required: true, min: 0 },
  reason: { type: String, required: true },
  status: {
    type: String,
    enum: ['PENDING', 'APPROVED', 'REJECTED', 'COMPLETED'],
    default: 'PENDING',
    index: true,
  },
  idempotency_key: { type: String, required: true },
  gateway_reference: { type: String, default: '' },
  review_note: { type: String, default: '' },
  reviewed_at: { type: Date, default: null },
  completed_at: { type: Date, default: null },
}, { timestamps: true });

refundSchema.index(
  { merchant_id: 1, idempotency_key: 1 },
  { unique: true, name: 'unique_merchant_refund_idempotency' }
);
refundSchema.index({ merchant_id: 1, transaction_id: 1, status: 1 });
refundSchema.index({ merchant_id: 1, createdAt: -1 });

const refundBalanceSchema = new Schema({
  merchant_id: { type: String, required: true },
  transaction_id: { type: String, required: true },
  original_amount: { type: Number, required: true, min: 0 },
  reserved_amount: { type: Number, required: true, min: 0, default: 0 },
}, { timestamps: true });

refundBalanceSchema.index(
  { merchant_id: 1, transaction_id: 1 },
  { unique: true, name: 'unique_merchant_transaction_refund_balance' }
);

const alertSchema = new Schema({
  ...base,
  type: {
    type: String,
    enum: [
      'BOOTH_OFFLINE',
      'TOLLER_OFFLINE',
      'PRINTER_DISCONNECTED',
      'CASH_MISMATCH',
      'PENDING_SYNC',
      'UNUSUAL_TRANSACTION',
      'SUBSCRIPTION_EXPIRING',
      'SYSTEM',
    ],
    required: true,
    index: true,
  },
  severity: {
    type: String,
    enum: ['INFO', 'WARNING', 'CRITICAL'],
    default: 'INFO',
    index: true,
  },
  title: { type: String, required: true },
  message: { type: String, required: true },
  target_type: { type: String, default: '' },
  target_id: { type: String, default: '' },
  is_read: { type: Boolean, default: false, index: true },
  is_resolved: { type: Boolean, default: false, index: true },
  resolved_by: { type: String, default: '' },
  resolved_at: { type: Date, default: null },
  metadata: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true });

alertSchema.index({ merchant_id: 1, is_resolved: 1, createdAt: -1 });

const notificationSchema = new Schema({
  merchant_id: { type: String, default: '', index: true },
  recipient_id: { type: String, required: true, index: true },
  recipient_role: { type: String, default: '' },
  type: { type: String, required: true, index: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  link: { type: String, default: '' },
  data: { type: Schema.Types.Mixed, default: {} },
  read_at: { type: Date, default: null, index: true },
}, { timestamps: true });

notificationSchema.index({ recipient_id: 1, createdAt: -1 });

const auditEventSchema = new Schema({
  merchant_id: { type: String, default: '', index: true },
  actor_id: { type: String, required: true, index: true },
  actor_role: { type: String, default: '' },
  action: { type: String, required: true, index: true },
  target_type: { type: String, default: '' },
  target_id: { type: String, default: '' },
  before: { type: Schema.Types.Mixed, default: null },
  after: { type: Schema.Types.Mixed, default: null },
  ip: { type: String, default: '' },
  device_id: { type: String, default: '' },
  metadata: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: true, strict: true });

auditEventSchema.index({ merchant_id: 1, createdAt: -1 });
auditEventSchema.index({ actor_id: 1, createdAt: -1 });

export const Shift = models.Shift || model('Shift', shiftSchema);
export const Attendance = models.Attendance || model('Attendance', attendanceSchema);
export const CashHandover = models.CashHandover || model('CashHandover', handoverSchema);
export const CashReconciliation = models.CashReconciliation || model('CashReconciliation', reconciliationSchema);
export const RefundRequest = models.RefundRequest || model('RefundRequest', refundSchema);
export const RefundBalance = models.RefundBalance || model('RefundBalance', refundBalanceSchema);
export const EnterpriseAlert = models.EnterpriseAlert || model('EnterpriseAlert', alertSchema);
export const EnterpriseNotification = models.EnterpriseNotification || model('EnterpriseNotification', notificationSchema);
export const EnterpriseAuditEvent = models.EnterpriseAuditEvent || model('EnterpriseAuditEvent', auditEventSchema);
