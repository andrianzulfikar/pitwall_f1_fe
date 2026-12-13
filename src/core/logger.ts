import { kAppEnv, kAppVersionLabel } from './config';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LogEntry {
  ts: string;
  level: LogLevel;
  version: string;
  env: string;
  requestId: string;
  message: string;
  context?: Record<string, unknown>;
}

const sessionRequestId = `fe-${Math.random().toString(36).slice(2, 10)}`;

function emit(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  if (level === 'debug' && kAppEnv === 'prod') return;

  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    version: kAppVersionLabel,
    env: kAppEnv,
    requestId: sessionRequestId,
    message,
    ...(context ? { context } : {}),
  };

  if (level === 'error') {
    console.error(JSON.stringify(entry));
  } else if (level === 'warn') {
    console.warn(JSON.stringify(entry));
  } else {
    console.info(JSON.stringify(entry));
  }
}

export const logger = {
  debug: (msg: string, ctx?: Record<string, unknown>) => emit('debug', msg, ctx),
  info: (msg: string, ctx?: Record<string, unknown>) => emit('info', msg, ctx),
  warn: (msg: string, ctx?: Record<string, unknown>) => emit('warn', msg, ctx),
  error: (msg: string, ctx?: Record<string, unknown>) => emit('error', msg, ctx),
};

/**
 * Pasang penangkap error global browser agar semua error tak tertangani
 * tercatat terstruktur tanpa PII.
 */
export function installGlobalErrorHandlers(): void {
  window.addEventListener('error', (event) => {
    logger.error('Unhandled window error', {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
    logger.error('Unhandled promise rejection', { reason });
  });
}
