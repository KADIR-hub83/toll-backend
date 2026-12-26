// import mongoose, { Schema, type Model } from 'mongoose';
// import { randomUUID } from 'node:crypto';

// const base = {
//   _id: { type: String, default: randomUUID },
//   created_at: { type: Date, default: Date.now },
// };


// function makeModel(
//   name: string,
//   fields: Record<string, any>,
//   indexes: any[] = [],
//   configure?: (schema: Schema) => void,
// ) {
//   const schema = new Schema({ ...base, ...fields }, {
//     versionKey: false,
//     strict: true,
//     toJSON: {
//       transform(_doc, ret: any) {
//         ret.id = ret._id;
//         delete ret._id;
//         return ret;
//       },
//     },
//   });

//   for (const index of indexes) {
//     schema.index(index.fields, index.options || {});
//   }

//   // Middleware must be registered before mongoose.model().
//   configure?.(schema);

//   return (mongoose.models[name] as Model<any>) ||
//     mongoose.model(name, schema);
// }


// export const Merchant = makeModel('Merchant', {
//   business_name: String,
//   contact_person: String,
//   mobile: String,
//   email: { type: String, default: null },
//   address: { type: String, default: null },
//   state: { type: String, default: null },
//   city: { type: String, default: null },
//   gst: { type: String, default: null },
//   status: { type: String, default: 'ACTIVE' },
//   deleted_at: { type: Date, default: null },
// });

// export const Booth = makeModel('Booth', {
//   merchant_id: { type: String, required: true, index: true },
//   number: { type: String, required: true },
//   name: { type: String, required: true },
//   location: { type: String, default: null },
//   status: { type: String, default: 'ACTIVE' },
// }, [{ fields: { merchant_id: 1, number: 1 }, options: { unique: true } }]);

// export const User = makeModel('User', {
//   role: { type: String, required: true },
//   title: { type: String, default: null },
//   access_profile: { type: String, default: null },
//   permissions: { type: [String], default: [] },
//   merchant_id: { type: String, default: null, index: true },
//   booth_id: { type: String, default: null, index: true },
//   name: { type: String, default: '' },
//   username: { type: String, required: true, unique: true, lowercase: true, trim: true },
//   email: { type: String, default: null },
//   mobile: { type: String, default: null },
//   password_hash: { type: String, required: true },
//   status: { type: String, default: 'ACTIVE' },
//   token_version: { type: Number, default: 0 },
// });

// export const LoginHistory = makeModel('LoginHistory', {
//   user_id: { type: String, default: null, index: true },
//   username: String,
//   success: Boolean,
//   ip: String,
// });

// export const Plan = makeModel('Plan', {
//   name: { type: String, required: true },
//   price: { type: Number, required: true, min: 0 },
//   duration_days: { type: Number, required: true, min: 1 },
// });

// export const Subscription = makeModel('Subscription', {
//   merchant_id: { type: String, required: true, unique: true },
//   plan_id: { type: String, required: true },
//   starts_at: Date,
//   expires_at: Date,
//   suspended: { type: Boolean, default: false },
//   updated_at: { type: Date, default: Date.now },
// });

// export const SubscriptionHistory = makeModel('SubscriptionHistory', {
//   merchant_id: { type: String, required: true, index: true },
//   admin_id: { type: String, required: true },
//   action: String,
//   previous: { type: Schema.Types.Mixed, default: null },
//   new: { type: Schema.Types.Mixed, default: null },
// });

// export const TollRate = makeModel('TollRate', {
//   merchant_id: { type: String, required: true },
//   category: { type: String, required: true },
//   amount: { type: Number, required: true, min: 0 },
//   scanner_image: { type: String, default: null },
// }, [{ fields: { merchant_id: 1, category: 1 }, options: { unique: true } }]);

// export const ScannerConfig = makeModel('ScannerConfig', {
//   merchant_id: { type: String, required: true },
//   name: { type: String, required: true },
//   kind: { type: String, required: true },
//   active: { type: Boolean, default: true },
// }, [{ fields: { merchant_id: 1, name: 1 }, options: { unique: true } }]);


// export const Transaction = makeModel(
//   'Transaction',
//   {
//     txn_no: { type: Number, required: true, unique: true },
//     ticket_no: { type: String },
//     journey: { type: String },
//     merchant_id: { type: String, required: true, index: true },
//     booth_id: { type: String, required: true, index: true },
//     employee_id: { type: String, required: true, index: true },
//     vehicle_no: { type: String, required: true },
//     category: { type: String, required: true },
//     scanner: { type: String, required: true },
//     amount: { type: Number, required: true, min: 0 },
//     method: {
//       type: String,
//       enum: ['CASH', 'ONLINE'],
//       required: true,
//     },
//     status: {
//       type: String,
//       enum: ['SUCCESS', 'FAILED'],
//       required: true,
//     },
//     reference: { type: String, default: null },
//     idempotency_key: {
//       type: String,
//       required: true,
//       unique: true,
//     },
//     print_count: { type: Number, default: 0 },
//     // Original booth slip settings captured when this transaction is created.
//     // Kept unchanged so historical reprints retain their original layout.
//     slip_snapshot: { type: Object, default: null },
//   },
//   [
//     { fields: { booth_id: 1, vehicle_no: 1, created_at: -1 } },
//     { fields: { merchant_id: 1, created_at: -1 } },
//     { fields: { employee_id: 1, created_at: -1 } },
//   ],
//   (schema) => {
//     const immutableError = () =>
//       new Error('Financial transactions are immutable');

