// server.js
import express from 'express';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// ---- Config ----
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
const ALLOWABLE_SKEW_SECONDS = 300; // ±5 minutes


// ---- Raw body capture (critical!) ----
app.use(
  express.json({
    verify: (req, _res, buf) => {
      // keep exact raw payload for signature verification
      req.rawBody = buf;
    },
  }),
);

// ---- Utils ----
function timingSafeEqual(a, b) {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  if (A.length !== B.length) return false;
  return crypto.timingSafeEqual(A, B);
}

function computeHmac(ts, rawBody, secret) {
  const msg = Buffer.concat([Buffer.from(String(ts)), Buffer.from('.'), rawBody]);
  return crypto.createHmac('sha256', secret).update(msg).digest('base64');
}

function verifyRequest(req) {
  if (!WEBHOOK_SECRET) {
    const e = new Error('WEBHOOK_SECRET not configured');
    e.status = 500;
    throw e;
  }

  const rawBody = req.rawBody;
  if (!rawBody || !(rawBody instanceof Buffer)) {
    const e = new Error('Missing raw body for signature verification');
    e.status = 400;
    throw e;
  }

  const sigHeader = req.header('X-Signature');
  const tsHeader = req.header('X-Timestamp');

  if (!sigHeader || !tsHeader) {
    const e = new Error('Missing security headers (X-Signature, X-Timestamp)');
    e.status = 400;
    throw e;
  }

  // Timestamp window (replay protection)
  const ts = Number(tsHeader);
  if (!Number.isFinite(ts)) {
    const e = new Error('Invalid X-Timestamp');
    e.status = 400;
    throw e;
  }
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > ALLOWABLE_SKEW_SECONDS) {
    const e = new Error('Stale timestamp');
    e.status = 408;
    throw e;
  }

  // Parse signature: expected "v1,hmac-sha256=<base64>"
  const parts = String(sigHeader).split(',');
  const alg = parts[1]?.split('=')[0];
  const signature = parts[1]?.split('=')[1]+ '=';
  if (alg !== 'hmac-sha256' || !signature) {
    const e = new Error('Bad signature format');
    e.status = 400;
    throw e;
  }


  // Compute expected HMAC and compare timing-safe
  const expected = computeHmac(ts, rawBody, WEBHOOK_SECRET);
  if (!timingSafeEqual(expected, signature)) {
    const e = new Error('Invalid signature');
    e.status = 401;
    throw e;
  }
}

// ---- Webhook endpoint ----
app.post('/ecommerce-webhooks/payments', async (req, res) => {
  try {
    verifyRequest(req);

    // Process the event quickly (offload heavy work to a queue if needed)
    const { event, data } = req.body || {};
    /*data = {
         orderId: string,
         hash: string,
         senderAddress: string,
         amount: string,
         tokenSymbol: string,
         chainId: number,
         contractAddress: string,
         status: OrderStatus,
       }
         
       where status
       const OrderStatus: {
         Pending: 'Pending',
         PaymentConfirmed: 'PaymentConfirmed',
         TransactionFailed: 'TransactionFailed',
         Finalized: 'Finalized',
         Refunded: 'Refunded',
         Cancelled: 'Cancelled'
       };
       
       */


    switch (event) {
      case 'payment.initiated':
        // TODO: mark order initiated, log, etc.
        break;
      case 'payment.succeeded':
        // TODO: verify confirmations, credit order, notify, etc.
        break;
      case 'payment.failed':
        // TODO: mark failed/expired, notify, etc.
        break;
      default:
        // Unknown events can be ignored or logged
        break;
    }
    // Return 200 quickly so the sender stops retrying
    return res.status(200).json({ received: true });
  } catch (err) {
    const status = err.status || 500;
    return res.status(status).json({ error: err.message || 'Internal error' });
  }
});

// ---- Health check ----
app.get('/health', (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`Webhook receiver listening on port ${PORT}`);
});
