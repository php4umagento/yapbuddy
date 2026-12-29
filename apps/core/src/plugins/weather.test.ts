import { describe, expect, it } from "vitest";
import { fetchWeather } from "./weather.js";

function fakeFetch(results: unknown[]): typeof fetch {
  return (async (url: URL) =>
    Response.json(
      url.hostname.startsWith("geocoding")
        ? { results }
        : {
            current: { temperature_2m: 4.4, weather_code: 3, wind_speed_10m: 12 },
            daily: {
              weather_code: [3, 61, 71],
              temperature_2m_max: [6, 7, 1],
              temperature_2m_min: [2, 3, -4],
              precipitation_probability_max: [10, 80, 60],
            },
          },
    )) as typeof fetch;
}

const places = [
  { name: "London", country: "Canada", country_code: "CA", latitude: 43, longitude: -81 },
  { name: "London", country: "United Kingdom", country_code: "GB", latitude: 51, longitude: 0 },
];

describe("fetchWeather", () => {
  it("formats the forecast for the place in the named country", async () => {
    const text = await fetchWeather({ place: "London", countryCode: "gb" }, "en", fakeFetch(places));
    expect(text).toContain("London, United Kingdom");
    expect(text).toContain("now: overcast, 4 C");
    expect(text).toContain("tomorrow: rain, 3 to 7 C, precipitation chance 80%");
  });

  it("describes failures instead of throwing", async () => {
    expect(await fetchWeather({ place: "Xyz" }, "en", fakeFetch([]))).toContain("was found");
    const down = (async () => new Response("", { status: 500 })) as typeof fetch;
    expect(await fetchWeather({ place: "London" }, "en", down)).toContain("unavailable");
  });
});
