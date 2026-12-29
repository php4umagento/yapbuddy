import { describe, expect, it } from "vitest";
import { otaPublicOrigin, signOtaDownload, verifyOtaDownload } from "./otaSign.js";

describe("otaSign", () => {
  it("round-trips a signature", () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    const sig = signOtaDownload({ secret: "s", version: "0.3.4", exp });
    expect(verifyOtaDownload({ secret: "s", version: "0.3.4", exp, sig })).toBe(true);
  });

  it("rejects expired or wrong sig", () => {
    const exp = Math.floor(Date.now() / 1000) - 10;
    const sig = signOtaDownload({ secret: "s", version: "0.3.4", exp });
    expect(verifyOtaDownload({ secret: "s", version: "0.3.4", exp, sig })).toBe(false);
    expect(
      verifyOtaDownload({
        secret: "s",
        version: "0.3.4",
        exp: Math.floor(Date.now() / 1000) + 60,
        sig: "00",
      }),
    ).toBe(false);
  });

  it("binds deviceModel into the signature", () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    const sig = signOtaDownload({ secret: "s", version: "1.0.0", exp, deviceModel: "stick-s3" });
    expect(verifyOtaDownload({ secret: "s", version: "1.0.0", exp, sig, deviceModel: "stick-s3" })).toBe(
      true,
    );
    expect(
      verifyOtaDownload({ secret: "s", version: "1.0.0", exp, sig, deviceModel: "test-board" }),
    ).toBe(false);
    // Model-bound sig is not a valid legacy (model-less) sig either.
    expect(verifyOtaDownload({ secret: "s", version: "1.0.0", exp, sig })).toBe(false);
  });

  it("legacy model-less sig never verifies as a model-bound one", () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    const legacy = signOtaDownload({ secret: "s", version: "1.0.0", exp });
    expect(
      verifyOtaDownload({ secret: "s", version: "1.0.0", exp, sig: legacy, deviceModel: "test-board" }),
    ).toBe(false);
  });

  it("strips /files for public origin", () => {
    expect(otaPublicOrigin("http://192.168.1.1:8080/files")).toBe("http://192.168.1.1:8080");
  });
});
