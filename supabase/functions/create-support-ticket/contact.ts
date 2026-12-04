// Who replies to a support ticket go to, and the note the support inbox gets.

/** The chat widget gives a guest's conversation a placeholder address. */
export const PLACEHOLDER_EMAIL = /^guest-[^@\s]+@nerveey\.shop$/i;

export const GUEST_EMAIL_REQUIRED = 'Please enter your email address so our team can reply.';

export type TicketContact =
  | { ok: true; contactEmail: string | null }
  | { ok: false; status: number; error: string };

/**
 * A signed-in shopper's conversation already holds their account email, so
 * nothing extra is passed (contactEmail null). A guest's conversation holds
 * the placeholder address, which nobody reads, so the guest must type one.
 * `typed` has passed validateEmail when present.
 */
export function ticketContact(
  conversation: { user_id: string | null; email: string },
  typed: string | undefined,
): TicketContact {
  if (conversation.user_id) return { ok: true, contactEmail: null };
  const email = typeof typed === 'string' ? typed.trim().toLowerCase() : '';
  if (email) return { ok: true, contactEmail: email };
  if (PLACEHOLDER_EMAIL.test(conversation.email)) {
    return { ok: false, status: 400, error: GUEST_EMAIL_REQUIRED };
  }
  return { ok: true, contactEmail: null };
}

export function escapeHtml(text: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  };
  return text.replace(/[&<>"']/g, c => map[c] || c);
}

/** Tells the support inbox that a shopper asked for a person, with the chat so far. */
export function staffNotificationEmail(ticket: {
  ticketNumber: string;
  subject: string;
  replyTo: string;
  customerName: string | null;
  signedIn: boolean;
  transcript: string;
}): string {
  const who = ticket.customerName ? `${ticket.customerName} <${ticket.replyTo}>` : ticket.replyTo;
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Support ticket #${escapeHtml(
    ticket.ticketNumber,
  )}</title></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #222; line-height: 1.5;">
  <h2 style="margin: 0 0 12px;">Support ticket #${escapeHtml(ticket.ticketNumber)}</h2>
  <p style="margin: 0 0 4px;"><strong>Subject:</strong> ${escapeHtml(ticket.subject)}</p>
  <p style="margin: 0 0 4px;"><strong>Reply to:</strong> ${escapeHtml(who)}</p>
  <p style="margin: 0 0 16px;"><strong>Customer:</strong> ${
    ticket.signedIn ? 'signed in' : 'guest'
  }</p>
  <p style="margin: 0 0 4px;"><strong>Chat so far:</strong></p>
  <pre style="white-space: pre-wrap; background: #f5f5f5; padding: 12px; border-radius: 6px; font-family: inherit;">${escapeHtml(
    ticket.transcript,
  )}</pre>
</body></html>`;
}
