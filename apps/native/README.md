# Package for iOS and Android

A [Tauri 2](https://v2.tauri.app) shell around the live game at https://play.packagegame.com.
The app loads the site, so every web deploy reaches phones at once; a store update is only
needed when this folder changes. The shell adds what a browser can't do well:

- native push (APNs on iOS, FCM on Android), see `apps/server/src/native-push.ts`;
- opening links in the system browser or Telegram (`@tauri-apps/plugin-opener`);
- haptics (ready, not used yet).

The web side talks to it only through `apps/web/src/lib/native.ts`. The page may call the
native APIs listed in `src-tauri/capabilities/default.json`, and only from the origins there.

## One-time setup (on the Mac)

```sh
cd apps/native
bun install
bun tauri ios init        # creates src-tauri/gen/apple (commit it)
```

Needs Xcode, CocoaPods, Rust targets (`rustup target add aarch64-apple-ios aarch64-apple-ios-sim
aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`),
Android Studio with the NDK, and `JAVA_HOME`, `ANDROID_HOME`, `NDK_HOME` set.

Android uses the old Play listing's id `com.TriangleInteractive.Package`, set in
`src-tauri/tauri.android.conf.json` (Android doesn't allow the dash in the iOS bundle id, and
`package` is a reserved word in Java package names). `gen/android` is already generated and committed.

For Android push, put Firebase's `google-services.json` in `gen/android/app/` and apply the Google
Services Gradle plugin, as in the
[notifications plugin README](https://github.com/Choochmeque/tauri-plugin-notifications#android-setup).
Until then, tapping "Turn on notifications" in the Android app fails.

After `ios init`, in Xcode turn on the Push Notifications capability (adds `aps-environment`).

## Run and build

```sh
bun run ios:dev           # simulator or a plugged-in iPhone, loads devUrl (vite on :5173)
bun run android:dev
bun run ios:build         # .ipa for App Store Connect
bun run android:build     # .aab for Google Play
```

For dev on a phone, run the web app with `bun run dev -- --host` and set `TAURI_DEV_HOST`.

## Server secrets for push (Fly, `packagegame-api`)

| Secret | What |
| --- | --- |
| `APNS_KEY_P8` | Contents of the APNs auth key (.p8) from developer.apple.com > Keys |
| `APNS_KEY_ID` | That key's id |
| `APNS_TEAM_ID` | `4CXL94ZNY9` |
| `APNS_SANDBOX` | `1` only while testing debug builds from Xcode |
| `FCM_SERVICE_ACCOUNT` | Firebase service account JSON (raw or base64) |

Without them the server skips that platform and logs a warning once.
