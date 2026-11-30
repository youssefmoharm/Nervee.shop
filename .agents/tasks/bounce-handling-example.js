/**
 * Resend Email Bounce Webhook Handler
 * 
 * This example shows how to handle bounce events from Resend webhooks
 * in a Node.js/Express application.
 * 
 * Setup:
 * 1. Create webhook endpoint: POST /api/webhooks/resend
 * 2. Configure webhook in Resend dashboard with this URL
 * 3. Set webhook secret in environment variables
 * 4. Implement email suppression and order update logic
 */

const express = require('express');
const crypto = require('crypto');
const logger = require('./logger'); // Your logging utility

const app = express();
app.use(express.json({ limit: '10mb' }));

// Resend webhook secret (configure in Resend dashboard)
const WEBHOOK_SECRET = process.env.RESEND_WEBHOOK_SECRET;

if (!WEBHOOK_SECRET) {
  console.error('❌ RESEND_WEBHOOK_SECRET is not set in environment variables');
  process.exit(1);
}

// In-memory store for bounce counts (use database in production)
const bounceCounts = new Map();

/**
 * Verify webhook signature
 * Resend signs webhooks using SHA256 with your webhook secret
 */
function verifySignature(payload, signatureHeader) {
  if (!signatureHeader) {
    throw new Error('Missing Resend-Signature header');
  }

  // Extract timestamp and signatures from header
  const timestamp = extractTimestamp(signatureHeader);
  const signatures = extractSignatures(signatureHeader);

  // Check timestamp (prevent replay attacks - 5 minute window)
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > 300) {
    throw new Error('Webhook timestamp expired');
  }

  // Compute expected signature
  const payloadString = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const expectedSignature = crypto
    .createHmac('sha256', WEBHOOK_SECRET)
    .update(`${timestamp}.${payloadString}`)
    .digest('hex');

  // Compare signatures (constant time comparison)
  if (!constantTimeCompare(signatures[0], expectedSignature)) {
    throw new Error('Invalid webhook signature');
  }

  return true;
}

function extractTimestamp(signature) {
  const timestampMatch = signature.match(/t=(\d+)/);
  if (!timestampMatch) {
    throw new Error('Missing timestamp in signature');
  }
  return parseInt(timestampMatch[1], 10);
}

function extractSignatures(signature) {
  const signatureMatches = signature.match(/v1=[a-f0-9]+/g);
  if (!signatureMatches) {
    throw new Error('Missing signature in header');
  }
  return signatureMatches.map(s => s.split('=')[1]);
}

function constantTimeCompare(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

/**
 * Suppress an email from future sends
 */
async function suppressEmail(email, reason, details = '') {
  // In production, use your database
  console.log(`[SUPPRESS] ${email} - ${reason}: ${details}`);
  
  // Example: Update database
  // await db('customers')
  //   .where('email', email)
  //   .update({ is_suppressed: true, suppression_reason: reason, updated_at: new Date() });
  
  return true;
}

/**
 * Increment bounce count for email
 */
function incrementBounceCount(email) {
  const current = bounceCounts.get(email) || 0;
  bounceCounts.set(email, current + 1);
  return current + 1;
}

/**
 * Reset bounce count (successful delivery after bounces)
 */
function resetBounceCount(email) {
  bounceCounts.delete(email);
}

/**
 * Handle bounce event from Resend
 */
async function handleBounceEvent(event) {
  const { recipient, bounce_type, reason, tag } = event;

  console.log(`📧 Bounce event: ${recipient} - ${bounce_type}`);

  try {
    if (bounce_type === 'hard') {
      // Hard bounce: suppress immediately
      await suppressEmail(
        recipient,
        'hard_bounce',
        reason || 'Email permanently rejected'
      );
    } else if (bounce_type === 'soft') {
      // Soft bounce: increment counter, suppress after 3 occurrences
      const count = incrementBounceCount(recipient);
      console.log(`[BOUNCE_COUNT] ${recipient}: ${count}/3`);

      if (count >= 3) {
        await suppressEmail(
          recipient,
          'soft_bounce_repeat',
          reason || 'Multiple delivery failures'
        );
        bounceCounts.delete(recipient);
      }
    }

    // Update order records if tag is present
    if (tag) {
      console.log(`[UPDATE_ORDER] Order ${tag}: email_status = ${event.status}`);
      // await updateOrderEmailStatus(tag, event.status);
    }

    logger.info('Bounce event processed successfully', { recipient, bounce_type, tag });
    return { success: true };

  } catch (error) {
    logger.error('Error processing bounce event', {
      error: error.message,
      recipient,
      tag
    });
    throw error;
  }
}

/**
 * Handle complaint event (spam report)
 */
async function handleComplaintEvent(event) {
  const { recipient, reason } = event;

  console.log(`⚠️ Complaint event: ${recipient} - ${reason}`);

  // Suppress immediately and mark as spam complaint
  await suppressEmail(
    recipient,
    'spam_complaint',
    reason || 'User marked as spam'
  );

  logger.warn('Spam complaint processed', { recipient });
  return { success: true };
}

/**
 * Webhook endpoint
 * Configure this in Resend dashboard: https://resend.com/webhooks
 */
app.post('/api/webhooks/resend', async (req, res) => {
  try {
    // Verify signature
    const signature = req.headers['resend-signature'];
    verifySignature(req.body, signature);

    const event = req.body;

    // Route to appropriate handler based on event type
    switch (event.type) {
      case 'bounce':
        await handleBounceEvent(event);
        break;
      case 'complaint':
        await handleComplaintEvent(event);
        break;
      case 'delivered':
        // Reset bounce count on successful delivery
        resetBounceCount(event.recipient);
        console.log(`✅ Delivery confirmed: ${event.recipient}`);
        break;
      default:
        console.log(`[UNKNOWN_EVENT] ${event.type}`);
    }

    res.status(200).json({ received: true });

  } catch (error) {
    console.error('Webhook error:', error.message);
    res.status(400).json({ error: error.message });
  }
});

/**
 * Health check endpoint
 */
app.get('/api/webhooks/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'resend-webhook-handler',
    uptime: process.uptime()
  });
});

// Start server only if running directly (not during tests)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Resend webhook handler listening on port ${PORT}`);
  });
}

module.exports = app;