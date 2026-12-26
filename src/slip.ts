// import express, { Router } from 'express';
// import { TollRate, SlipConfig, Booth } from './models.js';

// export function slipRoutes(mid: (req: any) => string) {
//   const r = Router({ mergeParams: true });
//   const run = (fn: any) => (q: any, s: any, n: any) =>
//     Promise.resolve(fn(q, s)).catch(n);

//   r.get('/setup', run(async (q: any, s: any) => {
//     const merchantId = mid(q);

//     const [types, slips, booths] = await Promise.all([
//       TollRate.find({ merchant_id: merchantId }).sort({ amount: 1 }).lean(),
//       SlipConfig.find({ merchant_id: merchantId }).lean(),
//       Booth.find({ merchant_id: merchantId }).sort({ number: 1 }).lean(),
//     ]);

//     s.json({ types, slips, booths });
//   }));

//   r.put('/types', express.json({ limit: '1mb' }), run(async (q: any, s: any) => {
//     const { category, amount, scanner_image } = q.body || {};

//     const validImage =
//       scanner_image == null ||
//       /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(scanner_image);

//     if (
//       !String(category || '').trim() ||
//       !Number.isFinite(Number(amount)) ||
//       Number(amount) < 0 ||
//       !validImage
//     ) {
//       return s.status(422).json({
//         error: 'Enter a valid vehicle type, amount and PNG/JPG scanner image',
//       });
//     }

//     await TollRate.findOneAndUpdate(
//       {
//         merchant_id: mid(q),
//         category: String(category).trim(),
//       },
//       {
//         $set: {
//           amount: Number(amount),
//           ...(scanner_image !== undefined ? { scanner_image } : {}),
//         },
//       },
//       { upsert: true, returnDocument: 'after' },
//     );

//     s.json({ ok: true });
//   }));

//   r.delete('/types/:category', run(async (q: any, s: any) => {
//     await TollRate.deleteOne({
//       merchant_id: mid(q),
//       category: q.params.category,
//     });

//     s.json({ ok: true });
//   }));

//   r.put('/slip', express.json({ limit: '1mb' }), run(async (q: any, s: any) => {
//     const merchantId = mid(q);
//     const b = q.body || {};

//     const boothId = String(b.booth_id || '');

//     if (!boothId) {
//       return s.status(422).json({ error: 'Please select a booth' });
//     }

//     const booth = await Booth.findOne({
//       _id: boothId,
//       merchant_id: merchantId,
//     }).lean();

//     if (!booth) {
//       return s.status(404).json({ error: 'Booth not found for this merchant' });
//     }

//     const fields = {
//       authority_name: String(b.authority_name ?? 'National Highway Authority of India').trim(),
//       contractor: String(b.contractor ?? '').trim(),
//       plaza: String(b.plaza ?? '').trim(),
//       section: String(b.section ?? '').trim(),
//       address: String(b.address ?? '').trim(),
//       gst: String(b.gst ?? '').trim(),
//       footer: String(b.footer ?? 'WISH YOU SAFE & HAPPY JOURNEY').trim(),
//     };

//     (fields as any).data = Object.fromEntries(Object.entries(b.data || {}).map(([k, v]) => [k, String(v).slice(0, 200)]));

//     const limits: Record<string, number> = {
//       authority_name: 120,
//       contractor: 120,
//       plaza: 120,
//       section: 120,
//       address: 200,
//       gst: 30,
//       footer: 160,
//     };

//     for (const [key, max] of Object.entries(limits)) {
//       if (fields[key as keyof typeof fields].length > max) {
//         return s.status(422).json({
//           error: `${key.replace('_', ' ')} must be ${max} characters or less`,
//         });
//       }
//     }

//     const saved = await SlipConfig.findOneAndUpdate(
//       { merchant_id: merchantId, booth_id: boothId },
//       { $set: { ...fields } },
//       { upsert: true, returnDocument: 'after' },
//     );

//     s.json({ ok: true, slip: saved });
//   }));

//   return r;
// }

























