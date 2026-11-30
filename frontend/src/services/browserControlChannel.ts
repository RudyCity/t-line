/**
 * Typed local channel for assistant-panel control of an embedded browser tab.
 *
 * The card never talks to the Core itself: it asks the owning browser runtime to
 * perform the already verified register + managed-control flow, so runtime state
 * and the presence mirror can never disagree.
 */

export type BrowserControlMode = 'human' | 'agent';

export type BrowserControlAction = {
  type: 'set_control_mode';
  profileId: string;
  mode: BrowserControlMode;
};

type ActionHandler = (action: BrowserControlAction) => void;

const PROFILE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

class BrowserControlChannel {
  private handlers = new Set<ActionHandler>();

  public onAction(handler: ActionHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  public emitAction(action: BrowserControlAction): void {
    if (!action || action.type !== 'set_control_mode') return;
    if (!PROFILE.test(action.profileId || '')) return;
    if (action.mode !== 'human' && action.mode !== 'agent') return;
    for (const handler of this.handlers) {
      try {
        handler(action);
      } catch (error) {
        console.error('[BrowserControlChannel] action handler failed', error);
      }
    }
  }

  /** Test isolation only. */
  public reset(): void {
    this.handlers.clear();
  }
}

export const browserControlChannel = new BrowserControlChannel();
