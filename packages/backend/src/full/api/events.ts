// Typed event subscriptions shared by the gameplay modules (PRD-082).

export class Emitter<Events extends object> {
  private readonly listeners = new Map<keyof Events, Set<(detail: unknown) => void>>();

  /** Subscribes to one event; the returned function unsubscribes. */
  on<E extends keyof Events>(event: E, listener: (detail: Events[E]) => void): () => void {
    const listeners = this.listeners.get(event) ?? new Set<(detail: unknown) => void>();
    listeners.add(listener as (detail: unknown) => void);
    this.listeners.set(event, listeners);
    return () => {
      listeners.delete(listener as (detail: unknown) => void);
    };
  }

  protected emit<E extends keyof Events>(event: E, detail: Events[E]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(detail);
  }
}
