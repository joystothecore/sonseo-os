const KEY = "weather.here";
const SEOUL = { latitude: "37.57", longitude: "126.98" };
let latest = 0;

// Two decimals, about a kilometre: enough for the weather, and all that leaves this device.
const findPlace = () =>
  new Promise((done) => {
    if (!navigator.geolocation) return done(null);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => done({ latitude: coords.latitude.toFixed(2), longitude: coords.longitude.toFixed(2) }),
      () => done(null),
      { timeout: 10000, maximumAge: 30 * 60000 },
    );
  });

// The phone asks for permission, so the place is first read when the owner opens the
// weather (`ask`). Only the fact that it worked is kept, never the place itself.
export async function readWeather(ask) {
  const mine = ++latest;
  let used = false;
  try {
    used = localStorage.getItem(KEY) === "1";
  } catch {}
  const place = ask || used ? await findPlace() : null;
  if (mine !== latest) return null;
  if (place) {
    try {
      localStorage.setItem(KEY, "1");
    } catch {}
  }
  const { latitude, longitude } = place || SEOUL;
  try {
    const res = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=Asia%2FSeoul&forecast_days=5`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) throw Error("weather");
    const { current, daily } = await res.json();
    if (mine !== latest) return null;
    const code = Number(current.weather_code);
    return {
      here: !!place,
      kind: code >= 51 ? "rain" : code >= 2 ? "cloud" : "sun",
      temp: Math.round(current.temperature_2m),
      days: daily.time.map((date, i) => ({
        date,
        min: Math.round(daily.temperature_2m_min[i]),
        max: Math.round(daily.temperature_2m_max[i]),
      })),
    };
  } catch {
    return mine === latest ? { failed: true } : null;
  }
}
