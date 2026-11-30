/**
 * Resend Email Tracking Webhook Handler
 * 
 * This example shows how to handle tracking events from Resend webhooks
 * in a Node.js/Express application.
 * 
 * Features:
 * - Track delivered, opened, clicked, bounced, and complained events
 * - Signature verification for security
 * - Database integration examples
 * - Metric aggregation
 * - Email suppression for bounces/complaints
 * 
 * Setup:
 * 1. Create webhook endpoint: POST /api/webhooks/resend-tracking
 * 2. Configure webhook in Resend dashboard with this URL
 * 3. Set webhook secret in environment variables
 * 4. Set up database tables for tracking events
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

// In-memory stores (use database in production)
const bounceCounts = new Map();
const openCounts = new Map();

/**
 * Initialize database tables for tracking
 * Run this on application startup
 */
function initDatabase() {
  // Example SQL for creating tracking tables
  const sql = `
    -- Tracking events table
    CREATE TABLE IF NOT EXISTS tracking_events (
      id SERIAL PRIMARY KEY,
      event_id VARCHAR(255) UNIQUE NOT NULL,
      type VARCHAR(50) NOT NULL,
      created_at TIMESTAMP NOT NULL,
      recipient TEXT,
      sender TEXT,
      subject TEXT,
      raw_data JSONB,
      created_at_db TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    
    -- Email stats aggregate table
    CREATE TABLE IF NOT EXISTS email_stats (
      id SERIAL PRIMARY KEY,
      delivered_count BIGINT DEFAULT 0,
      opened_count BIGINT DEFAULT 0,
      clicked_count BIGINT DEFAULT 0,
      bounced_count BIGINT DEFAULT 0,
      complained_count BIGINT DEFAULT 0,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    
    -- Suppression list table
    CREATE TABLE IF NOT EXISTS email_suppression (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) UNIQUE NOT NULL,
      reason VARCHAR(100) NOT NULL,
      details TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
    
    -- Indexes for performance
    CREATE INDEX IF NOT EXISTS idx_tracking_events_type ON tracking_events(type);
    CREATE INDEX IF NOT EXISTS idx_tracking_events_created_at ON tracking_events(created_at);
    CREATE INDEX IF NOT EXISTS idx_email_suppression_email ON email_suppression(email);
  `;
  
  console.log('Database tables initialized');
  return sql;
}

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
  const signatureMatches = signature.match(/v[0-9]+=[a-f0-9]+/g);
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
 * Store tracking event in database
 */
async function storeTrackingEvent(event) {
  const { id, type, created_at, data } = event;
  const { to, from, subject, id: emailId } = data;

  // Format timestamp
  const createdAt = new Date(created_at);

  // Store event
  await db('tracking_events').insert({
    event_id: emailId,
    type,
    created_at: createdAt,
    recipient: Array.isArray(to) ? to.join(',') : to,
    sender: from,
    subject,
    raw_data: JSON.stringify(data)
  });

  // Update metrics
  await updateMetrics(type);

  return true;
}

/**
 * Update aggregate metrics
 */
async function updateMetrics(type) {
  const incrementField = {
    delivered: 'delivered_count',
    opened: 'opened_count',
    clicked: 'clicked_count',
    bounce: 'bounced_count',
    complaint: 'complained_count'
  }[type];

  if (incrementField) {
    await db('email_stats').increment(incrementField, 1);
  }
}

/**
 * Check if email is suppressed
 */
async function isSuppressed(email) {
  const result = await db('email_suppression')
    .where('email', email)
    .first();
  
  return !!result;
}

/**
 * Suppress an email from future sends
 */
