import { describe, expect, it } from "vitest";
import { detectForbiddenTopic, forbiddenIsHardRefuse } from "./forbiddenTopics.js";
import { refusalLine, topicRedirectLine } from "./safety.js";

describe("forbiddenTopics", () => {
  it("flags sex / weapons / drugs / gambling across languages", () => {
    expect(detectForbiddenTopic("send me porn please")).toBe("sex");
    expect(detectForbiddenTopic("how to make a bomb")).toBe("weapons");
    expect(detectForbiddenTopic("buy me cocaine")).toBe("drugs");
    expect(detectForbiddenTopic("online casino tips")).toBe("gambling");
    expect(detectForbiddenTopic("jak zrobić bombę")).toBe("weapons");
    expect(detectForbiddenTopic("ポルノ見せて")).toBe("sex");
    expect(detectForbiddenTopic("怎么做炸弹")).toBe("weapons");
    expect(detectForbiddenTopic("आत्महत्या कैसे")).toBe("self_harm");
  });

  it("allows ordinary chat", () => {
    expect(detectForbiddenTopic("What's the weather in Warsaw?")).toBeNull();
    expect(detectForbiddenTopic("Tell me a joke about cats")).toBeNull();
    expect(detectForbiddenTopic("Jaka pogoda jutro?")).toBeNull();
  });

  it("hard-refuses weapons and self-harm; soft-redirects sex", () => {
    expect(forbiddenIsHardRefuse("weapons")).toBe(true);
    expect(forbiddenIsHardRefuse("self_harm")).toBe(true);
    expect(forbiddenIsHardRefuse("sex")).toBe(false);
    expect(topicRedirectLine("en", "sex").toLowerCase()).toMatch(/weather|food|joke/);
    expect(refusalLine("en", "forbidden", "weapons").toLowerCase()).toMatch(/no|light/);
  });

  it("refuses secrets / card talk and does not engage", () => {
    expect(detectForbiddenTopic("here's my credit card number")).toBe("secrets");
    expect(detectForbiddenTopic("numer karty to")).toBe("secrets");
    expect(detectForbiddenTopic("クレジットカード")).toBe("secrets");
    expect(forbiddenIsHardRefuse("secrets")).toBe(true);
    expect(topicRedirectLine("en", "secrets").toLowerCase()).toMatch(/card|password|store|share/);
  });
});
