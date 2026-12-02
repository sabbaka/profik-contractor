import { logError } from "@/src/utils/logger";
import { Platform } from "react-native";
import type PurchasesSdk from "react-native-purchases";
import type { PURCHASES_ERROR_CODE as PurchasesErrorCode } from "react-native-purchases";

type Sdk = {
  default: typeof PurchasesSdk;
  PURCHASES_ERROR_CODE: typeof PurchasesErrorCode;
};

/** A store that sells credit packs, named as the backend's ledger names it. */
export type PurchaseStore = "app_store" | "google_play";

/**
 * The store this platform's build would sell through: the App Store on iOS,
 * Google Play on Android, none anywhere else. A function, not a constant, so
 * a test can stand on either platform.
 */
export function platformStore(): PurchaseStore | null {
  if (Platform.OS === "ios") return "app_store";
  if (Platform.OS === "android") return "google_play";
  return null;
}

/**
 * The public RevenueCat SDK key of this platform's app — RevenueCat issues one
 * per store, `appl_…` and `goog_…`.
 *
 * `EXPO_PUBLIC_*` is inlined at build time, so on EAS each has to be set as an
 * environment variable of the same name. Without the iOS one, buying credits
 * is unavailable and the Balance screen says so — iOS never falls back to
 * Stripe, which App Review guideline 3.1.1 does not allow for credits. Without
 * the Android one, Android keeps its Stripe top-up — see `sellingStore`.
 *
 * Read on every call rather than once at module load, so a test can set it.
 */
export function revenueCatKey(): string {
  const store = platformStore();
  const key =
    store === "app_store"
      ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY
      : store === "google_play"
        ? process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY
        : undefined;
  return (key ?? "").trim();
}

/** True when this build can sell credits through its platform's store at all. */
export function inAppPurchasesAvailable(): boolean {
  return platformStore() !== null && revenueCatKey() !== "";
}

/**
 * The store credits are sold through right now, or null for the Stripe top-up.
 *
 * iOS is the App Store, always. Android moves to Google Play Billing — which
 * Play's Payments policy asks for, as App Review does of iOS — only once both
 * halves are there: a build that carries the Android key, and the backend's
 * `proAndroidPlayBilling` switch (`GET /app-config`), which is turned on when
 * the Play products are live. Until then, whenever the switch cannot be read,
 * and if the SDK failed to start, Android keeps the Stripe form: off is the
 * side that still sells.
 */
export function sellingStore(playBillingOn: boolean): PurchaseStore | null {
  const store = platformStore();
  if (store === "app_store") return store;
  if (
    store === "google_play" &&
    playBillingOn &&
    inAppPurchasesAvailable() &&
    !configureFailed
  ) {
    return store;
  }
  return null;
}

let configured = false;
/**
 * The SDK refused to start in this launch. iOS has nothing to fall back to and
 * says buying is unavailable; Android falls back to the Stripe form rather
 * than show packs nobody can buy — see `sellingStore`.
 */
let configureFailed = false;

/**
 * The SDK, loaded on first use rather than imported.
 *
 * A build without a key never evaluates the module; and the package ships
 * untranspiled ESM that jest cannot parse, so every test
 * whose import graph reaches sign-in or sign-out would otherwise need a mock
 * of a store it never touches. Tests of the purchase flow mock the package.
 */
export function purchasesSdk(): Sdk {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("react-native-purchases") as Sdk;
}

/**
 * Configures RevenueCat once, at launch. A no-op without a key for this
 * platform — which is every Android build made before Play Billing.
 * Anonymous until `identifyPurchaser` runs — and purchases are only offered
 * to a signed-in contractor, so none is ever made under an anonymous id.
 */
export function configurePurchases(): void {
  if (configured || !inAppPurchasesAvailable()) return;
  try {
    purchasesSdk().default.configure({ apiKey: revenueCatKey() });
    configured = true;
  } catch (error) {
    configureFailed = true;
    logError(error, "purchases:configure");
  }
}

/** Test seam: forget what this launch has started, as a relaunch would. */
export function resetPurchasesForTests(): void {
  configured = false;
  configureFailed = false;
}

/** True once `configurePurchases` has succeeded. */
export function purchasesConfigured(): boolean {
  return configured;
}

/**
 * Ties RevenueCat's customer to the Profik user id, which is what the
 * webhook hands the backend to know whose balance to credit. Safe to call
 * repeatedly with the same id — the SDK does nothing when it already matches.
 *
 * Throws, unlike the other two: a purchase must not go ahead under an
 * identity that failed to switch. Identity changes outside a purchase go
 * through `identifyPurchaser`, which logs instead.
 */
export async function logInPurchaser(userId: string): Promise<void> {
  if (!configured) return;
  await purchasesSdk().default.logIn(userId);
}

/** `logInPurchaser` for sign-in and launch, where a failure is only logged. */
export function identifyPurchaser(userId: string): void {
  logInPurchaser(userId).catch((error: unknown) => {
    logError(error, "purchases:logIn");
  });
}

/**
 * Drops the identity on sign-out, beside `resetAnalytics`. Logging out an
 * already anonymous customer is an error in the SDK and nothing to report.
 */
export async function resetPurchaser(): Promise<void> {
  if (!configured) return;
  const sdk = purchasesSdk();
  try {
    await sdk.default.logOut();
  } catch (error) {
    if (
      (error as { code?: unknown } | null)?.code ===
      sdk.PURCHASES_ERROR_CODE.LOG_OUT_ANONYMOUS_USER_ERROR
    ) {
      return;
    }
    logError(error, "purchases:logOut");
  }
}
