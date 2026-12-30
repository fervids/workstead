// The office's short memory: what happened, to whom and when. It never holds message text or commands.

const FEED_CAP = 100;

export type FeedKind = "run" | "approval" | "question" | "handoff";
export type FeedStatus =
  | "working" | "done" | "failed" | "stopped" // runs
  | "waiting" | "approved" | "auto" | "rejected" | "answered" | "skipped" | "dropped" // asks
  | "sent"; // handoffs

export interface FeedEntry {
  id: number;
  kind: FeedKind;
  status: FeedStatus;
  /** when the row last became news: a run moves to its end time, an ask stays at the time it was asked */
  at: number;
  startedAt?: number;
  sessionID: string;
  /** permission or form id */
  ref?: string;
  action?: string;
  toSeat?: string;
}

export class Feed {
  /** Bumped on every change, so a page knows when to fetch the list again. */
  rev = 0;
  private seq = 0;
  private entries: FeedEntry[] = [];

  /** Newest first. */
  list(): FeedEntry[] {
    return [...this.entries].sort((a, b) => b.at - a.at);
  }

  private add(entry: Omit<FeedEntry, "id">): void {
    this.entries.push({ ...entry, id: ++this.seq });
    if (this.entries.length > FEED_CAP) this.entries.shift();
    this.rev++;
  }

  private openRun(sessionID: string): FeedEntry | undefined {
    return this.entries.find((e) => e.kind === "run" && e.status === "working" && e.sessionID === sessionID);
  }

  runStarted(sessionID: string, at: number): void {
    if (!this.openRun(sessionID)) this.add({ kind: "run", status: "working", at, startedAt: at, sessionID });
  }

  /** One row per run: the "working" row becomes the result and moves to the time it ended. */
  runEnded(sessionID: string, status: "done" | "failed" | "stopped", at: number): void {
    const open = this.openRun(sessionID);
    if (!open) {
      this.add({ kind: "run", status, at, sessionID });
      return;
    }
    this.entries = this.entries.filter((e) => e !== open);
    this.entries.push({ ...open, status, at });
    this.rev++;
  }

  asked(kind: "approval" | "question", sessionID: string, ref: string, at: number, action?: string): void {
    this.add({ kind, status: "waiting", at, sessionID, ref, action });
  }

  /** Settle one ask, or every open approval of a session when no ref is given. */
  settled(kind: "approval" | "question", sessionID: string, status: FeedStatus, ref?: string): void {
    for (const e of this.entries) {
      if (e.kind !== kind || e.sessionID !== sessionID || e.status !== "waiting" || (ref !== undefined && e.ref !== ref)) continue;
      e.status = status;
      this.rev++;
    }
  }

  handedOff(sessionID: string, toSeat: string, at: number): void {
    this.add({ kind: "handoff", status: "sent", at, sessionID, toSeat });
  }

  /** A deleted session leaves nothing behind to open. */
  forget(sessionID: string): void {
    const kept = this.entries.filter((e) => e.sessionID !== sessionID);
    if (kept.length === this.entries.length) return;
    this.entries = kept;
    this.rev++;
  }
}
