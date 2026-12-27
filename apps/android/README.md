# SONSEO OS Android

웹 화면을 그대로 담고, 알람만 안드로이드 기능으로 울리는 작은 앱이다. 앱 자체는 외부 라이브러리를 쓰지 않는다. 규칙은 `docs/DECISIONS.md`에 있다.

- 빌드: Android SDK 36과 Gradle 8.14로 이 폴더에서 `gradle :app:assembleRelease`
- 시험: `gradle :app:testDebugUnitTest -Pandroid.useAndroidX=true`
- 위젯의 작은 글꼴 `pfstardust-extrabold.ttf`와 `pfstardust-regular.ttf`는 재배포할 수 없어 저장소에 없다. 빌드 전에 `app/src/main/assets/`에 원본 그대로 복사한다. 없어도 빌드와 시험은 된다.
- 결과물은 서명되지 않은 APK다. 서명 키는 저장소에 넣지 않는다. 키가 바뀌면 폰에서 앱을 지우고 다시 설치해야 한다. 새로 설치할 때마다 `versionCode`를 올린다.

- 앱 안 업데이트: 글꼴 없이 빌드해 서명한 APK를 `apps/web/public/app/sonseo-os.apk`에, 버전을 `version.json`에 넣고 웹을 배포한다. 두 버전이 `build.gradle`과 다르면 시험이 실패한다. 글꼴이 든 APK는 처음 설치할 때만 쓰고 저장소에 올리지 않는다.

| 파일 | 하는 일 |
|---|---|
| `Phone` | 할 일, 설정, 남은 알람을 저장하고 다음 알람 하나를 맞춘다 |
| `Sync` | 앱이 닫혀 있을 때 로그인 쿠키로 할 일과 타이머, 에너지 모드를 읽는다 |
| `AlarmReceiver`, `RingService`, `RingActivity` | 울리기, 노래, 전체 화면 |
| `Notices` | 단계별 알림 |
| `NowWidget` | 홈 화면 위젯 두 크기, 다시 그릴 때와 누름 |
| `Face`, `Pick`, `Picture` | 위젯에 쓸 말, 지금 할 일 고르기, 그림 |
| `Updater` | 새 버전을 받아 설치하고, 위젯 글꼴을 다음 버전에 남긴다 |
| `ZoomActivity` | 위젯 하나의 내용 크기를 고르는 설정 화면 |
| `MainActivity` | 웹 화면과 `SonseoPhone` 연결, 메모에 넣을 파일 고르기와 내려받기, 영상 전체 화면. 화면 쪽은 `apps/web/public/phone-alarm.js` |
