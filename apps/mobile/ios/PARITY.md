# Athena Android 0.3.2 → iPhone

The reference is [Android 0.3.2 Preview](https://github.com/arjun-ven12/personalassistant/releases/tag/athena-android-v0.3.2-preview), build 5, commit `f14465d`. The Android host matches that tag. The local manifest adds optional vibration permission. Both hosts start at the official public `/mobile-lab.html`. The iOS target retains `app.athena.lab`, iOS 16+, the existing icon and the shared `AthenaLab` scheme.

The hosted mobile workspace now serves the adaptive Home and iOS speech integration from [99c5af2](https://github.com/arjun-ven12/personalassistant/commit/99c5af2db820ddeee99b711adb3fa3fc562e99a4). Both hosts download the workspace on launch. The public workspace uses an account-checked handoff to the separate Lab origin. The iPhone project uses the same fixed entry and does not bundle Web assets.

## Feature matrix

“Shared” means the two hosts load the same Web code and APIs. It describes source coverage. The checks below identify what ran. Native iOS compilation and device acceptance are pending.

| Area | Android reference and iPhone implementation | Evidence and constraints |
| --- | --- | --- |
| Startup and trust | Public workspace first, fixed HTTPS origins, exact mobile path, saved override cleared. iPhone compiles WebKit resource restrictions before loading. | Swift policy checks passed. WebKit rule compilation requires Xcode. |
| Identity | Shared `AuthPage`, customer signup, login/logout, session and account settings. WebKit owns cookies. | Local Free signup, owner bootstrap and separate-browser login passed. Hosted signed-out pages verified. No email verification or password-reset flow was found in the mobile entry. Existing owner recovery-code controls require recent authentication. |
| Access | Shared `App`, `workspaceLock`, commercial access boundary, plan and usage services. Free and Pro use server entitlements. Business requires the contract configuration. Owner authority is separate. | Customer isolation, entitlement and origin tests passed. Free requests to restricted endpoints returned 403. No live subscription, billing or owner credentials used. |
| Onboarding and Home | Shared `Onboarding`, `MobileHome`, `HomeLayout` and `mobile-home.css`. Greeting, briefing, goals, agents, approvals, shortcuts, conversations, deliverables, activity, devices and compute depend on role, activity and entitlements. | Seven steps, student role, section reorder, save and second-browser retrieval passed. The versioned onboarding profile stores layout preferences. |
| Navigation | Shared `PhoneNavigation`, `phoneRoute` and `phone.css` provide Home, Goals, Ask, Approvals and More, with hash history and the same sheets, accessibility labels and design tokens. | All destinations opened in both browser profiles. iOS adds WebKit edge gestures, keyboard dismissal, safe areas and a Lab return gesture. Wide landscape layouts follow the shared 800 px breakpoint. |
| Goals and execution | Shared `ObjectivesPage`, agents, Workforce, specialist delegation, workflow, progress, cancellation and recovery APIs. | Local owner created a strategy draft and recovered it on reload. Server tests covered execution controls. No live workloads started. |
| Ask and memory | Shared `PhoneAsk`, voice runtime and conversation services provide history, memory, model selection, usage and authorised inference. | Voice, capture-lease and conversation tests passed. No live model or paid request. |
| Approvals | Shared approval and governance controls, recent-authentication checks and emergency stop. | Governance and browser security tests passed. Voice, camera and links grant no approval authority. |
| Engineering | Shared Engineering Control Center, delivery, projects, review, repository and remote-worker services. | Delivery tests passed. Access still needs approved providers, workspaces, devices and policy. Native iPhone cannot run desktop operations. |
| Business and creative tools | Shared companies, campaigns, marketing, design, research, automation and skill routes. | Company, marketing and workflow tests passed. Availability is determined by the existing service and plan. |
| Compute and devices | Shared compute, usage, model connections, BYOK settings and trusted-device APIs. | Compute and model tests passed. Provider credentials remain in existing governed services. No device pairing or paid capacity activated. |
| Owner and Lab | Public workspace may link to the exact Lab entry. Lab opens the existing issuer challenge in a separate WebView. The server verifies founder eligibility and the signed exchange. | Deep-link and issuer validation passed locally. Full authenticated handoff, private research, hardware and privileged execution require separately authorised testing. |
| Files | WebKit file inputs provide the native picker for supported formats. Lab uses a bounded Files export. Public PDF and compute-settings blob downloads use a native share sheet. | Native picker and share tests pending. Host limits downloads to 2 MiB and checks MIME, filename, origin and size. Generic uploads and photo attachments need an existing supported Web form. |
| Voice and camera | iOS uses Speech and AVAudioEngine with on-device recognition only. The updated voice runtime leases capture and processes bounded text. Existing speech synthesis handles playback. WebKit prompts for camera or microphone only in the public main frame. | Device tests pending. No audio or frames cross the native bridge. Unsupported locales, unavailable speech and permission denial require typing or keyboard dictation. |
| Lifecycle | Foreground refresh uses the existing resume event and query cache. Network monitoring retries failed loads on reconnection. Backgrounding releases capture and obscures the app. | Browser offline status and recovery checked. Native suspend, termination and resume pending. Long-running work remains server-side where supported. |
| Notifications | Existing in-app approvals and status surfaces. | APNs needs a reviewed provider and device-registration service plus Apple capabilities. The app has no push entitlement or device-token upload. |
| Credentials and privacy | WebKit session storage, server sign-out and explicit local disconnect. | Repository rules prohibit app access to Keychain except for the Mac agent’s dedicated adapter. No iOS key store, password capture, token bridge or owner secrets. iOS covers inactive content. Active screenshots remain under iOS control. |

## Verification

- Swift parsing and Foundation navigation checks passed on Linux. Xcode, the simulator and native permissions still need a Mac.
- The downloaded Android 0.3.2 Preview APK passed the published checksum and Android signature checks. Its DEX contains the production workspace and mobile entry. No new APK is needed for Home.
- Production served the updated shared assets and signed-out entry in Chromium and WebKit. API readiness reported current migrations and healthy security state. Unauthenticated session, onboarding, security readiness and Lab availability requests returned 401.
- In an isolated local database, Chromium and WebKit exercised Free and Pro, the five navigation destinations, Home layout changes and sign-out. WebKit recovered the order and hidden module saved in Chromium. A local owner saw the emergency stop and opened the objective composer. The stop was not activated.
- The local Web and API builds, TypeScript, lint and security checks passed. Five tests require the private corpus or macOS. GitHub CI stopped at the missing PostgreSQL vector extension in the test database.

## Remaining acceptance

Run the [Mac guide](../../../docs/athena-lab/IOS_BUILD_AND_DISTRIBUTION.md) on an actual iOS SDK. Use approved test accounts for Free, Pro, Business and owner coverage. Check cross-company access, preference conflicts, conversation and model access, metering, approval submission, deliverables, background progress and remote recovery. Test the Lab handoff on an authorised account. Compare the same account, viewport, role and Home layout on both installed apps. Record device and OS versions and keep session data out of screenshots.
