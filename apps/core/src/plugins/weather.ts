/** Open-Meteo: free and keyless (non-commercial tier). Only the place name leaves Core. */

export const WEATHER_TOOL = {
  name: "get_weather",
  description: "Current weather and a 3-day forecast for a city or country the user named.",
  parameters: {
    type: "object",
    properties: {
      place: { type: "string", description: "City or country name in its base (nominative) form" },
      countryCode: { type: "string", description: "ISO 3166-1 alpha-2, only if the user named the country" },
    },
    required: ["place"],
  },
};

/** WMO weather codes, collapsed to what a one-sentence answer needs. */
export function describeWeatherCode(code: number): string {
  if (code === 0) return "clear";
  if (code <= 2) return "partly cloudy";
  if (code === 3) return "overcast";
  if (code <= 48) return "fog";
  if (code <= 57) return "drizzle";
  if (code <= 67) return "rain";
  if (code <= 77) return "snow";
  if (code <= 82) return "rain showers";
  if (code <= 86) return "snow showers";
  return "thunderstorm";
}

type Place = { name: string; country?: string; latitude: number; longitude: number };

/** Returns text for the LLM's tool message; failures are described, never thrown. */
export async function fetchWeather(
  args: Record<string, unknown>,
  lang: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const name = String(args.place ?? "").trim().slice(0, 80);
  if (!name) return "No place given. Ask which city or country.";
  const geoLang = lang.startsWith("pl") ? "pl" : lang.startsWith("fr") ? "fr" : "en";
  const get = async (url: URL) => {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`open-meteo ${res.status}`);
    return res.json();
  };
  try {
    const geo = new URL("https://geocoding-api.open-meteo.com/v1/search");
    geo.search = new URLSearchParams({ name, language: geoLang, count: "10" }).toString();
    const code = String(args.countryCode ?? "").toUpperCase();
    const hits = ((await get(geo)) as { results?: Array<Place & { country_code?: string }> }).results ?? [];
    const place = hits.find((h) => h.country_code === code) ?? hits[0];
    if (!place) return `No place called "${name}" was found. Ask the user to repeat the city or country.`;

    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      current: "temperature_2m,weather_code,wind_speed_10m",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      forecast_days: "3",
      timezone: "auto",
    }).toString();
    const { current, daily } = (await get(url)) as {
      current: { temperature_2m: number; weather_code: number; wind_speed_10m: number };
      daily: {
        weather_code: number[];
        temperature_2m_max: number[];
        temperature_2m_min: number[];
        precipitation_probability_max: Array<number | null>;
      };
    };
    const days = ["today", "tomorrow", "day after tomorrow"].map(
      (day, i) =>
        `${day}: ${describeWeatherCode(daily.weather_code[i]!)}, ${Math.round(daily.temperature_2m_min[i]!)} to ${Math.round(daily.temperature_2m_max[i]!)} C, precipitation chance ${daily.precipitation_probability_max[i] ?? "?"}%`,
    );
    return [
      `Weather for ${place.name}${place.country ? `, ${place.country}` : ""} (use only these numbers).`,
      `now: ${describeWeatherCode(current.weather_code)}, ${Math.round(current.temperature_2m)} C, wind ${Math.round(current.wind_speed_10m)} km/h`,
      ...days,
    ].join("\n");
  } catch (err) {
    console.warn(JSON.stringify({ msg: "weather_failed", error: String(err) }));
    return "The weather service is unavailable. Say you cannot check the weather right now.";
  }
}
