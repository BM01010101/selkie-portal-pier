import { describe, expect, it } from "vitest";

import { normalizeSessionSettings } from "@/lib/session-settings";

describe("session settings", () => {
  it("starts at 1080p with audio on and Tiny 11 when nothing is chosen", () => {
    expect(normalizeSessionSettings(undefined)).toEqual({
      audio: true,
      width: 1920,
      height: 1080,
      transport: "websockets",
      desktop: "tiny11",
    });
  });

  it("keeps an offered resolution and the audio choice", () => {
    expect(normalizeSessionSettings({ audio: false, width: 1280, height: 720 })).toEqual({
      audio: false,
      width: 1280,
      height: 720,
      transport: "websockets",
      desktop: "tiny11",
    });
  });

  it("falls back to 1080p for a resolution that is not offered", () => {
    expect(normalizeSessionSettings({ audio: true, width: 99999, height: 1 })).toEqual({
      audio: true,
      width: 1920,
      height: 1080,
      transport: "websockets",
      desktop: "tiny11",
    });
  });

  it("keeps WebRTC when chosen and ignores any other streaming type", () => {
    expect(normalizeSessionSettings({ transport: "webrtc" }).transport).toBe("webrtc");
    expect(normalizeSessionSettings({ transport: "carrier-pigeon" }).transport).toBe("websockets");
  });

  it("keeps Linux Mint when chosen and falls back to Tiny 11 for any other desktop", () => {
    expect(normalizeSessionSettings({ desktop: "mint" }).desktop).toBe("mint");
    expect(normalizeSessionSettings({ desktop: "windows" }).desktop).toBe("tiny11");
  });
});
