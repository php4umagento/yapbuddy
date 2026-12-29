import { describe, expect, it } from "vitest";
import { searchQuery } from "./pipeline.js";
import { isLedgerTurn, isWeatherTurn, needsWebSearch } from "./toolGate.js";

describe("needsWebSearch", () => {
  it("skips banter", () => {
    expect(needsWebSearch("Tell me a joke", "en")).toBe(false);
    expect(needsWebSearch("Who are you?", "en")).toBe(false);
    expect(needsWebSearch("Powiedz coś miłego", "pl")).toBe(false);
    expect(needsWebSearch("See you tomorrow", "en")).toBe(false);
    expect(needsWebSearch("Co robisz dzisiaj?", "pl")).toBe(false);
    expect(needsWebSearch("How are you today?", "en")).toBe(false);
  });

  it("skips clock / calendar (prompt has local time)", () => {
    expect(needsWebSearch("What time is it?", "en")).toBe(false);
    expect(needsWebSearch("What day is it today?", "en")).toBe(false);
    expect(needsWebSearch("Która godzina?", "pl")).toBe(false);
    expect(needsWebSearch("Quelle heure est-il?", "fr")).toBe(false);
  });

  it("flags factual / live asks", () => {
    expect(needsWebSearch("What's the latest news on OpenAI?", "en")).toBe(true);
    expect(needsWebSearch("Who won the match yesterday?", "en")).toBe(true);
    expect(needsWebSearch("What's the score today?", "en")).toBe(true);
    expect(needsWebSearch("Jaki jest wynik meczu?", "pl")).toBe(true);
    expect(needsWebSearch("Kto jest premierem teraz?", "pl")).toBe(true);
  });

  it("skips general questions", () => {
    expect(needsWebSearch("Gdzie można kota w domu znaleźć?", "pl")).toBe(false);
    expect(needsWebSearch("Co lubisz jeść?", "pl")).toBe(false);
    expect(needsWebSearch("Where do cats like to hide?", "en")).toBe(false);
    expect(needsWebSearch("I went to the shop yesterday", "en")).toBe(false);
    expect(needsWebSearch("Sprawdź to", "pl")).toBe(true);
    expect(needsWebSearch("Jaka dzisiejsza pogoda?", "pl")).toBe(true);
  });

  it("respects explicit search", () => {
    expect(needsWebSearch("search for the capital of Peru", "en")).toBe(true);
    expect(needsWebSearch("wyszukaj stolicę Peru", "pl")).toBe(true);
    expect(needsWebSearch("Check on the Internet how far is it from London to Dartford.", "en")).toBe(
      true,
    );
    expect(needsWebSearch("Go on the internet and check the GBP price", "en")).toBe(true);
    expect(needsWebSearch("Give me some news from the Internet.", "en")).toBe(true);
    expect(needsWebSearch("Look this up online", "en")).toBe(true);
    expect(needsWebSearch("Can you go online and check", "en")).toBe(true);
    expect(needsWebSearch("Browse the internet for me", "en")).toBe(true);
    expect(needsWebSearch("How far is it from London to Dartford", "en")).toBe(true);
    expect(needsWebSearch("Poszukaj online", "pl")).toBe(true);
    expect(needsWebSearch("Zerknij w internet", "pl")).toBe(true);
    expect(needsWebSearch("Cherche ça sur internet", "fr")).toBe(true);
    expect(needsWebSearch("Regarde en ligne le prix", "fr")).toBe(true);
    expect(needsWebSearch("Busca esto en internet", "es")).toBe(true);
    expect(needsWebSearch("इंटरनेट पर खोजो", "hi")).toBe(true);
    expect(needsWebSearch("Jak daleko jest do Krakowa?", "pl")).toBe(true);
    expect(needsWebSearch("À quelle distance est Paris?", "fr")).toBe(true);
    expect(needsWebSearch("To sprawdź na internecie.", "pl")).toBe(true);
  });

  it("FACT from desk logs: PL follow-ups after an internet ask still search", () => {
    const afterDistance = [
      {
        role: "user",
        content: "Sprawdź na internecie jak daleko jest z Londynu do Wrocławia.",
      },
      { role: "assistant", content: "To około tysiąc trzysta kilometrów." },
    ];
    expect(needsWebSearch("Zobacz może samolotem.", "pl", afterDistance)).toBe(true);

    const afterNews = [
      { role: "user", content: "Też na internecie newsy." },
      { role: "assistant", content: "Są alarmy bombowe na lotniskach." },
    ];
    expect(needsWebSearch("Coś więcej o tych alarmach bombowych?", "pl", afterNews)).toBe(true);

    // Meta complaint after search — must not force Serper.
    expect(needsWebSearch("Ty nie wiesz co mówisz", "pl", afterNews)).toBe(false);

    // Unrelated short / persona asks after a search turn — must not keep Serper open.
    expect(needsWebSearch("What is your favourite colour?", "en", afterDistance)).toBe(false);
    expect(needsWebSearch("Do you like pizza?", "en", afterDistance)).toBe(false);
    expect(needsWebSearch("Where do you sleep?", "en", afterNews)).toBe(false);
    expect(needsWebSearch("Opowiedz żart", "pl", afterNews)).toBe(false);
  });



  it("skips pre-fetched weather payloads", () => {
    expect(
      needsWebSearch(
        "Weather facts from Open-Meteo (use only these numbers): now=12C",
        "en",
      ),
    ).toBe(false);
  });
});