async function suppressEmail(email, reason, details = '') {
  await db('email_suppression').insert({
    email,
    reason,
    details
  }).onConflict('email').ignore();

  console.log(`[SUPPRESS] ${email} - ${reason}: ${details}`);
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
 * Increment open count for email
 */
function incrementOpenCount(email) {
  const current = openCounts.get(email) || 0;
  openCounts.set(email, current + 1);
  return current + 1;
}

/**
 * Reset open count (new email sent)
 */
function resetOpenCount(email) {
  openCounts.delete(email);
}

/**
 * Handle delivered event
 */
async function handleDeliveredEvent(event) {
  const { recipient, id } = event.data;

  console.log(`✅ Delivered: ${id} to ${recipient}`);

  // Reset bounce count on successful delivery
  if (Array.isArray(recipient)) {
    recipient.forEach(email => resetBounceCount(email));
  } else {
    resetBounceCount(recipient);
  }

  // Store event
  await storeTrackingEvent(event);

  return { success: true };
}

/**
 * Handle opened event
 */
async function handleOpenedEvent(event) {
  const { recipient, id, ip, user_agent } = event.data;

  console.log(`👁️ Opened: ${id} by ${recipient}`);

  // Track unique opens (optional)
  const openCount = incrementOpenCount(id);
  if (openCount > 1) {
    console.log(`[REPEAT_OPEN] Email ${id} opened ${openCount} times`);
  }

  // Store event
  await storeTrackingEvent(event);

  // Log IP and user agent for analytics
  logger.info('Email opened', {
    email_id: id,
    recipient,
    ip,
    user_agent
  });

  return { success: true };
}

/**
 * Handle clicked event
 */
async function handleClickedEvent(event) {
  const { recipient, id, url, ip, user_agent } = event.data;

  console.log(`🖱️ Clicked: ${id} - ${url} by ${recipient}`);

  // Store event
  await storeTrackingEvent(event);

  // Log click for analytics
  logger.info('Email clicked', {
    email_id: id,
    recipient,
    url,
    ip,
    user_agent
  });

  // Redirect after click (optional - if track_redirect is enabled in Resend)
  // The URL will have _rd tracking parameter
  // if (url.includes('_rd=')) {
  //   const redirectUrl = extractRedirectUrl(url);
  //   return { redirect: redirectUrl };
  // }

  return { success: true };
}

/**
 * Handle bounce event
 */
async function handleBounceEvent(event) {
  const { recipient, id, bounce_type, reason } = event;

  console.log(`📧 Bounce event: ${id} - ${bounce_type}`);

  try {
    if (bounce_type === 'hard') {
      // Hard bounce: suppress immediately
      if (Array.isArray(recipient)) {
        await Promise.all(recipient.map(email => 
          suppressEmail(email, 'hard_bounce', reason || 'Email permanently rejected')
        ));
      } else {
        await suppressEmail(recipient, 'hard_bounce', reason || 'Email permanently rejected');
      }
    } else if (bounce_type === 'soft') {
      // Soft bounce: increment counter, suppress after 3 occurrences
      if (Array.isArray(recipient)) {
        for (const email of recipient) {
          const count = incrementBounceCount(email);
          console.log(`[BOUNCE_COUNT] ${email}: ${count}/3`);

          if (count >= 3) {
            await suppressEmail(email, 'soft_bounce_repeat', reason || 'Multiple delivery failures');
            resetBounceCount(email);
          }
        }
      } else {
        const count = incrementBounceCount(recipient);
        console.log(`[BOUNCE_COUNT] ${recipient}: ${count}/3`);

        if (count >= 3) {
          await suppressEmail(recipient, 'soft_bounce_repeat', reason || 'Multiple delivery failures');
          resetBounceCount(recipient);
        }
      }
    }

    // Store event
    await storeTrackingEvent(event);

    logger.info('Bounce event processed successfully', { 
      email_id: id, 
      recipient, 
      bounce_type 
    });

    return { success: true };

  } catch (error) {
    logger.error('Error processing bounce event', {
      error: error.message,
      email_id: id,
      recipient
    });
    throw error;
  }
}

/**
 * Handle complaint event (spam report)
 */
async function handleComplaintEvent(event) {
  const { recipient, id, reason } = event;

  console.log(`⚠️ Complaint event: ${id} - ${reason}`);

  try {
    // Suppress immediately
    if (Array.isArray(recipient)) {
      await Promise.all(recipient.map(email => 
        suppressEmail(email, 'spam_complaint', reason || 'User marked as spam')
      ));
    } else {
      await suppressEmail(recipient, 'spam_complaint', reason || 'User marked as spam');
    }

    // Store event
    await storeTrackingEvent(event);

    logger.warn('Spam complaint processed', { 
      email_id: id, 
      recipient 
    });

    return { success: true };

  } catch (error) {
    logger.error('Error processing complaint event', {
      error: error.message,
      email_id: id,
      recipient
    });
    throw error;
  }
}

/**
 * Webhook endpoint
 * Configure this in Resend dashboard: https://resend.com/webhooks
 */
app.post('/api/webhooks/resend-tracking', async (req, res) => {
  try {
    // Verify signature
    const signature = req.headers['resend-signature'];
    verifySignature(req.body, signature);

    const event = req.body;

    console.log(`[WEBHOOK] Received event: ${event.type}`);

    // Route to appropriate handler based on event type
    switch (event.type) {
      case 'delivered':
        await handleDeliveredEvent(event);
        break;
      case 'opened':
        await handleOpenedEvent(event);
        break;
      case 'clicked':
        await handleClickedEvent(event);
        break;
      case 'bounce':
        await handleBounceEvent(event);
        break;
      case 'complaint':
        await handleComplaintEvent(event);
        break;
      default:
        console.log(`[UNKNOWN_EVENT] ${event.type}`);
        // Still store unknown events for analysis
        await storeTrackingEvent(event);
    }

    res.status(200).json({ received: true });

  } catch (error) {
    console.error('Webhook error:', error.message);
    logger.error('Webhook processing error', { error: error.message });
    
    // Return 400 for signature/validation errors
    if (error.message.includes('Invalid webhook signature') || 
        error.message.includes('timestamp expired')) {
      res.status(401).json({ error: error.message });
    } else {
      res.status(400).json({ error: error.message });
    }
  }
});

/**
 * Health check endpoint
 */
app.get('/api/webhooks/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'resend-tracking-webhook',
    uptime: process.uptime(),
    bounceCountStoreSize: bounceCounts.size,
    openCountStoreSize: openCounts.size
  });
});

