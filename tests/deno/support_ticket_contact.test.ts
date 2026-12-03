import {
  GUEST_EMAIL_REQUIRED,
  staffNotificationEmail,
  ticketContact,
} from '../../supabase/functions/create-support-ticket/contact.ts';

// Local helpers, like the other Deno tests: no remote imports to fetch.
function assertEquals(actual: unknown, expected: unknown) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`expected ${e}, got ${a}`);
}

function assertStringIncludes(text: string, part: string) {
  if (!text.includes(part)) throw new Error(`expected to find ${JSON.stringify(part)}`);
}

// A guest's chat holds a placeholder address nobody reads, so a ticket from it
// needs the address the guest typed; a signed-in shopper's chat already has
// their account email.

const guestChat = { user_id: null, email: 'guest-5b1c2d3e@nerveey.shop' };
const shopperChat = { user_id: 'u-1', email: 'nour@example.test' };

Deno.test('a guest ticket uses the email the guest typed', () => {
  assertEquals(ticketContact(guestChat, '  Guest@Example.test '), {
    ok: true,
    contactEmail: 'guest@example.test',
  });
});

Deno.test('a guest ticket without a typed email is refused with a clear message', () => {
  assertEquals(ticketContact(guestChat, undefined), {
    ok: false,
    status: 400,
    error: GUEST_EMAIL_REQUIRED,
  });
  assertEquals(ticketContact(guestChat, '   ').ok, false);
});

Deno.test("a signed-in shopper's ticket keeps their account email", () => {
  assertEquals(ticketContact(shopperChat, 'other@example.test'), { ok: true, contactEmail: null });
});

Deno.test('an older guest chat with a real address needs nothing typed', () => {
  assertEquals(ticketContact({ user_id: null, email: 'real@example.test' }, undefined), {
    ok: true,
    contactEmail: null,
  });
});

Deno.test('the support inbox note escapes what the shopper wrote', () => {
  const html = staffNotificationEmail({
    ticketNumber: 'TK-000042',
    subject: 'Order <b>missing</b>',
    replyTo: 'guest@example.test',
    customerName: null,
    signedIn: false,
    transcript: 'user: <script>alert(1)</script>',
  });
  assertStringIncludes(html, 'Support ticket #TK-000042');
  assertStringIncludes(html, 'Order &lt;b&gt;missing&lt;/b&gt;');
  assertStringIncludes(html, '&lt;script&gt;alert(1)&lt;/script&gt;');
  assertStringIncludes(html, 'guest@example.test');
  assertEquals(html.includes('<script>'), false);
});

Deno.test('the ticket function passes the typed email and tells the support inbox', async () => {
  const source = await Deno.readTextFile(
    new URL('../../supabase/functions/create-support-ticket/index.ts', import.meta.url),
  );
  assertStringIncludes(source, "from './contact.ts'");
  assertStringIncludes(source, 'p_contact_email: contact.contactEmail');
  assertStringIncludes(source, "Deno.env.get('SUPPORT_INBOX_EMAIL')");
  assertEquals(source.includes('/account" style'), false);
});
