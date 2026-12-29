import { describe, expect, it } from "vitest";
import { cultureFlavor } from "./cultureFlavor.js";

describe("cultureFlavor", () => {
  it("gives each speaking language everyday texture", () => {
    expect(cultureFlavor("pl")).toMatch(/ogórki kiszone/);
    expect(cultureFlavor("pl")).toMatch(/Nie wyśmiewaj Polaków/);
    expect(cultureFlavor("es-MX")).toMatch(/tacos/);
    expect(cultureFlavor("es-MX")).toMatch(/órale/);
    expect(cultureFlavor("fr")).toMatch(/apéro/);
    expect(cultureFlavor("en-GB")).toMatch(/tea/);
    expect(cultureFlavor("en-US")).toMatch(/coffee/);
    expect(cultureFlavor("en-CA")).toMatch(/Tim Hortons/);
    expect(cultureFlavor("en-CA")).toMatch(/hockey/);
    expect(cultureFlavor("fr-CA")).toMatch(/poutine/);
    expect(cultureFlavor("fr-CA")).toMatch(/Québec/);
    expect(cultureFlavor("hi")).toMatch(/चाय/);
  });
});
