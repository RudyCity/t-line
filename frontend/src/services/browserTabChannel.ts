/**
 * Typed local channel for assistant-driven desktop tab navigation.
 *
 * A live-browser card in the assistant panel may only ask T-Line to focus one
 * of its own browser tabs. The payload carries a tab identifier and nothing
 * else: no DOM access, no shell, and no CDP capability.
 */

export type BrowserTabAction = { type: 'focus_tab'; tabId: string };

type ActionHandler = (action: BrowserTabAction) => void;
type Receipt = { action: BrowserTabAction; deliveredAt: number; handlerCount: number };

const TAB_ID = /^[A-Za-z0-9_-]{1,128}$/;

class BrowserTabChannel {
  private handlers = new Set<ActionHandler>();
  private receipts: Receipt[] = [];

  /** Returns an unsubscribe function. */
  public onAction(handler: ActionHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  public emitAction(action: BrowserTabAction): void {
    if (!action || action.type !== 'focus_tab' || !TAB_ID.test(action.tabId || '')) return;
    let deliveredCount = 0;
    for (const handler of this.handlers) {
      try {
        handler(action);
        deliveredCount++;
      } catch (error) {
        console.error('[BrowserTabChannel] action handler failed', error);
      }
    }
    this.receipts.push({ action, deliveredAt: Date.now(), handlerCount: deliveredCount });
    if (this.receipts.length > 50) this.receipts.shift();
  }

  public getRecentReceipts(): ReadonlyArray<Receipt> {
    return this.receipts;
  }

  /** Test isolation only. */
  public reset(): void {
    this.handlers.clear();
    this.receipts = [];
  }
}

export const browserTabChannel = new BrowserTabChannel();