//     const allowedPrintUpdate = (update: any) => {
//       if (!update || Object.keys(update).length !== 1) {
//         return false;
//       }

//       if (!update.$inc || Object.keys(update.$inc).length !== 1) {
//         return false;
//       }

//       return (
//         typeof update.$inc.print_count === 'number' &&
//         update.$inc.print_count > 0
//       );
//     };

//     for (const operation of [
//       'updateOne',
//       'updateMany',
//       'findOneAndUpdate',
//       'replaceOne',
//     ]) {
//       schema.pre(operation as any, function (this: any) {
//         if (!allowedPrintUpdate(this.getUpdate())) {
//           throw immutableError();
//         }
//       });
//     }

//     for (const operation of [
//       'deleteOne',
//       'deleteMany',
//       'findOneAndDelete',
//       'findOneAndRemove',
//     ]) {
//       schema.pre(operation as any, function () {
//         throw new Error(
//           'Financial transactions cannot be deleted',
//         );
//       });
//     }
//   },
// );



// export const AuditLog = makeModel('AuditLog', {
//   actor_id: { type: String, default: null },
//   merchant_id: { type: String, default: null },
//   action: String,
//   detail: { type: Schema.Types.Mixed, default: {} },
// });

// export const Counter = makeModel('Counter', {
//   name: { type: String, required: true, unique: true },
//   value: { type: Number, default: 0 },
// });

// export const SlipConfig = makeModel('SlipConfig', {
//   merchant_id: { type: String, required: true },
//   booth_id: { type: String, required: true },

//   authority_name: { type: String, default: 'National Highway Authority of India' },
//   contractor: { type: String, default: '' },
//   plaza: { type: String, default: '' },
//   section: { type: String, default: '' },
//   address: { type: String, default: '' },
//   gst: { type: String, default: '' },
//   data: { type: Object, default: {} },
//   footer: { type: String, default: 'WISH YOU SAFE & HAPPY JOURNEY' },

// }, [{ fields: { merchant_id: 1, booth_id: 1 }, options: { unique: true } }]);














import mongoose, { Schema, type Model } from 'mongoose';
import { randomUUID } from 'node:crypto';

const base = {
  _id: { type: String, default: randomUUID },
  created_at: { type: Date, default: Date.now },
};


function makeModel(
  name: string,
  fields: Record<string, any>,
  indexes: any[] = [],
  configure?: (schema: Schema) => void,
) {
  const schema = new Schema({ ...base, ...fields }, {
    versionKey: false,
    strict: true,
    toJSON: {
      transform(_doc, ret: any) {
        ret.id = ret._id;
        delete ret._id;
        return ret;
      },
    },
  });

  for (const index of indexes) {
    schema.index(index.fields, index.options || {});
  }

  // Middleware must be registered before mongoose.model().
  configure?.(schema);

  return (mongoose.models[name] as Model<any>) ||
    mongoose.model(name, schema);
}


export const Merchant = makeModel('Merchant', {
  business_name: String,
  contact_person: String,
  mobile: String,
  email: { type: String, default: null },
  address: { type: String, default: null },
  state: { type: String, default: null },
  city: { type: String, default: null },
  gst: { type: String, default: null },
  status: { type: String, default: 'ACTIVE' },
  deleted_at: { type: Date, default: null },
});

export const Booth = makeModel('Booth', {
  merchant_id: { type: String, required: true, index: true },
  number: { type: String, required: true },
  name: { type: String, required: true },
  location: { type: String, default: null },
  status: { type: String, default: 'ACTIVE' },
}, [{ fields: { merchant_id: 1, number: 1 }, options: { unique: true } }]);

export const User = makeModel('User', {
  role: { type: String, required: true },
  title: { type: String, default: null },
  access_profile: { type: String, default: null },
  permissions: { type: [String], default: [] },
  merchant_id: { type: String, default: null, index: true },
  booth_id: { type: String, default: null, index: true },
  name: { type: String, default: '' },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  email: { type: String, default: null },
  mobile: { type: String, default: null },
  password_hash: { type: String, required: true },
  status: { type: String, default: 'ACTIVE' },
  token_version: { type: Number, default: 0 },
});

