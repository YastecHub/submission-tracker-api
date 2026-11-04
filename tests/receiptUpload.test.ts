import test from 'node:test';
import assert from 'node:assert/strict';
import { detectImageType, isPdf } from '../src/shared/http/imageType';
import { PaymentReceiptService } from '../src/modules/paymentReceipts/application/paymentReceiptService';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(8)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
const pdf = Buffer.from('%PDF-1.7\n%âãÏÓ\n');

test('image type comes from the bytes, not the name or declared type', () => {
  assert.equal(detectImageType(jpeg), 'jpeg');
  assert.equal(detectImageType(png), 'png');
  assert.equal(detectImageType(Buffer.from('GIF89a......')), 'gif');
  assert.equal(detectImageType(webp), 'webp');
  assert.equal(detectImageType(heic), 'heic');
  assert.equal(detectImageType(pdf), null);
  assert.equal(detectImageType(Buffer.from('hello')), null);
  assert.equal(detectImageType(Buffer.alloc(0)), null);
  assert.equal(isPdf(pdf), true);
  assert.equal(isPdf(jpeg), false);
});

function setup(upload: (buffer: Buffer, folder: string) => Promise<{ url: string; publicId: string }>) {
  const created: Array<Record<string, unknown>> = [];
  const repo = {
    findEventById: async () => ({ id: 'e1', title: 'Class dues', amount: '2000', isDeleted: false, isClosed: false, deadline: new Date(Date.now() + 86_400_000), hasTickets: false }),
    findByMatricAndEvent: async () => null,
    create: async (data: Record<string, unknown>) => { created.push(data); return { id: 'r1', ticketQrCode: null, ...data }; },
  };
  return { created, service: new PaymentReceiptService(repo as never, upload) };
}
const student = { id: 's1', matricNumber: '251106026', email: 'a@x.test', fullName: 'OYEBO, Yasir' };
const file = (buffer: Buffer, mimetype = 'image/jpeg') => ({ buffer, size: buffer.length, mimetype }) as Express.Multer.File;

test('receipt upload: PDFs and unreadable files get a clear message, never reach storage', async () => {
  let calls = 0;
  const { service } = setup(async () => { calls += 1; return { url: 'u', publicId: 'p' }; });
  await assert.rejects(service.submit({ eventId: 'e1', file: file(pdf, 'application/pdf') }, student), /not a PDF/);
  await assert.rejects(service.submit({ eventId: 'e1', file: file(Buffer.from('not a picture'), 'application/octet-stream') }, student), /screenshot/);
  assert.equal(calls, 0);
});

test('receipt upload: a photo with a wrong declared type is still accepted', async () => {
  const { service, created } = setup(async () => ({ url: 'https://res.cloudinary.com/x/r.jpg', publicId: 'payment-receipts/r' }));
  const result = await service.submit({ eventId: 'e1', level: '200L', file: file(heic, 'application/octet-stream') }, student);
  assert.equal(result.receipt.id, 'r1');
  assert.equal(created[0].receiptUrl, 'https://res.cloudinary.com/x/r.jpg');
  assert.equal(created[0].matricNumber, '251106026');
});

test('receipt upload: a storage failure says try again (not a crash) and saves nothing', async () => {
  const { service, created } = setup(async () => { throw Object.assign(new Error('Resource not found'), { http_code: 420 }); });
  await assert.rejects(service.submit({ eventId: 'e1', file: file(png, 'image/png') }, student), (error: { statusCode?: number; status?: number; message: string }) => {
    assert.match(error.message, /try again/);
    return true;
  });
  assert.equal(created.length, 0);
});
