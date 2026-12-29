import { expect, it } from "vitest";
import { confirmsForget, forgetLanguage, inConfirmationWindow, planForget } from "./forget.js";

const history = [
  { role: "user" as const, content: "Describe that flower" },
  { role: "assistant" as const, content: "A red rose." },
  { role: "user" as const, content: "Rosemary." },
  { role: "assistant" as const, content: "A herb." },
];

it.each([
  ["en-GB", "Forget everything", "Forget our last conversation", "Confirm deletion."],
  ["pl", "Zapomnij wszystko", "Zapomnij ostatnią rozmowę", "Potwierdzam usunięcie."],
  ["fr-CA", "Oublie tout", "Oublie notre dernière conversation", "Je confirme la suppression."],
  ["es-MX", "Olvida todo", "Borra mi último mensaje", "Confirmo la eliminación."],
  ["hi", "सब कुछ भूल जाओ", "पिछली बातचीत भूल जाओ", "हाँ मिटा दो।"],
])("recognizes the requested scope and explicit confirmation in %s", (lang, all, last, confirm) => {
  expect(planForget(lang, all, history)?.removeIndices).toEqual([0, 1, 2, 3]);
  expect(planForget(lang, last, history)?.removeIndices).toEqual([2, 3]);
  expect(planForget(lang, all, history)?.prompt).toContain(forgetLanguage(lang).instruction);
  expect(confirmsForget(lang, confirm)).toBe(true);
  expect(confirmsForget(lang, confirm + "?")).toBe(false);
  expect(confirmsForget(lang, "no " + confirm)).toBe(false);
});

it("matches whole phrases in either side of each exchange without repeating the topic", () => {
  const plan = planForget("en-US", "Buddy, can you please forget about rose?", history);
  expect(plan?.removeIndices).toEqual([0, 1]);
  expect(plan?.prompt).not.toContain("rose");
  expect(planForget("en-US", "Forget red rose", history)?.removeIndices).toEqual([0, 1]);
  expect(planForget("en-US", "Forget nothing", history)?.removeIndices).toBeUndefined();
  expect(planForget("en-US", "Don't forget everything", history)).toBeNull();
  expect(planForget("en-US", "Forget everything", [])?.removeIndices).toBeUndefined();
  expect(confirmsForget("en-US", "yes")).toBe(false);
  expect(confirmsForget("en-US", "confirm deletion but wait")).toBe(false);
});

it("requires a separate hold after the prompt and rejects expired replies", () => {
  expect(inConfirmationWindow(100, undefined, 200)).toBe(false);
  expect(inConfirmationWindow(100, 50, 200)).toBe(false);
  expect(inConfirmationWindow(100, 101, 60_100)).toBe(true);
  expect(inConfirmationWindow(100, 101, 60_101)).toBe(false);
});
