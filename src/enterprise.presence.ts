import mongoose, { Schema } from 'mongoose';

const presenceSchema = new Schema({
  merchant_id: { type: String, required: true, index: true },
  employee_id: { type: String, required: true, index: true },
  booth_id: { type: String, required: true, index: true },
  device_id: { type: String, default: '', index: true },
  online: { type: Boolean, default: true, index: true },
  printer_connected: { type: Boolean, default: false },
  pending_sync: { type: Number, default: 0 },
  last_seen: { type: Date, default: Date.now, index: true },
  app_version: { type: String, default: '' },
  ip: { type: String, default: '' },
}, { timestamps: true });

presenceSchema.index(
  { merchant_id: 1, employee_id: 1, booth_id: 1 },
  { unique: true }
);

export const DevicePresence =
  mongoose.models.DevicePresence || mongoose.model('DevicePresence', presenceSchema);
