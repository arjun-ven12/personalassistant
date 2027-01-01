# Athena for iPhone · 0.3.2 (5)

The existing Xcode project builds the iPhone host for the shared Athena mobile workspace. Use the `AthenaLab` scheme, iOS 16 or newer, and bundle identifier `app.athena.lab`. The app uses the official hosted entry. It needs network access and no local Web server, npm install or backend configuration to launch. The production mobile workspace includes the adaptive Home and iOS speech adapter from Web commit 99c5af2. See the [parity matrix](../../apps/mobile/ios/PARITY.md).

## Mac and simulator

Install Xcode from the Mac App Store. Open it, complete first launch, and install an iOS Simulator runtime in Xcode Settings → Components. Simulator builds need no Apple account. Run these commands from the repository root or the extracted source archive.

```bash
export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
xcodebuild -version
xcodebuild -showsdks
xcrun simctl list devices available
xcodebuild -list -project apps/mobile/ios/AthenaLab.xcodeproj
open apps/mobile/ios/AthenaLab.xcodeproj
```

If Xcode is elsewhere, change `DEVELOPER_DIR` to its developer directory. In Xcode choose the `AthenaLab` scheme and an available iPhone simulator, then press ⌘R. For an explicit command-line build and install, paste the simulator UUID from the list. Use a single Terminal session.

```bash
read -r -p "Simulator UUID: " SIM
BUILD="$(mktemp -d)"
xcrun swiftc apps/mobile/ios/AthenaLab/AthenaNavigation.swift apps/mobile/ios/Tests/main.swift -o "$BUILD/navigation-checks"
"$BUILD/navigation-checks"
xcodebuild -project apps/mobile/ios/AthenaLab.xcodeproj -scheme AthenaLab \
  -configuration Debug -destination "platform=iOS Simulator,id=$SIM" \
  -derivedDataPath "$BUILD" CODE_SIGNING_ALLOWED=NO build
open -a Simulator
xcrun simctl bootstatus "$SIM" -b
xcrun simctl install "$SIM" "$BUILD/Build/Products/Debug-iphonesimulator/AthenaLab.app"
xcrun simctl launch "$SIM" app.athena.lab
```

Check for `BUILD SUCCEEDED` before installation. If the simulator is already running, `bootstatus` waits for it to be ready. If Xcode reports a missing runtime, install a compatible runtime and select an available device again. The project has no third-party iOS packages. The Swift command tests the Foundation navigation rules independently of the app.

## Device acceptance

Use a dedicated test account. Leave production billing, deployments, providers and device registration unchanged. On the hosted app, verify sign-in and the visible Home version. Verify the Athena Intelligence Briefing, Edit Home and the five navigation destinations on the hosted workspace. The project deliberately has no server-address override.

1. Test the smallest available phone and a notched or Dynamic Island model. Check portrait and landscape, large text, Reduce Motion, the keyboard, the bottom dock, scrolling and each More sheet. Swipe back through history. Verify the app switcher obscures content.
2. On two clients, sign in with the same authorised account. Save a Home layout on one, refresh on the other, and compare the order, pins and briefing. Use a separate account to confirm isolation. Verify that Free cannot access protected routes.
3. Create a reviewable objective draft. Check progress on another client for a separately authorised server job. Background the app, disconnect the network, reconnect, then terminate and reopen. Check server state, conversation history, approvals, deliverables and in-app notices. No offline writes are queued.
4. On real hardware, grant or deny microphone, Speech and camera access individually. Check Ask, Stop listening, playback, keyboard dictation, explicit restart after backgrounding, and revoked permissions. Only supported on-device speech locales are eligible. Check camera handling through the existing authorised spatial controls. Test a supported CSV picker, Lab text export, generated PDF share and cancellation.
5. On an eligible account, follow the Lab link and complete the existing sign-in handoff. Test back navigation and the registered Lab link below while Lab is open. An invalid link must have no effect. Check logout, re-open and the failure screen’s Disconnect action. Disconnect clears local WebKit state. Use server sign-out first.

```bash
xcrun simctl openurl "$SIM" 'athenalab://open/lab/studio'
xcrun simctl openurl "$SIM" 'athenalab://open/lab/studio?project=invalid'
xcrun simctl terminate "$SIM" app.athena.lab
xcrun simctl launch "$SIM" app.athena.lab
```

Use a signed-out or synthetic test screen for screenshots. For a paired comparison, select the same state on an approved Android emulator and capture at matching dimensions. Keep private records and authentication material out of captures.

```bash
xcrun simctl io "$SIM" screenshot "$BUILD/athena-ios.png"
adb exec-out screencap -p > "$BUILD/athena-android.png"
```

## Free Personal Team on an iPhone

1. Obtain the device owner’s permission for a borrowed phone. Use a test account and a trusted Mac. Connect the unlocked iPhone by cable and accept the pairing prompt on the phone.
2. In Xcode Settings → Accounts, sign in with your Apple Account. Under the `AthenaLab` target → Signing & Capabilities, enable Automatically manage signing and select your Personal Team. The project already sets automatic signing. Keep the team selection local.
3. If `app.athena.lab` belongs to another team, choose a unique development identifier for your local Debug build only. Preserve the official Release identifier. A different identifier gets a separate app container. Avoid concurrent copies claiming the same custom URL scheme.
4. Select the phone as the destination. If prompted, enable Developer Mode in Settings → Privacy & Security, restart and confirm on the phone. Follow the device’s developer trust prompt if shown. Press ⌘R and let Xcode provision the app. Do not use the simulator’s signing override on a phone.
5. Personal Team provisioning expires after seven days. Rebuild and reinstall through Xcode as needed. Sign out after testing a borrowed phone. Return the phone with the owner’s preferred Developer Mode and trust settings.

[Apple account limits](https://developer.apple.com/help/account/basics/about-your-developer-account/) · [Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device/) · [Running on devices](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)

## Future distribution

An authorised Apple Developer Program team must control the official identifier for TestFlight, App Store Connect and distribution signing. Confirm the identifier and team, restore the official bundle ID in Release, increment the build number and choose a generic iOS device. In Xcode use Product → Archive. The shared scheme archives in Release. For a local archive with the correct team already configured, use the following command.

```bash
xcodebuild -project apps/mobile/ios/AthenaLab.xcodeproj -scheme AthenaLab \
  -configuration Release -destination 'generic/platform=iOS' \
  -archivePath "$BUILD/AthenaLab.xcarchive" archive
open "$BUILD/AthenaLab.xcarchive"
```

In Organizer, validate the archive. Use the authorised distribution method for an exported signed IPA. Before any upload, review the actual hosted features, privacy disclosures, permission descriptions, account deletion requirements, subscription flows and review access. With separate release approval, create the App Store Connect record, upload via Organizer and select the processed build for internal TestFlight. External testing and store submission follow Apple’s review process.

Remote push needs an eligible team, the Push Notifications entitlement, APNs device registration and a reviewed Athena provider service with account-scoped token handling. The current project has no APNs entitlement. The free build uses existing in-app status. No membership, upload, distribution or billing activation is part of these instructions.

[Apple distribution guide](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) · [APNs registration](https://developer.apple.com/documentation/usernotifications/registering-your-app-with-apns) · [Notification server](https://developer.apple.com/documentation/usernotifications/setting-up-a-remote-notification-server)
