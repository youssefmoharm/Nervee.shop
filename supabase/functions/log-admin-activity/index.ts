/**
 * Log Admin Activity Edge Function
 *
 * Lets the dashboard record client-side actions (for example a report
 * export) in the append-only admin_activity_log. Database changes are
 * audited by triggers and RPCs, so entries written here are labelled as
 * client-reported: the action is prefixed with "client.", and the actor's
 * id and email always come from the verified token, never the payload.
 */

import { serve } from 'https://deno.land/std@0.190.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

serve(async req => {
  // Only allow POST requests
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Verify JWT token
  const authHeader = req.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ error: 'Authorization required' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const token = authHeader.split(' ')[1];

  try {
    // Parse request body
    const body = await req.json();

    // Validate required fields
    if (
      typeof body.action !== 'string' ||
      !/^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,3}$/.test(body.action) ||
      body.action.length > 80
    ) {
      return new Response(
        JSON.stringify({ error: 'action must be a dotted lowercase name (max 80 characters)' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // Get Supabase client with service role
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Verify user is admin
    const { data: user, error: userError } = await supabase.auth.getUser(token);
    if (userError || !user.user) {
      return new Response(JSON.stringify({ error: 'Invalid token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Check if user is admin
    const { data: admin, error: adminError } = await supabase
      .from('admin_users')
      .select('user_id')
      .eq('user_id', user.user.id)
      .maybeSingle();

    if (adminError || !admin) {
      return new Response(JSON.stringify({ error: 'Admin access required' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Get IP address
    const ip =
      req.headers.get('X-Forwarded-For') ||
      req.headers.get('CF-Connecting-IP') ||
      req.headers.get('X-Real-IP') ||
      'unknown';

    // Get user agent
    const userAgent = req.headers.get('User-Agent') || 'unknown';

    // Insert activity log
    const clip = (v: unknown, max: number) => (typeof v === 'string' && v ? v.slice(0, max) : null);
    const small = (v: unknown) =>
      v && typeof v === 'object' && JSON.stringify(v).length <= 10_000 ? v : null;
    const { error } = await supabase.from('admin_activity_log').insert({
      user_id: user.user.id,
      user_email: user.user.email ?? 'unknown',
      action: `client.${body.action}`,
      resource_type: clip(body.resourceType, 60),
      resource_id: clip(body.resourceId, 120),
      old_value: small(body.oldValue),
      new_value: small(body.newValue),
      metadata: { source: 'log-admin-activity' },
      ip_address: clip(ip.split(',')[0].trim(), 64),
      user_agent: clip(userAgent, 300),
    });

    if (error) {
      console.error('Failed to log admin activity:', error);
      return new Response(JSON.stringify({ error: 'Failed to log activity' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Unexpected error:', error);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
});
