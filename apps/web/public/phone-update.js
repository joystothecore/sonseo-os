// The Android app replaces itself with the version that lies next to this page. Every
// other browser, and an app from before 1.7, has no `SonseoPhone.update` and shows nothing.
const LATEST = "/app/version.json";
const AGAIN = 60 * 60_000;

const WHY = {
  login: "로그인이 풀렸어요. 앱을 껐다 켜서 로그인해 주세요",
  net: "내려받지 못했어요. 인터넷을 확인해 주세요",
  file: "아직 설치 파일이 올라오지 않았어요",
  phone: "폰이 설치하지 못했어요",
};

// `step` is what the phone says: at rest, waiting for its settings, loading, installing, or failed.
export function updateLine(mine, latest, step = "") {
  if (!latest || !(latest.code > mine)) return null;
  if (step === "get") return { text: "새 버전을 받는 중이에요", button: "" };
  if (step === "install") return { text: "설치하고 있어요. 끝나면 앱이 닫혀요", button: "다시 하기" };
  if (step === "allow") return { text: "설정에서 허용하고 돌아와 주세요", button: "다시 하기" };
  if (step.startsWith("fail:")) return { text: WHY[step.slice(5)] || WHY.net, button: "다시 하기" };
  return { text: `앱 새 버전이 나왔어요 (${latest.name})`, button: "업데이트" };
}

export function mountPhoneUpdate({ phone = globalThis.SonseoPhone, line, buzz, load = fetch, now = Date.now }) {
  if (!phone?.update) return;
  const text = line.querySelector("span");
  const button = line.querySelector("button");
  const mine = phone.version();
  let latest = null;
  let read = 0;

  function draw() {
    const show = updateLine(mine, latest, JSON.parse(phone.state()).update);
    line.hidden = !show;
    if (!show) return;
    text.textContent = show.text;
    button.textContent = show.button;
    button.hidden = !show.button;
  }
  async function look() {
    if (document.hidden || (read && now() - read < AGAIN)) return;
    read = now();
    try {
      const answer = await load(LATEST, { cache: "no-store" });
      if (!answer.ok) throw Error("latest");
      latest = await answer.json();
      draw();
    } catch {
      // Without a network the next return to the app asks again.
      read = 0;
    }
  }
  button.onclick = () => {
    buzz();
    phone.update();
  };
  window.addEventListener("sonseo-phone", draw);
  document.addEventListener("visibilitychange", look);
  look();
}