import express, { Router } from 'express';
import { TollRate, SlipConfig, Booth } from './models.js';

export function slipRoutes(mid: (req: any) => string) {
  const r = Router({ mergeParams: true });
  const run = (fn: any) => (q: any, s: any, n: any) =>
    Promise.resolve(fn(q, s)).catch(n);

  r.get('/setup', run(async (q: any, s: any) => {
    const merchantId = mid(q);

    const [types, slips, booths] = await Promise.all([
      TollRate.find({ merchant_id: merchantId }).sort({ amount: 1 }).lean(),
      SlipConfig.find({ merchant_id: merchantId }).lean(),
      Booth.find({ merchant_id: merchantId }).sort({ number: 1 }).lean(),
    ]);

    s.json({ types, slips, booths });
  }));

  r.put('/types', express.json({ limit: '1mb' }), run(async (q: any, s: any) => {
    const { category, amount, scanner_image, shortcut, enabled, fine_percent } = q.body || {};

    const validImage =
      scanner_image == null ||
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(scanner_image);

    if (
      !String(category || '').trim() ||
      !Number.isFinite(Number(amount)) ||
      Number(amount) < 0 ||
      !validImage
    ) {
      return s.status(422).json({
        error: 'Enter a valid vehicle type, amount and PNG/JPG scanner image',
      });
    }

    await TollRate.findOneAndUpdate(
      {
        merchant_id: mid(q),
        category: String(category).trim(),
      },
      {
        $set: {
          amount: Number(amount),
          ...(shortcut !== undefined ? { shortcut: String(shortcut).trim().slice(0, 1).toUpperCase() } : {}),
          ...(enabled !== undefined ? { enabled: !!enabled } : {}),
          ...(fine_percent !== undefined && fine_percent !== '' ? { fine_percent: Math.min(200, Math.max(0, Number(fine_percent) || 0)) } : {}),
          ...(scanner_image !== undefined ? { scanner_image } : {}),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );

    s.json({ ok: true });
  }));

  r.delete('/types/:category', run(async (q: any, s: any) => {
    await TollRate.deleteOne({
      merchant_id: mid(q),
      category: q.params.category,
    });

    s.json({ ok: true });
  }));

  r.put('/slip', express.json({ limit: '1mb' }), run(async (q: any, s: any) => {
    const merchantId = mid(q);
    const b = q.body || {};

    const boothId = String(b.booth_id || '');

    if (!boothId) {
      return s.status(422).json({ error: 'Please select a booth' });
    }

    const booth = await Booth.findOne({
      _id: boothId,
      merchant_id: merchantId,
    }).lean();

    if (!booth) {
      return s.status(404).json({ error: 'Booth not found for this merchant' });
    }

    const fields = {
      authority_name: String(b.authority_name ?? 'National Highway Authority of India').trim(),
      contractor: String(b.contractor ?? '').trim(),
      plaza: String(b.plaza ?? '').trim(),
      section: String(b.section ?? '').trim(),
      address: String(b.address ?? '').trim(),
      gst: String(b.gst ?? '').trim(),
      footer: String(b.footer ?? 'WISH YOU SAFE & HAPPY JOURNEY').trim(),
    };

    (fields as any).data = Object.fromEntries(Object.entries(b.data || {}).map(([k, v]) => [k, String(v).slice(0, 200)]));

    const limits: Record<string, number> = {
      authority_name: 120,
      contractor: 120,
      plaza: 120,
      section: 120,
      address: 200,
      gst: 30,
      footer: 160,
    };

    for (const [key, max] of Object.entries(limits)) {
      if (fields[key as keyof typeof fields].length > max) {
        return s.status(422).json({
          error: `${key.replace('_', ' ')} must be ${max} characters or less`,
        });
      }
    }

    const saved = await SlipConfig.findOneAndUpdate(
      { merchant_id: merchantId, booth_id: boothId },
      { $set: { ...fields } },
      { upsert: true, returnDocument: 'after' },
    );

    s.json({ ok: true, slip: saved });
  }));

  return r;
}