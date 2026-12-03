import {
  AndroidConfig,
  withDangerousMod,
  withGradleProperties,
  withStringsXml,
} from "expo/config-plugins";
import type { ConfigPlugin } from "expo/config-plugins";
import { readFile, writeFile } from "fs/promises";
import { join } from "path";

const GOOGLE_MAPS_API_KEY =
  process.env.GOOGLE_MAPS_API_KEY ||
  process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY;
const PHOTO_LIBRARY_PERMISSION =
  "Profik Pro uses your photo library so you can choose an existing photo to upload as your profile avatar. For example, when you tap Change avatar on your Profile screen, you can pick a picture from your library.";
const LOCATION_WHEN_IN_USE_PERMISSION =
  "Profik Pro uses your location while you are using the app to show open cleaning jobs near you on the map and how far each job is from your current position. For example, on the Open Jobs map you can see your own location relative to the jobs you can send offers for.";

// What the phone shows under the icon, in search and in the app switcher.
// `name` would set it too, but it also names the Xcode project and target, and
// renaming those is a change to every native build for the sake of a label.
// So `name` keeps the technical id and the label is set on its own: iOS through
// `CFBundleDisplayName` below, Android through `app_name` here. Native only —
// an OTA update cannot change it.
const DISPLAY_NAME = "Profik Pro";

const withAndroidDisplayName: ConfigPlugin = (config) =>
  withStringsXml(config, (config) => {
    config.modResults = AndroidConfig.Strings.setStringItem(
      [
        AndroidConfig.Resources.buildResourceItem({
          name: "app_name",
          value: DISPLAY_NAME,
        }),
      ],
      config.modResults,
    );
    return config;
  });

// R8 for Android release builds: shrinks and obfuscates the Java/Kotlin code
// (the JS is Hermes bytecode either way). Off by default in the Expo template,
// and Play flags that — "DEX code optimization is below our threshold",
// obfuscation at 1%, to be fixed by February 2027. The template's
// app/build.gradle reads both properties; expo-build-properties would only
// write the same two lines. Native only — reaches users with a store build,
// never an OTA update. The mapping file goes to Sentry through the Sentry
// Android Gradle Plugin below, or native Android stack traces turn unreadable.
const R8_GRADLE_PROPERTIES = {
  "android.enableMinifyInReleaseBuilds": "true",
  "android.enableShrinkResourcesInReleaseBuilds": "true",
};

const withAndroidR8: ConfigPlugin = (config) =>
  withGradleProperties(config, (config) => {
    for (const [key, value] of Object.entries(R8_GRADLE_PROPERTIES)) {
      config.modResults = config.modResults.filter(
        (item) => item.type !== "property" || item.key !== key,
      );
      config.modResults.push({ type: "property", key, value });
    }
    return config;
  });

// R8 also renames classes, and expo builds an Android error's `code` from its
// exception's class name (`CodedException.inferCode`): with R8 on,
// `CurrentLocationIsUnavailableException` reaches JS as `ERR_<two letters>`
// instead of `ERR_CURRENT_LOCATION_IS_UNAVAILABLE`, and every check on such a
// code stops matching. That is how PROFIK-CONTRACTOR-4 came back in 1.1.18,
// the first R8 build. Expo's own consumer rules keep the base class but not
// its subclasses' names, so this keeps them. Prebuild writes the template's
// proguard-rules.pro fresh on --clean and leaves it on a plain run, hence the
// check for a copy already there.
const R8_KEEP_RULE =
  "-keepnames class * extends expo.modules.kotlin.exception.CodedException";

export function addR8KeepRules(contents: string): string {
  if (contents.includes(R8_KEEP_RULE)) return contents;
  return `${contents}
# expo infers error codes from exception class names (app.config.ts)
${R8_KEEP_RULE}
`;
}

export const withAndroidR8KeepRules: ConfigPlugin = (config) =>
  withDangerousMod(config, [
    "android",
    async (config) => {
      const file = join(
        config.modRequest.platformProjectRoot,
        "app",
        "proguard-rules.pro",
      );
      const contents = await readFile(file, "utf8");
      await writeFile(file, addR8KeepRules(contents));
      return config;
    },
  ]);

// One number for the whole release. It lives in package.json rather than here
// because npm ci fails when package.json and the lockfile disagree — so
// package.json has to be right regardless. Let it be the source, then.
const { version } = require("./package.json") as { version: string };

// The staging variant is a separate app on the device and in the stores —
// its own bundle id, so testers keep it next to the production one — that
// talks to the staging backend. Set by the `staging` profile in eas.json;
// everything else builds production. The API address is not decided here:
// it comes from EXPO_PUBLIC_API_URL of the EAS environment the profile names.
const IS_STAGING = process.env.APP_VARIANT === "staging";
const BUNDLE_ID = IS_STAGING
  ? "com.profik.contractor.staging"
  : "com.profik.contractor";

