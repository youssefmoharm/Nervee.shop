import { useState, useEffect, useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, X, Send, User, Bot, AlertCircle, RotateCcw } from 'lucide-react';
import FocusTrap from 'focus-trap-react';
import { useAuth } from '../../context/AuthContext';
import { logError } from '../../lib/sentry';
import { useToast } from '../../context/ToastContext';
import { SUPABASE_ANON_KEY } from '../../lib/supabase';
import { getEndpoint } from '../../lib/apiEndpoints';
import { useI18n } from '../../lib/i18n';
import { useEscapeKey } from '../../hooks/useEscapeKey';

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL || 'nerveey.shop58@gmail.com';

interface Message {
  id: string;
  text: string;
  sender: 'user' | 'bot';
  timestamp: Date;
  typing?: boolean;
}

interface ChatbotProps {
  isOpen: boolean;
  onClose: () => void;
}

/** create-support-ticket accepts up to 5000 characters of chat. */
const MAX_TICKET_DESCRIPTION = 5000;
const MIN_TICKET_SUBJECT = 5;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** The latest part of the chat, as the ticket's description. */
function chatTranscript(messages: Message[]): string {
  const text = messages.map(m => `${m.sender}: ${m.text}`).join('\n');
  return text.length <= MAX_TICKET_DESCRIPTION
    ? text
    : `…${text.slice(-(MAX_TICKET_DESCRIPTION - 1))}`;
}

/** chat-ai refuses longer messages. */
const MAX_MESSAGE_LENGTH = 2000;
/** The conversation survives a page reload for the rest of the browser session. */
const STORAGE_KEY = 'nerve-support-chat-v1';
const STORED_MESSAGES = 60;

const GREETING =
  "Hi! I'm NERVE's assistant. Ask me about orders, shipping, returns, sizing or our pieces. أهلاً! تقدر تكلمني بالعربي كمان.";

const QUICK_REPLIES = [
  'Where is my order?',
  'How much is shipping?',
  'How do returns work?',
  'Help me find my size',
];

interface StoredChat {
  owner: string | null;
  conversationId: string | null;
  guestEmail: string | null;
  messages: Array<Omit<Message, 'timestamp'> & { timestamp: string }>;
}

function readStoredChat(): StoredChat | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredChat;
    return Array.isArray(parsed.messages) ? parsed : null;
  } catch {
    return null;
  }
}

function writeStoredChat(chat: StoredChat | null) {
  try {
    if (chat) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(chat));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage full or blocked (private mode): the chat still works, unsaved.
  }
}

/** A reply the shopper can act on, for each way the chat can fail. */
function chatErrorText(status: number | null): string {
  if (status === 429) {
    return "You're sending messages quickly. Please wait a minute, then try again.";
  }
  if (status === 503) {
    return `Our assistant is busy right now. Please try again in a moment, or email us at ${SUPPORT_EMAIL}.`;
  }
  return `I couldn't answer just now. Please try again, or email us at ${SUPPORT_EMAIL}.`;
}

const SITE_PATHS =
  'shop|product\\/[a-z0-9-]+|collections(?:\\/[a-z0-9-]+)?|size-guide|shipping|returns|faq|track-order|contact|account\\/orders|account|cart';
const LINK_PATTERN = new RegExp(
  `(https?:\\/\\/[^\\s<>()]+|(?<![\\w/])\\/(?:${SITE_PATHS})(?![\\w-])|[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+)`,
  'gi',
);
const SITE_ORIGIN = /^https?:\/\/(www\.)?nerveey\.shop(?=\/|$)/i;

