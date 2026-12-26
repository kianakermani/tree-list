import { ConfigurationError } from './errors.js';

type NotificationScope = { readonly observed: WeakSet<object>; readonly reported: Set<unknown> };

function newScope(): NotificationScope {
  return { observed: new WeakSet(), reported: new Set() };
}

/** Dispatches to a snapshot of the current subscriptions. */
export class Subscriptions {
  private readonly listeners = new Set<{ listener: () => void }>();
  private scope: NotificationScope | undefined;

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

  /** Nested operations get their own scope; pending rejections retain only their scope. */
  withScope<T>(action: () => T): T {
    const previous = this.scope;
    this.scope = newScope();
    try { return action(); }
    finally { this.scope = previous; }
  }

  private currentScope(): NotificationScope { return this.scope ?? newScope(); }

  private reportOnce(scope: NotificationScope, error: unknown): void {
    if (scope.reported.has(error)) return;
    scope.reported.add(error);
    this.reportAsync([error]);
  }

  /** Observe a returned thenable without delaying the synchronous operation. */
  observeResult(result: unknown, scope = this.currentScope()): void {
    if ((typeof result !== 'object' || result === null) && typeof result !== 'function') return;
    if (scope.observed.has(result)) return;
    scope.observed.add(result);
    void Promise.resolve(result).catch((error: unknown) => this.reportOnce(scope, error));
  }

  notify(): unknown[] {
    const scope = this.currentScope();
    const errors: unknown[] = [];
    for (const { listener } of [...this.listeners]) {
      try { this.observeResult(listener(), scope); }
      catch (error) {
        scope.reported.add(error);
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
    const scope = this.currentScope();
    try { this.observeResult(callback(), scope); }
    catch (error) { this.reportOnce(scope, error); }
  }

  /** Observe returned thenables without waiting for subscribers to finish. */
  notifyAsync(): void {
    const scope = this.currentScope();
    const errors: unknown[] = [];
    for (const { listener } of [...this.listeners]) {
      try { this.observeResult(listener(), scope); }
      catch (error) {
        if (!scope.reported.has(error)) {
          scope.reported.add(error);
          errors.push(error);
        }
      }
    }
    this.reportAsync(errors);
  }
}
