import { describe, expect, it } from "vitest";
import { wrapUserSpeech } from "../safety.js";
import { unwrapMockUserText } from "./mock.js";

describe("unwrapMockUserText", () => {
  it("pulls the spoken line out of the safety wrap", () => {
    expect(unwrapMockUserText(wrapUserSpeech("Who are you?"))).toBe("Who are you?");
    expect(unwrapMockUserText(wrapUserSpeech("Kim jesteś?", "pl"))).toBe("Kim jesteś?");
  });

  it("leaves plain text unchanged", () => {
    expect(unwrapMockUserText("Hello buddy")).toBe("Hello buddy");
  });
});
