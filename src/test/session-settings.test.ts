import { describe, expect, it } from "vitest";

import { normalizeSessionSettings } from "@/lib/session-settings";

describe("session settings", () => {
  it("starts at 1080p with audio on when nothing is chosen", () => {
    expect(normalizeSessionSettings(undefined)).toEqual({
      audio: true,
      width: 1920,
      height: 1080,
      transport: "websockets",
    });
  });

  it("keeps an offered resolution and the audio choice", () => {
    expect(normalizeSessionSettings({ audio: false, width: 1280, height: 720 })).toEqual({
      audio: false,
      width: 1280,
      height: 720,
      transport: "websockets",
    });
  });

  it("falls back to 1080p for a resolution that is not offered", () => {
    expect(normalizeSessionSettings({ audio: true, width: 99999, height: 1 })).toEqual({
      audio: true,
      width: 1920,
      height: 1080,
      transport: "websockets",
    });
  });

  it("keeps WebRTC when chosen and ignores any other streaming type", () => {
    expect(normalizeSessionSettings({ transport: "webrtc" }).transport).toBe("webrtc");
    expect(normalizeSessionSettings({ transport: "carrier-pigeon" }).transport).toBe("websockets");
  });
});