export const LoginHistory = makeModel('LoginHistory', {
  user_id: { type: String, default: null, index: true },
  username: String,
  success: Boolean,
  ip: String,
});

export const Plan = makeModel('Plan', {
  name: { type: String, required: true },
  price: { type: Number, required: true, min: 0 },
  duration_days: { type: Number, required: true, min: 1 },
});

export const Subscription = makeModel('Subscription', {
  merchant_id: { type: String, required: true, unique: true },
  plan_id: { type: String, required: true },
  starts_at: Date,
  expires_at: Date,
  suspended: { type: Boolean, default: false },
  updated_at: { type: Date, default: Date.now },
});

export const SubscriptionHistory = makeModel('SubscriptionHistory', {
  merchant_id: { type: String, required: true, index: true },
  admin_id: { type: String, required: true },
  action: String,
  previous: { type: Schema.Types.Mixed, default: null },
  new: { type: Schema.Types.Mixed, default: null },
});

export const TollRate = makeModel('TollRate', {
  merchant_id: { type: String, required: true },
  category: { type: String, required: true },
  amount: { type: Number, required: true, min: 0 },
  scanner_image: { type: String, default: null },
  shortcut: { type: String, default: '' },
  enabled: { type: Boolean, default: true },
  fine_percent: { type: Number, default: 25 },
}, [{ fields: { merchant_id: 1, category: 1 }, options: { unique: true } }]);

export const ScannerConfig = makeModel('ScannerConfig', {
  merchant_id: { type: String, required: true },
  name: { type: String, required: true },
  kind: { type: String, required: true },
  active: { type: Boolean, default: true },
}, [{ fields: { merchant_id: 1, name: 1 }, options: { unique: true } }]);


export const Transaction = makeModel(
  'Transaction',
  {
    txn_no: { type: Number, required: true, unique: true },
    ticket_no: { type: String },
    ref_no: { type: String },
    fee: { type: Number },
    fine: { type: Number },
    journey: { type: String },
    merchant_id: { type: String, required: true, index: true },
    booth_id: { type: String, required: true, index: true },
    employee_id: { type: String, required: true, index: true },
    vehicle_no: { type: String, required: true },
    category: { type: String, required: true },
    scanner: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    method: {
      type: String,
      enum: ['CASH', 'ONLINE'],
      required: true,
    },
    status: {
      type: String,
      enum: ['SUCCESS', 'FAILED'],
      required: true,
    },
    reference: { type: String, default: null },
    idempotency_key: {
      type: String,
      required: true,
      unique: true,
    },
    print_count: { type: Number, default: 0 },
    // Original booth slip settings captured when this transaction is created.
    // Kept unchanged so historical reprints retain their original layout.
    slip_snapshot: { type: Object, default: null },
  },
  [
    { fields: { booth_id: 1, vehicle_no: 1, created_at: -1 } },
    { fields: { merchant_id: 1, created_at: -1 } },
    { fields: { employee_id: 1, created_at: -1 } },
  ],
  (schema) => {
    const immutableError = () =>
      new Error('Financial transactions are immutable');

    const allowedPrintUpdate = (update: any) => {
      if (!update || Object.keys(update).length !== 1) {
        return false;
      }

      if (!update.$inc || Object.keys(update.$inc).length !== 1) {
        return false;
      }

      return (
        typeof update.$inc.print_count === 'number' &&
        update.$inc.print_count > 0
      );
    };

    for (const operation of [
      'updateOne',
      'updateMany',
      'findOneAndUpdate',
      'replaceOne',
    ]) {
      schema.pre(operation as any, function (this: any) {
        if (!allowedPrintUpdate(this.getUpdate())) {
          throw immutableError();
        }
      });
    }

    for (const operation of [
      'deleteOne',
      'deleteMany',
      'findOneAndDelete',
      'findOneAndRemove',
    ]) {
      schema.pre(operation as any, function () {
        throw new Error(
          'Financial transactions cannot be deleted',
        );
      });
    }
  },
);



export const AuditLog = makeModel('AuditLog', {
  actor_id: { type: String, default: null },
  merchant_id: { type: String, default: null },
  action: String,
  detail: { type: Schema.Types.Mixed, default: {} },
});

export const Counter = makeModel('Counter', {
  name: { type: String, required: true, unique: true },
  value: { type: Number, default: 0 },
});

export const SlipConfig = makeModel('SlipConfig', {
  merchant_id: { type: String, required: true },
  booth_id: { type: String, required: true },

  authority_name: { type: String, default: 'National Highway Authority of India' },
  contractor: { type: String, default: '' },
  plaza: { type: String, default: '' },
  section: { type: String, default: '' },
  address: { type: String, default: '' },
  gst: { type: String, default: '' },
  data: { type: Object, default: {} },
  footer: { type: String, default: 'WISH YOU SAFE & HAPPY JOURNEY' },

}, [{ fields: { merchant_id: 1, booth_id: 1 }, options: { unique: true } }]);