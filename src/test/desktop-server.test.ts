import { describe, expect, it } from "vitest";

import { normalizeServerAddress } from "@/lib/desktop-server";

describe("desktop server address", () => {
  it("accepts a secure address and ends it with a slash", () => {
    expect(normalizeServerAddress("https://desk.example.com")).toBe("https://desk.example.com/");
    expect(normalizeServerAddress(" https://desk.example.com/portal ")).toBe("https://desk.example.com/portal/");
  });

  it("refuses an insecure address, which browsers will not show inside the app", () => {
    expect(normalizeServerAddress("http://203.0.113.5:3000")).toBeNull();
  });

  it("allows an insecure address only on the same machine", () => {
    expect(normalizeServerAddress("http://localhost:3000")).toBe("http://localhost:3000/");
  });

  it("refuses a missing address, a non-address and one that carries a password", () => {
    expect(normalizeServerAddress(undefined)).toBeNull();
    expect(normalizeServerAddress("not an address")).toBeNull();
    expect(normalizeServerAddress("https://alice:changeme@desk.example.com")).toBeNull();
  });
});
