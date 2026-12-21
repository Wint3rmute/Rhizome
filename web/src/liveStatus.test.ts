import { describe, expect, it } from "vitest";
import { LiveStatusTracker, liveLabel, relativeTime } from "./liveStatus";

describe("LiveStatusTracker", () => {
  it("follows the socket from connecting to open", () => {
    let clock = 1_000;
    const tracker = new LiveStatusTracker(() => clock);
    expect(tracker.snapshot()).toMatchObject({ state: "off", since: null });
    tracker.connecting(0);
    expect(tracker.snapshot()).toMatchObject({
      state: "connecting",
      since: 1_000,
    });
    clock = 1_200;
    tracker.opened();
    tracker.following(["local/drone"]);
    expect(tracker.snapshot()).toEqual({
      state: "open",
      since: 1_200,
      projects: ["local/drone"],
      lastNoticeAt: null,
      attempt: 0,
      nextRetryAt: null,
    });
    clock = 5_000;
    tracker.noticed();
    expect(tracker.snapshot().lastNoticeAt).toBe(5_000);
  });

  it("keeps the time it went down across retries", () => {
    let clock = 10_000;
    const tracker = new LiveStatusTracker(() => clock);
    tracker.opened();
    clock = 20_000;
    tracker.retrying(1, 1_000);
    expect(tracker.snapshot()).toMatchObject({
      state: "reconnecting",
      since: 20_000,
      attempt: 1,
      nextRetryAt: 21_000,
    });
    clock = 21_000;
    tracker.connecting(1);
    clock = 21_100;
    tracker.retrying(2, 2_000);
    expect(tracker.snapshot()).toMatchObject({
      state: "reconnecting",
      since: 20_000,
      attempt: 2,
      nextRetryAt: 23_100,
    });
    tracker.stopped();
    expect(tracker.snapshot()).toMatchObject({
      state: "off",
      attempt: 0,
      projects: [],
      nextRetryAt: null,
    });
  });

  it("tells its listeners about every change", () => {
    const tracker = new LiveStatusTracker(() => 0);
    let calls = 0;
    const unsubscribe = tracker.subscribe(() => (calls += 1));
    tracker.connecting(0);
    tracker.opened();
    tracker.noticed();
    unsubscribe();
    tracker.stopped();
    expect(calls).toBe(3);
  });
});

describe("live status words", () => {
  it("labels each state", () => {
    const tracker = new LiveStatusTracker(() => 0);
    expect(liveLabel(tracker.snapshot())).toBe("Disconnected");
    tracker.connecting(0);
    expect(liveLabel(tracker.snapshot())).toBe("Connecting…");
    tracker.retrying(1, 1_000);
    expect(liveLabel(tracker.snapshot())).toBe("Reconnecting…");
    tracker.opened();
    expect(liveLabel(tracker.snapshot())).toBe("Live");
  });

  it("says times relative to now", () => {
    expect(relativeTime(10_000, 10_200)).toBe("just now");
    expect(relativeTime(0, 12_000)).toBe("12 s ago");
    expect(relativeTime(14_000, 10_000)).toBe("in 4 s");
    expect(relativeTime(0, 180_000)).toBe("3 min ago");
    expect(relativeTime(0, 7_200_000)).toBe("2 h ago");
  });
});
