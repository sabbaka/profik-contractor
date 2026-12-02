import { Platform } from "react-native";
import {
  configurePurchases,
  inAppPurchasesAvailable,
  platformStore,
  purchasesConfigured,
  resetPurchasesForTests,
  revenueCatKey,
  sellingStore,
} from "./purchases";

const mockConfigure = jest.fn();

// The real package ships ESM jest cannot parse, and its native module does not
// exist here.
jest.mock("react-native-purchases", () => ({
  __esModule: true,
  default: { configure: (options: unknown) => mockConfigure(options) },
  PURCHASES_ERROR_CODE: {},
}));

jest.mock("@/src/utils/logger", () => ({ logError: jest.fn() }));

const onPlatform = (os: typeof Platform.OS) =>
  jest.replaceProperty(Platform, "OS", os);

beforeEach(() => {
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = "appl_test";
  process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY = "goog_test";
});

afterEach(() => {
  jest.restoreAllMocks();
  delete process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
  delete process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
});

describe("which store a build sells credits through", () => {
  it("is the App Store on iOS whatever the server says", () => {
    onPlatform("ios");

    expect(platformStore()).toBe("app_store");
    expect(revenueCatKey()).toBe("appl_test");
    // App Review guideline 3.1.1: iOS never falls back to Stripe, not even in
    // a build without a key — it says buying is unavailable instead.
    expect(sellingStore(false)).toBe("app_store");
    delete process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;
    expect(sellingStore(false)).toBe("app_store");
    expect(inAppPurchasesAvailable()).toBe(false);
  });

  it("stays on Stripe on Android until the server switches Play Billing on", () => {
    onPlatform("android");

    expect(platformStore()).toBe("google_play");
    expect(revenueCatKey()).toBe("goog_test");
    expect(sellingStore(false)).toBeNull();
    expect(sellingStore(true)).toBe("google_play");
  });

  // A build made before the Android key existed has nothing to sell through
  // Play with. Off has to stay the working side: the Stripe form.
  it("stays on Stripe on Android without a key even when the switch is on", () => {
    onPlatform("android");
    delete process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;

    expect(inAppPurchasesAvailable()).toBe(false);
    expect(sellingStore(true)).toBeNull();
  });

  it("sells through no store anywhere else", () => {
    onPlatform("web");

    expect(platformStore()).toBeNull();
    expect(revenueCatKey()).toBe("");
    expect(sellingStore(true)).toBeNull();
  });
});

/**
 * `configured` lives for the life of the module, as it does for one launch of
 * the app; each case here starts from a fresh launch.
 */
describe("starting the store SDK at launch", () => {
  beforeEach(() => {
    resetPurchasesForTests();
    mockConfigure.mockReset();
  });

  it("starts it on Android with the Android key", () => {
    onPlatform("android");

    configurePurchases();

    expect(mockConfigure).toHaveBeenCalledWith({ apiKey: "goog_test" });
    expect(purchasesConfigured()).toBe(true);
    expect(sellingStore(true)).toBe("google_play");
  });

  it("does not load it in an Android build without a key", () => {
    onPlatform("android");
    delete process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;

    configurePurchases();

    expect(mockConfigure).not.toHaveBeenCalled();
  });

  // Packs nobody can buy, and no Stripe form either, would leave Android with
  // no way to pay at all.
  it("puts Android back on Stripe when the SDK fails to start", () => {
    onPlatform("android");
    mockConfigure.mockImplementation(() => {
      throw new Error("billing unavailable");
    });

    configurePurchases();

    expect(purchasesConfigured()).toBe(false);
    expect(sellingStore(true)).toBeNull();
  });
});
