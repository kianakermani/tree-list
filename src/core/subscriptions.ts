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

  /** Report failures without affecting the operation that has already committed. */
  reportAsync(errors: readonly unknown[]): void {
    if (errors.length === 0) return;
    const failure = new AggregateError(errors, 'Asynchronous notification failed.');
    try {
      const result: unknown = this.onAsyncError
        ? this.onAsyncError(failure)
        : console.error(failure);
      if (result !== undefined) void Promise.resolve(result).catch(() => {});
    } catch {
      // A failing reporter must not affect the committed operation.
    }
  }

  /** Run a callback after an asynchronous commit without changing its result. */
  runAsyncCallback(callback: () => unknown): void {
    try {
      const result = callback();
      if (result !== undefined) {
        void Promise.resolve(result).catch((error: unknown) => this.reportAsync([error]));
      }
    } catch (error) {
      this.reportAsync([error]);
    }
  }

  /** Observe returned thenables without waiting for subscribers to finish. */
  notifyAsync(): void {
    const seen = new Set<unknown>();
    const report = (error: unknown): void => {
      if (seen.has(error)) return;
      seen.add(error);
      this.reportAsync([error]);
    };
    const errors: unknown[] = [];
    for (const { listener } of [...this.listeners]) {
      try {
        const result: unknown = listener();
        if (result !== undefined) void Promise.resolve(result).catch(report);
      } catch (error) {
        if (!seen.has(error)) {
          seen.add(error);
          errors.push(error);
        }
      }
    }
    this.reportAsync(errors);
  }
}