/**
 * Get tracking metrics
 * GET /api/webhooks/metrics
 */
app.get('/api/webhooks/metrics', async (req, res) => {
  try {
    const stats = await db('email_stats').first();
    
    const metrics = {
      delivered: stats?.delivered_count || 0,
      opened: stats?.opened_count || 0,
      clicked: stats?.clicked_count || 0,
      bounced: stats?.bounced_count || 0,
      complained: stats?.complained_count || 0
    };

    // Calculate rates
    const totalSent = metrics.delivered + metrics.bounced + metrics.complained;
    const deliveryRate = totalSent > 0 ? ((metrics.delivered / totalSent) * 100).toFixed(1) : '0.0';
    const openRate = metrics.delivered > 0 ? ((metrics.opened / metrics.delivered) * 100).toFixed(1) : '0.0';
    const clickRate = metrics.delivered > 0 ? ((metrics.clicked / metrics.delivered) * 100).toFixed(1) : '0.0';
    const bounceRate = metrics.delivered > 0 ? ((metrics.bounced / metrics.delivered) * 100).toFixed(1) : '0.0';

    res.json({
      ...metrics,
      rates: {
        delivery: `${deliveryRate}%`,
        open: `${openRate}%`,
        click: `${clickRate}%`,
        bounce: `${bounceRate}%`
      },
      lastUpdated: new Date().toISOString()
    });

  } catch (error) {
    logger.error('Error fetching metrics', { error });
    res.status(500).json({ error: 'Failed to fetch metrics' });
  }
});

/**
 * Get recent tracking events
 * GET /api/webhooks/events?limit=50&type=delivered
 */
app.get('/api/webhooks/events', async (req, res) => {
  try {
    const { limit = 50, type } = req.query;
    
    let query = db('tracking_events').orderBy('created_at', 'desc').limit(parseInt(limit));
    
    if (type) {
      query = query.where('type', type);
    }

    const events = await query;

    res.json({
      events: events.map(event => ({
        ...event,
        created_at: event.created_at ? new Date(event.created_at).toISOString() : null
      })),
      count: events.length,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    logger.error('Error fetching events', { error });
    res.status(500).json({ error: 'Failed to fetch events' });
  }
});

/**
 * Get suppression list
 * GET /api/webhooks/suppression
 */
app.get('/api/webhooks/suppression', async (req, res) => {
  try {
    const suppressionList = await db('email_suppression').select('*').orderBy('created_at', 'desc');
    
    res.json({
      suppressionList,
      count: suppressionList.length,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    logger.error('Error fetching suppression list', { error });
    res.status(500).json({ error: 'Failed to fetch suppression list' });
  }
});

/**
 * Remove email from suppression list (for testing)
 * DELETE /api/webhooks/suppression/:email
 */
app.delete('/api/webhooks/suppression/:email', async (req, res) => {
  try {
    const { email } = req.params;
    
    await db('email_suppression')
      .where('email', email)
      .del();

    res.json({ 
      message: 'Email removed from suppression list',
      email
    });

  } catch (error) {
    logger.error('Error removing from suppression list', { error });
    res.status(500).json({ error: 'Failed to remove from suppression list' });
  }
});

// Start server only if running directly (not during tests)
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Resend tracking webhook handler listening on port ${PORT}`);
    console.log('Available endpoints:');
    console.log('  POST /api/webhooks/resend-tracking  (webhook handler)');
    console.log('  GET  /api/webhooks/health            (health check)');
    console.log('  GET  /api/webhooks/metrics           (tracking metrics)');
    console.log('  GET  /api/webhooks/events            (recent events)');
    console.log('  GET  /api/webhooks/suppression       (suppression list)');
    console.log('  DELETE /api/webhooks/suppression/:email  (remove from suppression)');
  });
}

module.exports = app;