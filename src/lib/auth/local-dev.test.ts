import { describe, expect, it } from "vitest";

import { localDevCredentials } from "./local-dev";

const env = {
  NODE_ENV: "development",
  STOCK_LOOPBACK_DEV: "true",
  STOCK_DEV_USERNAME: "developer",
  STOCK_DEV_PASSWORD: "example-password",
};
const local = new Headers({ host: "localhost:3000", "sec-fetch-site": "none" });

describe("local development login", () => {
  it("uses the configured account for a local development request", () => {
    expect(localDevCredentials(local, env)).toEqual({ username: "developer", password: "example-password" });
  });

  it("requires development mode, the loopback launcher and configured credentials", () => {
    expect(localDevCredentials(local, { ...env, NODE_ENV: "production" })).toBeNull();
    expect(localDevCredentials(local, { ...env, STOCK_LOOPBACK_DEV: undefined })).toBeNull();
    expect(localDevCredentials(local, { ...env, STOCK_DEV_PASSWORD: undefined })).toBeNull();
  });

  it("rejects network hostnames and cross-origin browser requests", () => {
    expect(localDevCredentials(new Headers({ host: "stock.solop.ir" }), env)).toBeNull();
    expect(localDevCredentials(new Headers({ host: "localhost:3000", "sec-fetch-site": "cross-site" }), env)).toBeNull();
    expect(localDevCredentials(new Headers({ host: "localhost:3000", "sec-fetch-site": "same-site" }), env)).toBeNull();
  });
});
