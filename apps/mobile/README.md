# Athena mobile

The Android and iOS projects here are the main Athena app. Both load the shared web workspace at /mobile-lab.html. The existing app identifiers and research links remain valid. The older Monday OS project in apps/android is retained for reference and testing.

The default screen is Home. Ask uses Athena conversation history, and Settings includes plan and personalisation controls. More opens Athena Lab for private workspace owners with verified research access. The server must enable commercial signup and Lab separately. The public workspace and API are deployed from commit 99c5af2.

Android uses browser speech recognition where available. The iPhone host supplies on-device recognition to the updated shared voice runtime. Both require permission and support typing when speech is unavailable. The server owns sessions, company membership and approvals. Audio stays local.

- [Android and iPhone parity and verification](ios/PARITY.md)
- [Android 0.3.2 Preview](https://github.com/arjun-ven12/personalassistant/releases/tag/athena-android-v0.3.2-preview)
- [Build iOS and prepare a TestFlight archive](../../docs/athena-lab/IOS_BUILD_AND_DISTRIBUTION.md)

## Local Android build

Use Java 21, the Android SDK with platform 35 and build tools 35.0.0, and Gradle 8.13. Set `ANDROID_HOME` to the SDK directory and run from the repository root.

```bash
gradle --project-dir apps/mobile/android :app:lintDebug :app:assembleDebug
```

Debug builds have a different signature from the official APK. Use a separate test device for local builds. The hosted Home update reaches the existing APK on launch. Optional vibration feedback requires the permission added in this source tree.
