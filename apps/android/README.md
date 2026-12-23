# SONSEO OS Android

웹 화면을 그대로 담고, 알람만 안드로이드 기능으로 울리는 작은 앱이다. 지금은 폰에서 로그인과 알람이 되는지 보는 시험판이다. 외부 라이브러리를 쓰지 않는다.

- 빌드: Android SDK 36과 Gradle 8.14로 이 폴더에서 `gradle :app:assembleRelease`
- 결과물은 서명되지 않은 APK다. 서명 키는 저장소에 넣지 않는다. 키가 바뀌면 폰에서 앱을 지우고 다시 설치해야 한다.
- 알람은 `Alarms`가 폰에 저장하고 맞춘다. 폰을 다시 켜면 `AlarmReceiver`가 남은 알람을 다시 맞춘다.
