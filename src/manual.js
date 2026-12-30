// Manual payments: the customer pays through a plain Keepz link and uploads a screenshot,
// then the owner checks that the money arrived and approves the order on /admin.
export const createManualPayments = () => ({
  manual: true,
  async createOrder(id) { return { paymentId: null, url: `/pay?id=${id}` }; },
  // The owner returns the money by hand and marks it on /admin.
  async refund() {},
  callbackPaymentId: () => null,
});

export const MAX_IMAGE = 6 * 1024 * 1024;

/** Trusts the file's own bytes, never the declared type. */
export function imageType(b) {
  if (b.length > 100) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  }
  return null;
}
