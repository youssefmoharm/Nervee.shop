import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode, ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import ChatbotAIWidget from '../../components/support/ChatbotAI';

/**
 * The widget gave a guest a new address on every message (guest-<now>@...),
 * and chat-ai refuses a follow-up whose address differs from the first, so a
 * guest could never send a second message. It also sent the public key
 * instead of a signed-in shopper's token, and the ticket request carried no
 * token and a fresh placeholder address, so it was refused for everyone.
 */

const authState = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; user_metadata: Record<string, string> },
  session: null as null | { access_token: string },
}));

vi.mock('../../context/AuthContext', () => ({ useAuth: () => authState }));
vi.mock('../../context/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('../../lib/supabase', () => ({ SUPABASE_ANON_KEY: 'sb_publishable_test' }));
vi.mock('../../lib/apiEndpoints', () => ({
  getEndpoint: (name: string) => `https://functions.test/${name}`,
}));
vi.mock('../../lib/i18n', () => ({ useI18n: () => ({ t: (s: string) => s }) }));
vi.mock('../../lib/sentry', () => ({ logError: vi.fn() }));
vi.mock('../../hooks/useEscapeKey', () => ({ useEscapeKey: () => {} }));
vi.mock('focus-trap-react', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));

type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

const calls: Call[] = [];
let chatReply: Record<string, unknown> = { conversationId: 'conv-1', response: 'Happy to help.' };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderChat(ui: ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

let chatStatus = 200;

beforeEach(() => {
  calls.length = 0;
  chatStatus = 200;
  sessionStorage.clear();
  authState.user = null;
  authState.session = null;
  chatReply = { conversationId: 'conv-1', response: 'Happy to help.' };
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({
      url,
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(String(init?.body)),
    });
    return url.endsWith('CREATE_SUPPORT_TICKET')
      ? json({ success: true, ticketId: 't-1', ticketNumber: 'TK-004211' })
      : json(chatReply, chatStatus);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function send(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(screen.getByLabelText('Chat message'), `${text}{enter}`);
  await screen.findByText(text);
}

describe('Support chat widget', () => {
  it("keeps a guest's address for the whole conversation", async () => {
    const user = userEvent.setup();
    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);

    await send(user, 'Do you ship to Alexandria?');
    await screen.findByText('Happy to help.');
    await send(user, 'And how long does it take?');

    const chat = calls.filter(c => c.url.endsWith('CHAT_AI'));
    expect(chat).toHaveLength(2);
    expect(chat[0].body.email).toMatch(/^guest-[^@]+@nerveey\.shop$/);
    expect(chat[1].body.email).toBe(chat[0].body.email);
    expect(chat[1].body.conversationId).toBe('conv-1');
    expect(chat[0].headers.Authorization).toBe('Bearer sb_publishable_test');
  });

  it("sends a signed-in shopper's token so the chat can see their orders", async () => {
    authState.user = {
      id: 'u-1',
      email: 'nour@example.test',
      user_metadata: { first_name: 'Nour' },
    };
    authState.session = { access_token: 'shopper-jwt' };
    const user = userEvent.setup();
    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);

    await send(user, 'Where is my order?');

    const [chat] = calls;
    expect(chat.headers.Authorization).toBe('Bearer shopper-jwt');
    expect(chat.headers.apikey).toBe('sb_publishable_test');
    expect(chat.body.email).toBe('nour@example.test');
  });

  it('asks a guest for an email before opening a ticket and sends it', async () => {
    chatReply = { ...chatReply, requiresEscalation: true };
    const user = userEvent.setup();
    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);

    await send(user, 'My parcel arrived damaged');
    await user.type(await screen.findByLabelText('Ticket subject'), 'Damaged parcel');
    const create = screen.getByRole('button', { name: 'Create Support Ticket' });
    expect(create).toBeDisabled();

    await user.type(screen.getByLabelText('Your email address'), 'guest@example.test');
    expect(create).toBeEnabled();
    await user.click(create);

    expect(
      await screen.findByText(/Support ticket #TK-004211 has been created/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/account page/)).not.toBeInTheDocument();
    const chat = calls.find(c => c.url.endsWith('CHAT_AI'))!;
    const ticket = calls.find(c => c.url.endsWith('CREATE_SUPPORT_TICKET'))!;
    expect(ticket.body).toMatchObject({
      conversationId: 'conv-1',
      email: chat.body.email,
      contactEmail: 'guest@example.test',
      subject: 'Damaged parcel',
      priority: 'normal',
    });
    expect(String(ticket.body.description)).toContain('user: My parcel arrived damaged');
  });

  it("opens a signed-in shopper's ticket with their token and no extra email", async () => {
    authState.user = {
      id: 'u-1',
      email: 'nour@example.test',
      user_metadata: { first_name: 'Nour' },
    };
    authState.session = { access_token: 'shopper-jwt' };
    chatReply = { ...chatReply, requiresEscalation: true };
    const user = userEvent.setup();
    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);

    await send(user, 'I was charged twice');
    await user.type(await screen.findByLabelText('Ticket subject'), 'Double charge');
    expect(screen.queryByLabelText('Your email address')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create Support Ticket' }));

    await screen.findByText(/Support ticket #TK-004211 has been created/);
    const ticket = calls.find(c => c.url.endsWith('CREATE_SUPPORT_TICKET'))!;
    expect(ticket.headers.Authorization).toBe('Bearer shopper-jwt');
    expect(ticket.body.email).toBe('nour@example.test');
    expect(ticket.body).not.toHaveProperty('contactEmail');
  });

  it('shows suggested questions first and sends the one tapped', async () => {
    const user = userEvent.setup();
    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);

    await user.click(await screen.findByRole('button', { name: 'How much is shipping?' }));
    await screen.findByText('Happy to help.');
    expect(calls[0].body.message).toBe('How much is shipping?');
    expect(screen.queryByRole('button', { name: 'How do returns work?' })).not.toBeInTheDocument();
  });

  it('turns store pages and email addresses in a reply into links', async () => {
    chatReply = {
      ...chatReply,
      response:
        'Check /track-order or the cardigan at /product/heavy-ribbed-cardigan. Email nerveey.shop58@gmail.com.',
    };
    const user = userEvent.setup();
    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);

    await send(user, 'Where is my order?');
    expect(await screen.findByRole('link', { name: '/track-order' })).toHaveAttribute(
      'href',
      '/track-order',
    );
    expect(screen.getByRole('link', { name: '/product/heavy-ribbed-cardigan' })).toHaveAttribute(
      'href',
      '/product/heavy-ribbed-cardigan',
    );
    expect(screen.getByRole('link', { name: 'nerveey.shop58@gmail.com' })).toHaveAttribute(
      'href',
      'mailto:nerveey.shop58@gmail.com',
    );
  });

  it('explains a rate limit and gives the message back to resend', async () => {
    chatStatus = 429;
    chatReply = { error: 'Too many messages. Please wait a minute.' };
    const user = userEvent.setup();
    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);

    await send(user, 'Hello?');
    expect(await screen.findByText(/sending messages quickly/)).toBeInTheDocument();
    expect(screen.getByLabelText('Chat message')).toHaveValue('Hello?');
  });

  it('keeps the conversation after a page reload', async () => {
    const user = userEvent.setup();
    const first = renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);
    await send(user, 'Do you ship to Aswan?');
    await screen.findByText('Happy to help.');
    first.unmount();

    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);
    expect(await screen.findByText('Do you ship to Aswan?')).toBeInTheDocument();
    await send(user, 'How long?');
    const chat = calls.filter(c => c.url.endsWith('CHAT_AI'));
    expect(chat[1].body.conversationId).toBe('conv-1');
    expect(chat[1].body.email).toBe(chat[0].body.email);
  });

  it('starts a new conversation from the header button', async () => {
    const user = userEvent.setup();
    renderChat(<ChatbotAIWidget isOpen onClose={() => {}} />);
    await send(user, 'Hi');
    await screen.findByText('Happy to help.');

    await user.click(screen.getByRole('button', { name: 'Start a new chat' }));
    expect(screen.queryByText('Happy to help.')).not.toBeInTheDocument();
    await send(user, 'Hello again');
    const chat = calls.filter(c => c.url.endsWith('CHAT_AI'));
    expect(chat[1].body.conversationId).toBeNull();
    expect(chat[1].body.email).not.toBe(chat[0].body.email);
  });
});
