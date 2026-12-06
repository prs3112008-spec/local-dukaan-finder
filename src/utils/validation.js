import { z } from 'zod';

const MAX_STOCK_QTY = 1_000_000;
const MAX_CURRENCY_AMOUNT = 10_000_000;
const MAX_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const trimmedText = (label, min, max) =>
  z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be ${max} characters or fewer.`);

const requiredNumber = z.preprocess(
  (value) => (typeof value === 'string' && !value.trim() ? Number.NaN : value),
  z.coerce.number().finite('Enter a valid number.')
);

const currencyAmount = requiredNumber.pipe(
  z
    .number()
    .positive('Amount must be greater than zero.')
    .max(MAX_CURRENCY_AMOUNT, `Amount cannot exceed ₹${MAX_CURRENCY_AMOUNT}.`)
);

export function normalizeIndianPhone(value = '') {
  const normalized = String(value).trim().replace(/[\s()+-]/g, '');
  return normalized.length === 12 && normalized.startsWith('91')
    ? normalized.slice(2)
    : normalized;
}

export const indianPhoneSchema = z
  .string()
  .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number.');

const optionalIndianPhoneSchema = z
  .string()
  .trim()
  .transform(normalizeIndianPhone)
  .pipe(z.union([z.literal(''), indianPhoneSchema]));

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z.string().min(1, 'Enter your password.').max(128, 'Password is too long.')
});

export const signupSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.')
});

export const passwordResetRequestSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254)
});

export const passwordUpdateSchema = z
  .object({
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters.')
      .max(128, 'Password must be 128 characters or fewer.'),
    confirmPassword: z.string().min(1, 'Confirm your new password.')
  })
  .refine((value) => value.password === value.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.'
  });

export const storeRegistrationSchema = z.object({
  name: trimmedText('Shop name', 2, 100),
  area: trimmedText('Area', 2, 80),
  address: z.string().trim().max(200, 'Address must be 200 characters or fewer.'),
  phone: indianPhoneSchema
});

export const inventoryItemSchema = z.object({
  name: trimmedText('Item name', 2, 100),
  price: requiredNumber.pipe(
    z
      .number()
      .positive('Price must be greater than zero.')
      .max(MAX_CURRENCY_AMOUNT, `Price cannot exceed ₹${MAX_CURRENCY_AMOUNT}.`)
  ),
  unit: trimmedText('Unit', 1, 32),
  stockQty: requiredNumber.pipe(
    z
      .number()
      .int('Quantity must be a whole number.')
      .min(0, 'Quantity cannot be negative.')
      .max(MAX_STOCK_QTY, `Quantity cannot exceed ${MAX_STOCK_QTY}.`)
  )
});

export const stockUpdateSchema = z.object({
  quantity: z
    .number()
    .int('Quantity must be a whole number.')
    .min(0, 'Quantity cannot be negative.')
    .max(MAX_STOCK_QTY, `Quantity cannot exceed ${MAX_STOCK_QTY}.`),
  delta: z.union([z.literal(-1), z.literal(1)])
});

export const khataCustomerSchema = z.object({
  name: trimmedText('Customer name', 2, 100),
  phone: optionalIndianPhoneSchema
});

export const khataTransactionSchema = z.object({
  amount: currencyAmount,
  customerId: z.coerce.number().int().positive('Select a customer first.'),
  type: z.enum(['add', 'subtract'])
});

export const customerDemandSchema = z.object({
  itemName: trimmedText('Item name', 2, 100),
  quantity: requiredNumber.pipe(
    z
      .number()
      .int('Quantity must be a whole number.')
      .min(1, 'Quantity must be at least 1.')
      .max(500, 'Quantity cannot exceed 500.')
  ),
  unit: trimmedText('Unit', 1, 32),
  frequency: z.enum(['once', 'weekly'])
});

export const wholesaleRestockSchema = z.object({
  phone: optionalIndianPhoneSchema,
  items: z
    .array(
      z.object({
        name: trimmedText('Item name', 2, 100),
        quantity: z
          .number()
          .int('Reorder quantity must be a whole number.')
          .min(1, 'Reorder quantity must be greater than zero.')
          .max(MAX_STOCK_QTY, `Reorder quantity cannot exceed ${MAX_STOCK_QTY}.`)
      })
    )
    .min(1, 'There are no items to reorder.')
});

const FIELD_LABELS = {
  address: 'Address',
  confirmPassword: 'Confirm password',
  customerId: 'Customer',
  email: 'Email',
  frequency: 'Frequency',
  itemName: 'Item name',
  name: 'Name',
  password: 'Password',
  phone: 'Phone',
  price: 'Price',
  quantity: 'Quantity',
  stockQty: 'Stock quantity',
  unit: 'Unit'
};

export function getValidationMessage(error) {
  const issue = error?.issues?.[0];
  if (!issue) return 'Check the entered details and try again.';
  const field = issue.path.at(-1);
  const label = FIELD_LABELS[field] || 'Input';
  return `${label}: ${issue.message}`;
}

export async function validateProductImage(file) {
  if (!(file instanceof Blob)) {
    return { success: false, message: 'Choose a valid image file.' };
  }
  if (file.size > MAX_PRODUCT_IMAGE_BYTES) {
    return { success: false, message: 'Product photos must be 2 MB or smaller.' };
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return { success: false, message: 'Choose a JPEG, PNG, or WebP image.' };
  }

  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const isJpeg = header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
  const isPng =
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47;
  const isWebp =
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46 &&
    header[8] === 0x57 &&
    header[9] === 0x45 &&
    header[10] === 0x42 &&
    header[11] === 0x50;

  const signatureMatchesType =
    (file.type === 'image/jpeg' && isJpeg) ||
    (file.type === 'image/png' && isPng) ||
    (file.type === 'image/webp' && isWebp);
  return signatureMatchesType
    ? { success: true, data: file }
    : { success: false, message: 'The file contents do not match a supported image type.' };
}