/** Store pages, web links and email addresses in a reply, as links. */
function linkify(text: string, onInternalLink: () => void): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK_PATTERN)) {
    let token = match[0];
    const trailing = /[.,!?:;]+$/.exec(token)?.[0] ?? '';
    token = token.slice(0, token.length - trailing.length);
    const start = match.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const key = `${start}-${token}`;
    const internal = token.startsWith('/')
      ? token
      : SITE_ORIGIN.test(token)
      ? token.replace(SITE_ORIGIN, '') || '/'
      : null;
    const className = 'underline underline-offset-2 break-all';
    if (internal) {
      nodes.push(
        <Link key={key} to={internal} onClick={onInternalLink} className={className}>
          {token}
        </Link>,
      );
    } else if (token.includes('@') && !token.startsWith('http')) {
      nodes.push(
        <a key={key} href={`mailto:${token}`} className={className}>
          {token}
        </a>,
      );
    } else {
      nodes.push(
        <a key={key} href={token} target="_blank" rel="noopener noreferrer" className={className}>
          {token}
        </a>,
      );
    }
    if (trailing) nodes.push(trailing);
    last = start + match[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function randomId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function ChatbotAI({ isOpen, onClose }: ChatbotProps) {
  const { user, session, loading: authLoading } = useAuth();
  const { showToast } = useToast();
  const { t } = useI18n();
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [showEscalation, setShowEscalation] = useState(false);
  const [ticketSubject, setTicketSubject] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  // chat-ai ties a guest's conversation to the address its first message
  // sent and refuses follow-ups with another one, so a guest keeps one
  // placeholder address for the whole conversation.
  const guestEmailRef = useRef<string | null>(null);

  const chatEmail = () => {
    if (user?.email) return user.email;
    if (!guestEmailRef.current) guestEmailRef.current = `guest-${randomId()}@nerveey.shop`;
    return guestEmailRef.current;
  };

  // A signed-in shopper's token lets the chat answer about their own orders
  // and keeps the conversation theirs; guests send the public key.
  const requestHeaders = () => ({
    'Content-Type': 'application/json',
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${session?.access_token ?? SUPABASE_ANON_KEY}`,
  });

  // Signing in or out changes who the conversation belongs to, so the next
  // message starts a new one instead of being refused. Once the session is
  // known, the conversation saved for the same shopper is brought back.
  const identity = user?.id ?? null;
  const restoredRef = useRef(false);
  const ownerRef = useRef<string | null>(null);
  useEffect(() => {
    if (authLoading) return;
    if (!restoredRef.current) {
      restoredRef.current = true;
      ownerRef.current = identity;
      const stored = readStoredChat();
      if (stored && stored.owner === identity && stored.messages.length > 0) {
        setMessages(stored.messages.map(m => ({ ...m, timestamp: new Date(m.timestamp) })));
        setConversationId(stored.conversationId);
        guestEmailRef.current = stored.guestEmail;
      }
      return;
    }
    if (ownerRef.current !== identity) {
      ownerRef.current = identity;
      setConversationId(null);
      setShowEscalation(false);
    }
  }, [authLoading, identity]);

  useEffect(() => {
    if (!restoredRef.current || messages.length === 0) return;
    writeStoredChat({
      owner: ownerRef.current,
      conversationId,
      guestEmail: guestEmailRef.current,
      messages: messages
        .slice(-STORED_MESSAGES)
        .map(m => ({ ...m, timestamp: m.timestamp.toISOString() })),
    });
  }, [messages, conversationId]);

  // Initialize chat with greeting
  useEffect(() => {
    if (isOpen && messages.length === 0) {
      // A conversation restored in the same render wins over the greeting.
      setMessages(prev =>
        prev.length > 0
          ? prev
          : [{ id: '1', text: GREETING, sender: 'bot', timestamp: new Date() }],
      );
    }
  }, [isOpen, messages.length]);

  const startNewChat = () => {
    if (isLoading) return;
    writeStoredChat(null);
    guestEmailRef.current = null;
    setConversationId(null);
    setShowEscalation(false);
    setTicketSubject('');
    setInputText('');
    setMessages([{ id: randomId(), text: GREETING, sender: 'bot', timestamp: new Date() }]);
  };

  // On a phone the panel covers the page, so following a store link closes it.
  const handleInternalLink = () => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 640px)').matches) {
      onClose();
    }
  };

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = async (messageText?: string) => {
    const text = (messageText || inputText).trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!text || isLoading) return;

    const userEmail = chatEmail();
    const customerName = user?.user_metadata?.first_name || 'Customer';

    const userMessage: Message = {
      id: randomId(),
      text,
      sender: 'user',
      timestamp: new Date(),
    };

    setMessages(prev => [...prev, userMessage]);
    setInputText('');
    setIsLoading(true);
    let status: number | null = null;

    try {
      const endpoint = getEndpoint('CHAT_AI');

      // Call AI chat function
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: requestHeaders(),
        body: JSON.stringify({
          conversationId,
          email: userEmail,
          customerName,
          message: text,
        }),
      });

      status = response.status;
      const data = await response.json().catch(() => ({}));

      if (!response.ok || typeof data.response !== 'string') {
        throw new Error(data.error || `HTTP ${response.status}: Failed to get response`);
      }

      // Set conversation ID from first response
      if (!conversationId && data.conversationId) {
        setConversationId(data.conversationId);
      }

      // Check if escalation is needed
      if (data.requiresEscalation) {
        setShowEscalation(true);
      }

      const botMessage: Message = {
        id: randomId(),
        text: data.response,
        sender: 'bot',
        timestamp: new Date(),
      };

      setMessages(prev => [...prev, botMessage]);

      // If escalation needed, show suggestion
      if (data.requiresEscalation) {
        const escalationMsg: Message = {
          id: randomId(),
          text: 'It looks like this issue might benefit from personalized support. Would you like me to create a support ticket?',
          sender: 'bot',
          timestamp: new Date(),
        };
        setMessages(prev => [...prev, escalationMsg]);
      }
    } catch (error) {
      logError('Chat error:', error);
      // A conversation the server no longer accepts starts over on the next try.
      if (status === 403 || status === 404) setConversationId(null);
      // Give the message back so the shopper can send it again in one tap.
      setInputText(current => current || text);

      const errorMsg: Message = {
        id: randomId(),
        text: chatErrorText(status),
        sender: 'bot',
        timestamp: new Date(),
      };
      setMessages(prev => [...prev, errorMsg]);
    } finally {
      setIsLoading(false);
    }
  };

  const guestContact = contactEmail.trim();
  const canCreateTicket =
    ticketSubject.trim().length >= MIN_TICKET_SUBJECT &&
    (Boolean(user) || EMAIL_PATTERN.test(guestContact));

  const handleCreateTicket = async () => {
    if (!conversationId || !canCreateTicket) {
      showToast(t('Please enter a subject for your support ticket'), 'error');
      return;
    }

    try {
      setIsLoading(true);

      const response = await fetch(getEndpoint('CREATE_SUPPORT_TICKET'), {
        method: 'POST',
        headers: requestHeaders(),
        body: JSON.stringify({
          conversationId,
          email: chatEmail(),
          // A guest's conversation only has a placeholder address.
          ...(user ? {} : { contactEmail: guestContact }),
          customerName: user?.user_metadata?.first_name || 'Customer',
          subject: ticketSubject.trim(),
          description: chatTranscript(messages),
          priority: 'normal',
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to create ticket');
      }

      showToast(
        `${t('Support ticket')} ${data.ticketNumber} ${t("created! We'll be in touch soon.")}`,
        'success',
      );
      setShowEscalation(false);
      setTicketSubject('');

      const ticketMsg: Message = {
        id: randomId(),
        text: `Thank you! Support ticket #${data.ticketNumber} has been created. Our team will review your issue and reply by email.`,
        sender: 'bot',
        timestamp: new Date(),
      };
      setMessages(prev => [...prev, ticketMsg]);
    } catch (error) {
      logError('Ticket creation error:', error);
      showToast(t('Failed to create support ticket. Please try again.'), 'error');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage();
  };

  useEscapeKey(isOpen, onClose);

  if (!isOpen) return null;

  return (
    <FocusTrap
      active={isOpen}
      focusTrapOptions={{
        escapeDeactivates: true,
        clickOutsideDeactivates: false,
        returnFocusOnDeactivate: true,
      }}
    >
      <div
        className="nv-chat-panel fixed z-[90] bg-white border border-navy/10 rounded-lg shadow-2xl flex flex-col overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label={t('NERVE AI Support')}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-navy/10 bg-navy text-white rounded-t-lg">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-white/20 rounded-full flex items-center justify-center">
              <Bot size={16} />
            </div>
            <div>
              <h3 className="font-medium text-sm">NERVE AI Support</h3>
              <p className="text-xs text-white/80">{t('Replies in English or Arabic')}</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={startNewChat}
              disabled={isLoading || messages.length <= 1}
              aria-label={t('Start a new chat')}
              title={t('Start a new chat')}
              className="p-1 hover:bg-white/20 rounded transition-colors disabled:opacity-40"
            >
              <RotateCcw size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('Close chat')}
              className="p-1 hover:bg-white/20 rounded transition-colors"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4" aria-live="polite">
          {messages.map(message => (
            <div
              key={message.id}
              className={`flex gap-2 ${
                message.sender === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              {message.sender === 'bot' && (
                <div className="w-6 h-6 bg-navy rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                  <Bot size={12} className="text-white" />
                </div>
              )}
              <div
                className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${
                  message.sender === 'user' ? 'bg-navy text-white' : 'bg-gray-100 text-black'
                }`}
              >
                <p dir="auto" className="whitespace-pre-wrap break-words">
                  {message.sender === 'bot'
                    ? linkify(message.text, handleInternalLink)
                    : message.text}
                </p>
                <p className="text-xs mt-1 opacity-60">
                  {message.timestamp.toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>
              {message.sender === 'user' && (
                <div className="w-6 h-6 bg-gray-300 rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                  <User size={12} className="text-gray-600" />
                </div>
              )}
            </div>
          ))}

          {/* Typing indicator */}
          {isLoading && (
            <div className="flex gap-2">
              <div className="w-6 h-6 bg-navy rounded-full flex items-center justify-center flex-shrink-0 mt-1">
                <Bot size={12} className="text-white" />
              </div>
              <div className="bg-gray-100 rounded-lg px-3 py-2">
                <div className="flex gap-1">
                  <div
                    className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                    style={{ animationDelay: '0ms' }}
                  />
                  <div
                    className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                    style={{ animationDelay: '150ms' }}
                  />
                  <div
                    className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                    style={{ animationDelay: '300ms' }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Suggested first questions */}
          {!isLoading && messages.length === 1 && messages[0].sender === 'bot' && (
            <div className="flex flex-wrap gap-2 ps-8">
              {QUICK_REPLIES.map(reply => (
                <button
                  key={reply}
                  type="button"
                  onClick={() => sendMessage(t(reply))}
                  className="text-xs border border-navy/20 text-navy rounded-full px-3 py-1.5 hover:bg-navy hover:text-white transition-colors"
                >
                  {t(reply)}
                </button>
              ))}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Escalation Form */}
        {showEscalation && (
          <div className="px-4 py-3 border-t border-gray-200 bg-yellow-50">
            <div className="flex gap-2 mb-3">
              <AlertCircle size={16} className="text-yellow-600 flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-medium text-yellow-800">Need personalized help?</p>
                <p className="text-xs text-yellow-700 mt-1">
                  Create a support ticket and our team will assist you directly.
                </p>
              </div>
            </div>
            <input
              type="text"
              value={ticketSubject}
              onChange={e => setTicketSubject(e.target.value)}
              placeholder="What's your issue about?"
              aria-label={t('Ticket subject')}
              maxLength={200}
              className="w-full text-xs border border-yellow-200 rounded px-2 py-1.5 mb-2 focus:outline-none focus:border-yellow-400"
              disabled={isLoading}
            />
            {!user && (
              <input
                type="email"
                value={contactEmail}
                onChange={e => setContactEmail(e.target.value)}
                placeholder="Your email, so we can reply"
                aria-label={t('Your email address')}
                autoComplete="email"
                maxLength={254}
                className="w-full text-xs border border-yellow-200 rounded px-2 py-1.5 mb-2 focus:outline-none focus:border-yellow-400"
                disabled={isLoading}
              />
            )}
            <button
              onClick={handleCreateTicket}
              disabled={!canCreateTicket || isLoading}
              className="w-full bg-yellow-600 text-white text-xs py-1.5 rounded hover:bg-yellow-700 transition-colors disabled:opacity-50"
            >
              Create Support Ticket
            </button>
          </div>
        )}

        {/* Input */}
        <form onSubmit={handleSubmit} className="p-4 border-t border-navy/10">
          <div className="flex gap-2">
            <input
              type="text"
              value={inputText}
              onChange={e => setInputText(e.target.value)}
              placeholder={t('Ask about orders, sizes, shipping…')}
              aria-label={t('Chat message')}
              maxLength={MAX_MESSAGE_LENGTH}
              dir="auto"
              className="flex-1 border border-navy/20 rounded-lg px-3 py-2 text-sm text-black focus:outline-none focus:border-navy"
              disabled={isLoading}
            />
            <button
              type="submit"
              disabled={!inputText.trim() || isLoading}
              aria-label={t('Send message')}
              className="bg-navy text-white p-2 rounded-lg hover:bg-navy-2 transition-colors disabled:opacity-50"
            >
              <Send size={14} />
            </button>
          </div>
        </form>
      </div>
    </FocusTrap>
  );
}

// Chatbot trigger — positioning owned by FloatingDock (parent).
interface ChatbotTriggerProps {
  onClick: () => void;
}

export function ChatbotAITrigger({ onClick }: ChatbotTriggerProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-14 h-14 bg-navy text-white rounded-full shadow-lg hover:bg-navy-2 transition-all hover:scale-105 flex items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
      aria-label="Open AI chat support"
    >
      <MessageCircle size={20} aria-hidden="true" />
    </button>
  );
}
