import { afterEach, describe, expect, it, vi } from "vitest";

import {
  desktopAccount,
  desktopHomePath,
  desktopLoginName,
  desktopLoginUid,
  verifyBridgeAccount,
} from "@/lib/desktop-bridge";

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
      json: async () => [{ id: "8b0f" }],
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(verifyBridgeAccount(bridge, "Bearer session-token")).resolves.toEqual({
      id: "8b0f",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://project.supabase.co/rest/v1/profiles?select=id&limit=2",
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: "Bearer session-token" }),
      }),
    );
  });

  it("names the account, so each person gets their own desktop", async () => {
    const ids = ["8b0f", "2c71"];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => [{ id: ids.shift() }] })),
    );

    await expect(verifyBridgeAccount(bridge, "Bearer one")).resolves.toEqual({ id: "8b0f" });
    await expect(verifyBridgeAccount(bridge, "Bearer two")).resolves.toEqual({ id: "2c71" });
  });

  it("refuses a token whose account has no id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => [{}] })),
    );

    await expect(verifyBridgeAccount(bridge, "Bearer session-token")).resolves.toBe("signed-out");
  });

  it("refuses a token that reads no profile, or more than its own", async () => {
    const rows = [[], [{ id: "8b0f" }, { id: "2c71" }]];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => rows.shift() })),
    );

    await expect(verifyBridgeAccount(bridge, "Bearer no-profile")).resolves.toBe("signed-out");
    await expect(verifyBridgeAccount(bridge, "Bearer two-rows")).resolves.toBe("signed-out");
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

describe("desktop home and account", () => {
  const key = "8b0f1c2d3e4f5a6b";

  it("keeps one home per account, under the durable homes root", () => {
    expect(desktopHomePath("/var/lib/selkies-preview/homes", key)).toBe(
      `/var/lib/selkies-preview/homes/${key}`,
    );
    expect(desktopHomePath("/var/lib/selkies-preview/homes", "2c71")).not.toBe(
      desktopHomePath("/var/lib/selkies-preview/homes", key),
    );
  });

  it("gives each account its own unix account and uid, the same on every restart", () => {
    expect(desktopLoginName(key)).toBe("desk-8b0f1c2d3e4f");
    expect(desktopLoginName(key)).not.toBe(desktopLoginName("2c71"));
    expect(desktopLoginUid(key)).toBe(desktopLoginUid(key));
  });

  it("keeps that uid in the range a regular account may use", () => {
    for (const id of ["8b0f1c2d3e4f5a6b", "2c71", "ffffffff", "00000000"]) {
      const uid = desktopLoginUid(id);
      expect(uid).toBeGreaterThanOrEqual(1000);
      expect(uid).toBeLessThan(65534);
    }
    expect(
      desktopAccount(
        `desk-8b0f1c2d3e4f:x:${desktopLoginUid(key)}:1000::/home/x:/bin/bash`,
        "desk-8b0f1c2d3e4f",
      ),
    ).toEqual({ name: "desk-8b0f1c2d3e4f", uid: desktopLoginUid(key), gid: 1000, home: "/home/x" });
  });
});
