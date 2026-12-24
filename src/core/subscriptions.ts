import { ConfigurationError } from './errors.js';

/** Dispatches to a snapshot of the current subscriptions. */
export class Subscriptions {
  private readonly listeners = new Set<{ listener: () => void }>();

  constructor(private readonly onAsyncError?: (error: AggregateError) => void) {
    if (onAsyncError !== undefined && typeof onAsyncError !== 'function') {
      throw new ConfigurationError('onAsyncSubscriberError must be a function.');
    }
  }

  subscribe(listener: () => void): () => void {
    const subscription = { listener };
    this.listeners.add(subscription);
    return () => { this.listeners.delete(subscription); };
  }

  notify(): unknown[] {
    const errors: unknown[] = [];
    for (const { listener } of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }

  /** Reports subscriber failures without changing the asynchronous operation's result. */
  notifyAsync(): void {
    const errors = this.notify();
    if (errors.length === 0) return;
    const failure = new AggregateError(errors, 'Asynchronous subscriber notification failed.');
    try {
      const result: unknown = this.onAsyncError
        ? this.onAsyncError(failure)
        : console.error(failure);
      // A function typed as returning void can still return a rejected Promise.
      if (result !== undefined) void Promise.resolve(result).catch(() => {});
    } catch {
      // Reporting must not affect the committed operation.
    }
  }
}
