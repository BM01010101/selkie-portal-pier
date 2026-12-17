import { afterEach, describe, expect, it, vi } from "vitest";

import { desktopAccount, verifyBridgeAccount } from "@/lib/desktop-bridge";

const bridge = { supabaseUrl: "https://project.supabase.co", supabaseKey: "publishable-key" };

const passwd = [
  "root:x:0:0:root:/root:/bin/bash",
  "daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin",
  "node:x:1000:1000::/home/node:/bin/bash",
  "desk:x:1001:1001::/home/desk:/bin/bash",
  "nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin",
].join("\n");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("desktop bridge access", () => {
  it("lets a signed-in account without an admin role in", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        id: "8b0f",
        email: "sam@example.com",
        app_metadata: { app_role: "user" },
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifyBridgeAccount(bridge, "Bearer session-token")).resolves.toEqual({
      id: "8b0f",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://project.supabase.co/auth/v1/user",
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: "Bearer session-token" }),
      }),
    );
  });

  it("names the account, so each person gets their own desktop", async () => {
    const ids = ["8b0f", "2c71"];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ id: ids.shift() }) })),
    );

    await expect(verifyBridgeAccount(bridge, "Bearer one")).resolves.toEqual({ id: "8b0f" });
    await expect(verifyBridgeAccount(bridge, "Bearer two")).resolves.toEqual({ id: "2c71" });
  });

  it("refuses a token whose account has no id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({}) })),
    );

    await expect(verifyBridgeAccount(bridge, "Bearer session-token")).resolves.toBe("signed-out");
  });

  it("refuses a request that carries no bearer token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifyBridgeAccount(bridge, undefined)).resolves.toBe("signed-out");
    await expect(verifyBridgeAccount(bridge, "Basic abc")).resolves.toBe("signed-out");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a token the auth server does not accept", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false })),
    );

    await expect(verifyBridgeAccount(bridge, "Bearer expired")).resolves.toBe("signed-out");
  });

  it("refuses everything when no Supabase project is configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      verifyBridgeAccount({ ...bridge, supabaseUrl: "" }, "Bearer session-token"),
    ).resolves.toBe("signed-out");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses when the auth server cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      }),
    );

    await expect(verifyBridgeAccount(bridge, "Bearer session-token")).resolves.toBe("signed-out");
  });
});

describe("desktop account", () => {
  it("picks the image's regular account, never root", () => {
    expect(desktopAccount(passwd)).toEqual({
      name: "node",
      uid: 1000,
      gid: 1000,
      home: "/home/node",
    });
    expect(desktopAccount(passwd, "root")).toBeNull();
    expect(desktopAccount(passwd, "daemon")).toBeNull();
    expect(desktopAccount(passwd, "nobody")).toBeNull();
  });

  it("honours a requested regular account", () => {
    expect(desktopAccount(passwd, "desk")).toEqual({
      name: "desk",
      uid: 1001,
      gid: 1001,
      home: "/home/desk",
    });
  });

  it("returns nothing when only root exists", () => {
    expect(desktopAccount("root:x:0:0:root:/root:/bin/bash")).toBeNull();
  });
});
