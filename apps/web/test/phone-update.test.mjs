import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { updateLine } from "../public/phone-update.js";

const at = (path) => new URL(path, import.meta.url);

test("the line shows only for a later version", () => {
  assert.equal(updateLine(9, null), null);
  assert.equal(updateLine(9, {}), null);
  assert.equal(updateLine(9, { code: 9, name: "1.7" }), null);
  assert.equal(updateLine(10, { code: 9, name: "1.7" }), null);
  assert.deepEqual(updateLine(9, { code: 10, name: "1.8" }), { text: "앱 새 버전이 나왔어요 (1.8)", button: "업데이트" });
});

test("a failure says why and can be tried again", () => {
  const latest = { code: 10, name: "1.8" };
  assert.equal(updateLine(9, latest, "get").button, "");
  for (const why of ["login", "net", "file", "phone", "other"]) {
    assert.equal(updateLine(9, latest, "fail:" + why).button, "다시 하기");
  }
});

test("the version told is the one in the Android project, and its file is there", () => {
  const latest = JSON.parse(fs.readFileSync(at("../public/app/version.json"), "utf8"));
  const build = fs.readFileSync(at("../../android/app/build.gradle"), "utf8");
  assert.equal(latest.code, Number(build.match(/versionCode (\d+)/)[1]));
  assert.equal(latest.name, build.match(/versionName "([^"]+)"/)[1]);
  assert.equal(fs.readFileSync(at("../public/app/sonseo-os.apk")).subarray(0, 2).toString(), "PK");
});