const config = {
  name: IS_STAGING ? "Profik Pro Staging" : "profik-contractor",
  slug: "profik-contractor",
  version,
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  scheme: "profikcontractor",
  userInterfaceStyle: "automatic",
  newArchEnabled: true,
  // EAS Update. `eas update:configure` cannot write this: it only patches
  // app.json, and for a dynamic .ts config it prints the block and exits. The
  // URL is the project's manifest endpoint — `https://u.expo.dev/` followed by
  // `extra.eas.projectId` below — so the two have to be kept in step by hand.
  updates: {
    url: "https://u.expo.dev/40e934e5-f375-4c9d-a65d-de5f48d4ae49",
    // Do not hold the splash screen waiting on the network. The app launches
    // with the bundle it already has, a newer one downloads in the background,
    // and it takes effect on the *next* cold start — so a change lands on the
    // second launch after it is published, never the first.
    fallbackToCacheTimeout: 0,
  },
  // The compatibility boundary between a JS bundle and a binary. Keyed to
  // `version` from package.json because a store release bumps it anyway, and
  // because buildNumber/versionCode belong to EAS and must not be written here
  // (.claude/rules/release.md). The consequence is the trap: after
  // `npm version`, an update targets a runtime version no phone is running
  // yet, and publishes successfully to nobody.
  runtimeVersion: { policy: "appVersion" },
  ios: {
    bundleIdentifier: BUNDLE_ID,
    supportsTablet: false,
    // iOS 18 renders three variants of every icon. Left to itself it derives
    // the dark and tinted ones from `icon`, which is a white tile — a white
    // slab in a dark dock, and a solid block of the user's tint. These give it
    // the mark on a dark ground and a greyscale version to tint instead.
    icon: {
      light: "./assets/images/icon.png",
      dark: "./assets/images/ios-icon-dark.png",
      tinted: "./assets/images/ios-icon-tinted.png",
    },
    infoPlist: {
      CFBundleDisplayName: DISPLAY_NAME,
      ITSAppUsesNonExemptEncryption: false,
      NSPhotoLibraryUsageDescription: PHOTO_LIBRARY_PERMISSION,
      NSLocationWhenInUseUsageDescription: LOCATION_WHEN_IN_USE_PERMISSION,
    },
  },
  android: {
    package: BUNDLE_ID,
    adaptiveIcon: {
      // Only a fallback for the rare case `backgroundImage` fails to
      // resolve — the gradient PNG is what actually paints. Matches the
      // brand accent rather than the old white tile.
      backgroundColor: "#E85D00",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    // Firebase config, without which getExpoPushTokenAsync throws and the
    // device never registers for push. Expo Go bundles its own, which is why
    // Android push appeared to work there and never did in an EAS build. EAS
    // provides it as a file env var; a local build reads it from the root.
    googleServicesFile:
      process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json",
    config: {
      googleMaps: {
        apiKey: GOOGLE_MAPS_API_KEY,
      },
    },
    edgeToEdgeEnabled: true,
    predictiveBackGestureEnabled: false,
  },
  web: {
    output: "static",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    withAndroidDisplayName,
    withAndroidR8,
    withAndroidR8KeepRules,
    "expo-router",
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 200,
        resizeMode: "contain",
        // The mark is orange, so the splash cannot be — it used to be, back
        // when the artwork was white on orange. Same pair as the client app.
        backgroundColor: "#FFFFFF",
        dark: { backgroundColor: "#0F1117" },
      },
    ],
    "expo-font",
    "expo-web-browser",
    "expo-secure-store",
    "expo-image",
    "expo-localization",
    "expo-status-bar",
    "@react-native-community/datetimepicker",
    [
      "expo-image-picker",
      {
        photosPermission: PHOTO_LIBRARY_PERMISSION,
        cameraPermission: false,
        microphonePermission: false,
      },
    ],
    [
      "expo-location",
      {
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        locationWhenInUsePermission: LOCATION_WHEN_IN_USE_PERMISSION,
      },
    ],
    [
      "expo-notifications",
      {
        // Android masks this to its alpha channel and tints it, so it has to be
        // a white-on-transparent silhouette; the full-colour icon.png rendered
        // as a solid white square in the status bar.
        icon: "./assets/images/notification-icon.png",
        color: "#ffffff",
        iosDisplayInForeground: true,
      },
    ],
    [
      "@sentry/react-native/expo",
      {
        // Must match the org/project slugs created at sentry.io. Sourcemap
        // upload only runs on builds where SENTRY_AUTH_TOKEN is set.
        organization: "profik",
        project: "profik-contractor",
        // Uploads the R8 mapping file, so obfuscated Java/Kotlin frames in
        // Sentry read as real class names. Every release build tries the
        // upload, token or not; SENTRY_ALLOW_FAILURE in eas.json is what keeps
        // a failed one from failing the build, and SENTRY_DISABLE_AUTO_UPLOAD
        // skips it on a local release build.
        experimental_android: {
          enableAndroidGradlePlugin: true,
          autoUploadProguardMapping: true,
          includeProguardMapping: true,
          uploadNativeSymbols: false,
          autoUploadNativeSymbols: false,
          includeNativeSources: false,
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    // Off deliberately: Tamagui distributes the active theme by subscription
    // rather than context, and the compiler's automatic memoization froze
    // leaf nodes with stale colours when the user switched appearance (same
    // bug class as the missing <Theme name={mode}> wrapper in app/_layout.tsx
    // — see .claude/rules/components.md). The sibling client app hit this
    // first and turned it off; mirroring that here.
    reactCompiler: false,
  },
  extra: {
    router: {},
    eas: {
      projectId: "40e934e5-f375-4c9d-a65d-de5f48d4ae49",
    },
  },
  owner: "sabbaka",
};

export default config;
