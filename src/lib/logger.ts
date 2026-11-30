/**
 * Centralized logging utility
 *
 * Provides consistent logging behavior across the application with:
 * - Development vs production environment handling
 * - Automatic Sentry integration
 * - Configurable log levels
 */

type LogLevel = 'info' | 'warn' | 'error';

const isDev = import.meta.env.DEV;

function formatMessage(level: LogLevel, message: string, ...args: unknown[]) {
  const timestamp = new Date().toISOString();
  const prefix = `[NERVE][${level.toUpperCase()}]`;
  const formattedArgs = args.length > 0 ? ` ${args.map(a => String(a)).join(' ')}` : '';
  return `${prefix} ${timestamp}: ${message}${formattedArgs}`;
}

export function logInfo(message: string, ...args: unknown[]) {
  if (isDev) {
    console.info(formatMessage('info', message, ...args));
  }
  // Info messages are not sent to Sentry by default
}

export function logWarn(message: string, ...args: unknown[]) {
  console.warn(formatMessage('warn', message, ...args));
  // Warning messages are not sent to Sentry by default
}

export function logError(message: string, error?: unknown, ...args: unknown[]) {
  console.error(formatMessage('error', message, error, ...args));
  // Sentry integration is handled by the existing logError in sentry.ts
}
