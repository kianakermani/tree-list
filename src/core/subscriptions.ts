/** Dispatches to a snapshot of the current subscriptions. */
export class Subscriptions {
  private readonly listeners = new Set<{ listener: () => void }>();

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
}