describe("searchQuery", () => {
  const history = [{ role: "user" as const, content: "Crystal Palace match today" }];
  it("treats weather questions and the city reply as weather turns", () => {
    expect(isWeatherTurn("Jaka jutro pogoda?", [])).toBe(true);
    const asked = [
      { role: "user", content: "What's the weather?" },
      { role: "assistant", content: "Which city?" },
    ];
    expect(isWeatherTurn("London, England", asked)).toBe(true);
    expect(isWeatherTurn("Tell me a long story about foxes instead", asked)).toBe(false);
    expect(isWeatherTurn("Warsaw", [])).toBe(false);
  });

  it("only treats a short reply as weather when the buddy asked for a city (EN)", () => {
    const answered = [
      { role: "user", content: "What's the weather?" },
      { role: "assistant", content: "It is sunny in London." },
    ];
    expect(isWeatherTurn("Who won the match?", answered)).toBe(false);
    expect(isWeatherTurn("London", answered)).toBe(false);
    const asked = [...answered.slice(0, 1), { role: "assistant", content: "Which city do you mean?" }];
    expect(isWeatherTurn("London", asked)).toBe(true);
  });

  it("only treats a short reply as weather when the buddy asked for a city (PL)", () => {
    const answered = [
      { role: "user", content: "Jaka jest pogoda?" },
      { role: "assistant", content: "W Krakowie jest słonecznie." },
    ];
    expect(isWeatherTurn("kto wygrał mecz?", answered)).toBe(false);
    const asked = [
      { role: "user", content: "Jaka jest pogoda?" },
      { role: "assistant", content: "O jakie miasto chodzi?" },
    ];
    expect(isWeatherTurn("Kraków", asked)).toBe(true);
    expect(isWeatherTurn("kto wygrał mecz?", [
      { role: "user", content: "Cześć" },
      { role: "assistant", content: "O jakie miasto chodzi?" },
    ])).toBe(false);
  });

  it("does not search for the device's own battery", () => {
    expect(needsWebSearch("Ile teraz masz baterii?", "pl")).toBe(false);
    expect(needsWebSearch("What is your battery level right now?")).toBe(false);
  });

  it("skips ledger asks (buddy ledger tool owns those)", () => {
    expect(needsWebSearch("I drank 500ml of water", "en")).toBe(false);
    expect(needsWebSearch("How much water today?", "en")).toBe(false);
    expect(needsWebSearch("Log 400 calories for lunch", "en")).toBe(false);
    expect(needsWebSearch("Wypiłem 300 ml wody", "pl")).toBe(false);
  });

  it("adds the previous user turn to a short follow-up", () => {
    expect(searchQuery("and the score?", history)).toBe("Crystal Palace match today and the score?");
  });
  it("leaves a full question alone", () => {
    expect(searchQuery("Who is playing crystal palace now", history)).toBe(
      "Who is playing crystal palace now",
    );
  });
});

describe("isLedgerTurn", () => {
  it("flags log and query phrases", () => {
    expect(isLedgerTurn("I drank 500 ml of water")).toBe(true);
    expect(isLedgerTurn("Log 250 calories")).toBe(true);
    expect(isLedgerTurn("How much did I spend this week?")).toBe(true);
    expect(isLedgerTurn("Ile wody dziś wypiłem?")).toBe(true);
    expect(isLedgerTurn("Check the ledger for yesterday")).toBe(true);
    expect(isLedgerTurn("Check default ledger for yesterday water")).toBe(true);
  });

  it("skips banter", () => {
    expect(isLedgerTurn("Tell me a joke")).toBe(false);
    expect(isLedgerTurn("How are you?")).toBe(false);
  });
});
