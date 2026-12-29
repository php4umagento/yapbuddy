import { expect, it } from "vitest";
import { nextClock, parseAlert } from "./alertCommands.js";

const now = new Date("2026-12-10T14:00:00Z");
it.each([
  ["en-US", "Remind me in ten minutes to water the plants.", "water the plants"],
  ["en-GB", "Remind me to water the plants in 10 minutes", "water the plants"],
  ["pl", "Przypomnij mi za 10 minut o zupie", "zupie"],
  ["fr", "Rappelle-moi dans dix minutes de partir", "partir"],
  ["es-MX", "Recuérdame en diez minutos revisar el horno", "revisar el horno"],
  ["hi", "मुझे १० मिनट बाद ओवन देखना याद दिलाओ।", "ओवन देखना"],
])("parses a relative reminder in %s", (lang, text, note) => {
  expect(parseAlert(text, lang, "Europe/Warsaw", now)).toEqual({
    action: "set", kind: "reminder", note, due: new Date(+now + 600_000),
  });
});

it.each([
  ["en-GB", "Set an alarm for 7:30 AM."], ["pl", "Ustaw budzik na 7:30"],
  ["fr", "Mets une alarme à 7h30"], ["es-MX", "Pon una alarma a las 7:30"],
  ["hi", "७:३० बजे अलार्म लगाओ"],
])("uses the next local time for an alarm in %s", (lang, text) => {
  expect(parseAlert(text, lang, "Europe/Warsaw", now)).toMatchObject({
    action: "set", kind: "alarm", due: new Date("2026-12-11T06:30:00Z"),
  });
});

it("handles half-hour zones, midnight, noon, explicit tomorrow and invalid local times", () => {
  const at = (time: string) => parseAlert("Set an alarm for " + time, "en-GB", "Asia/Kolkata", now);
  expect(at("12 AM")).toMatchObject({ due: new Date("2026-12-10T18:30:00Z") });
  expect(at("12 PM")).toMatchObject({ due: new Date("2026-12-11T06:30:00Z") });
  expect(at("22:30 tomorrow")).toMatchObject({ due: new Date("2026-12-11T17:00:00Z") });
  for (const time of ["25:00", "2:77", "9", "13 PM", "8:30 every Tuesday", "in 0 minutes"]) {
    expect(at(time)).toMatchObject({ action: "invalid" });
  }
  expect(nextClock(new Date("2026-03-29T00:00Z"), "Europe/Warsaw", 2, 30, false)).toBeUndefined();
  expect(nextClock(new Date("2026-10-25T00:00Z"), "Europe/Warsaw", 2, 30, false)).toBeUndefined();
});

it("distinguishes management requests from ordinary talk", () => {
  const parse = (s: string) => parseAlert(s, "en-GB", "UTC", now);
  expect(parse("Move my next reminder to 9:30 pm")).toMatchObject({ action: "move", kind: "reminder" });
  expect(parse("Buddy, could you please set an alarm for ten minutes")).toMatchObject({ due: new Date(+now + 600000) });
  expect(parse("Set an alarm for tomorrow at 7:30")).toMatchObject({ due: new Date("2026-12-11T07:30:00Z") });
  expect(parse("Remind me every day at 7:30 to shop")).toMatchObject({ action: "invalid" });
  expect(parse("Cancel my next alarm")).toEqual({ action: "cancel", kind: "alarm" });
  expect(parse("Dismiss reminder")).toEqual({ action: "dismiss", kind: "reminder" });
  expect(parse("Read my reminder")).toEqual({ action: "read", kind: "reminder" });
  expect(parse("Is an alarm useful?")).toBeNull();
  expect(parse("Don't set an alarm for 7:30")).toBeNull();
});
