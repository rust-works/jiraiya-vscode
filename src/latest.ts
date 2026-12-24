/**
 * Runs `work` one call at a time. Requests made during a pause or a run are
 * merged into one, and a run always starts after the last request.
 */
export class LatestRunner {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private again = false;
  private disposed = false;

  constructor(private readonly work: () => Promise<void>) {}

  /** Asks for a run once `delay` ms pass without another request. */
  request(delay = 0): void {
    if (this.disposed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), delay);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
  }

  private async run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = true;
    try {
      do {
        this.again = false;
        await this.work();
      } while (this.again && !this.disposed);
    } finally {
      this.running = false;
    }
  }
}
