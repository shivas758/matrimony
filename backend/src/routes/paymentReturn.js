// PhonePe's two ways back to us (SPEC §9.27 E):
//   GET  /payment/return?order=<merchantOrderId> — where PhonePe's checkout page sends the
//        payer when they finish. Checks the order with PhonePe (so the payment is recorded
//        even if the app is closed) and says what happened; the payer closes the tab and
//        the app shows the same.
//   POST /api/payments/phonepe/webhook — PhonePe's server-to-server callback (optional;
//        Authorization = SHA256("username:password")).
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asyncHandler } from '../lib/errors.js';
import { escapeXml as esc } from '../lib/photos.js';
import { handlePhonepeWebhook, phonepePaymentByOrder, syncPhonepePayment } from '../lib/payments.js';

export const paymentReturnRouter = Router();

paymentReturnRouter.post(
  '/api/payments/phonepe/webhook',
  asyncHandler(async (req, res) => {
    res.json(await handlePhonepeWebhook(req.get('authorization'), req.body));
  }),
);

const returnLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).type('html').send(page({ title: 'Please wait a moment', body: 'Too many checks — close this page and look in the app.', tone: 'wait' })),
});

const TONES = {
  ok: { color: '#1E7B4F', mark: '✓' },
  wait: { color: '#B7791F', mark: '…' },
  bad: { color: '#B42318', mark: '!' },
};

function page({ title, body, tone, test = false, refresh = false }) {
  const t = TONES[tone] ?? TONES.wait;
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#540729">
<meta name="robots" content="noindex">
${refresh ? '<meta http-equiv="refresh" content="8">' : ''}
<title>${esc(title)} — Wedbook</title>
<style>
  body { margin:0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background:#FAF7F2; color:#1F1A1C; }
  header { background:#540729; color:#fff; padding:14px 20px; font-weight:600; letter-spacing:.3px; }
  main { max-width:520px; margin:0 auto; padding:36px 22px; text-align:center; }
  .mark { width:84px; height:84px; border-radius:50%; margin:0 auto 18px; display:flex; align-items:center;
          justify-content:center; font-size:44px; font-weight:700; color:${t.color}; background:${t.color}1f; }
  h1 { font-size:1.45rem; margin:0 0 12px; }
  p { line-height:1.55; color:#4A4346; margin:0 0 14px; }
  .close { margin-top:22px; padding:14px 16px; border-radius:14px; background:#fff; border:1px solid #EBE3DA; }
  .test { display:inline-block; margin-top:18px; padding:6px 12px; border-radius:999px; background:#FFF4D6;
          color:#7A5A00; font-size:.85rem; font-weight:600; }
</style>
</head><body>
<header>Wedbook</header>
<main>
  <div class="mark">${t.mark}</div>
  <h1>${esc(title)}</h1>
  <p>${esc(body)}</p>
  <div class="close"><b>Close this page</b> (✕ at the top) to go back to the Wedbook app.</div>
  ${test ? '<div class="test">PhonePe test mode — no real money was charged</div>' : ''}
</main>
</body></html>`;
}

function describe(payment) {
  const community = payment.purpose === 'extra_community';
  switch (payment.status) {
    case 'paid':
      return {
        tone: 'ok',
        title: 'Payment successful',
        body: community
          ? 'Your payment is received and the community is added to your Wedbook Agent account.'
          : 'Your registration fee is received. Your profile goes live as soon as your agent has approved you.',
      };
    case 'refund_due':
      return {
        tone: 'wait',
        title: 'Payment received',
        body: community
          ? 'This community did not need this payment any more, so we will refund it within 5–7 working days.'
          : 'This profile was already paid for, so we will refund this payment within 5–7 working days.',
      };
    case 'failed':
      return {
        tone: 'bad',
        title: 'Payment not completed',
        body: 'The payment did not go through. If money left your account, your bank returns it automatically. You can try again in the app.',
      };
    default:
      return {
        tone: 'wait',
        title: 'Payment is processing',
        body: 'PhonePe has not confirmed this payment yet — this can take a few minutes. The app updates as soon as it is confirmed; you do not need to pay again.',
        refresh: true,
      };
  }
}

paymentReturnRouter.get(
  '/payment/return',
  returnLimiter,
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const order = typeof req.query.order === 'string' ? req.query.order.slice(0, 80) : '';
    let payment = order ? await phonepePaymentByOrder(order) : null;
    if (!payment) {
      return res.status(404).type('html').send(
        page({ tone: 'bad', title: 'Payment not found', body: 'We could not find this payment. Please check the Wedbook app.' }),
      );
    }
    try {
      payment = await syncPhonepePayment(payment);
    } catch (e) {
      console.error('[payments] return page could not check', order, e.message);
    }
    const d = describe(payment);
    res.type('html').send(page({ ...d, test: payment.provider_env !== 'production' }));
  }),
);
