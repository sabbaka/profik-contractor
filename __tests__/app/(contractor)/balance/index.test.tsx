import type { MeResponse } from "@/src/api/profikApi";
import { apiCalls, mockApi } from "@/src/test-utils/mockApi";
import { renderWithProviders } from "@/src/test-utils/renderWithProviders";
import { screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { Platform } from "react-native";
import BalanceRoute from "@/app/(contractor)/balance";

const mockPurchases = {
  configure: jest.fn(),
  getOfferings: jest.fn(),
  logIn: jest.fn(),
  logOut: jest.fn(),
  purchasePackage: jest.fn(),
};

// The real package ships ESM jest cannot parse, and its native module does not
// exist here.
jest.mock("react-native-purchases", () => ({
  __esModule: true,
  default: mockPurchases,
  PURCHASES_ERROR_CODE: {},
}));

const ME: MeResponse = {
  id: "pro-1",
  email: null,
  role: "contractor",
  name: "Jana Nováková",
  phone: "+420777000111",
  balance: 495,
};

const pack = (productId: string, price: number) => ({
  identifier: `$rc_${productId}`,
  product: { identifier: productId, price, priceString: `${price} Kč` },
});

const appConfig = (proAndroidPlayBilling: boolean) => ({
  proAppStoreLive: true,
  proAndroidPlayBilling,
  minSupportedVersion: {
    client: { ios: null, android: null },
    contractor: { ios: null, android: null },
  },
});

/**
 * Which way to pay the Balance screen offers on Android. Play's Payments
 * policy allows one at a time: once the store sells the credits, the Stripe
 * form must be gone, not sitting beside the packs.
 */
describe("balance on Android", () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, "OS", "android");
    process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY = "goog_test";
    mockPurchases.getOfferings.mockResolvedValue({
      current: null,
      all: {
        credits: {
          availablePackages: [pack("profik.credits.99", 99)],
        },
      },
    });
  });

  afterEach(() => {
    delete process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
    jest.restoreAllMocks();
  });

  /** The Stripe form is the first render too; wait for the answer itself. */
  const configAnswered = async (api: jest.SpyInstance) => {
    await waitFor(async () =>
      expect(
        (await apiCalls(api)).some((call) => call.url.includes("/app-config")),
      ).toBe(true),
    );
    // One more turn, for the answer to reach the screen.
    await waitFor(() => expect(true).toBe(true));
  };

  it("keeps the Stripe top-up while the backend has not switched Play Billing on", async () => {
    const api = mockApi({
      "GET /auth/me": { body: ME },
      "GET /app-config": { body: appConfig(false) },
    });
    await renderWithProviders(<BalanceRoute />, { authed: true });
    await configAnswered(api);

    expect(await screen.findByPlaceholderText("Amount in CZK")).toBeTruthy();
    expect(screen.queryByText(/Google Play account/)).toBeNull();
    expect(mockPurchases.getOfferings).not.toHaveBeenCalled();
  });

  it("sells the packs through Google Play, and nothing else, once it is switched on", async () => {
    mockApi({
      "GET /auth/me": { body: ME },
      "GET /app-config": { body: appConfig(true) },
    });
    await renderWithProviders(<BalanceRoute />, { authed: true });

    expect(
      await screen.findByText(
        "Choose a credit pack. Payment goes through your Google Play account.",
      ),
    ).toBeTruthy();
    expect(await screen.findByText("99 Kč")).toBeTruthy();
    expect(
      screen.getByText(
        "Google handles the payment — Profik never sees your card details.",
      ),
    ).toBeTruthy();
    expect(screen.queryByPlaceholderText("Amount in CZK")).toBeNull();
  });

  // A backend from before the switch, or one that cannot be reached, says
  // nothing about it. That has to read as "off".
  it("keeps the Stripe top-up when the backend does not mention the switch", async () => {
    const api = mockApi({
      "GET /auth/me": { body: ME },
      "GET /app-config": { body: { proAppStoreLive: true } },
    });
    await renderWithProviders(<BalanceRoute />, { authed: true });
    await configAnswered(api);

    expect(await screen.findByPlaceholderText("Amount in CZK")).toBeTruthy();
    expect(screen.queryByText(/Google Play account/)).toBeNull();
  });

  it("keeps the Stripe top-up in a build without the Android key, whatever the switch says", async () => {
    delete process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY;
    // No route for /app-config: a request for it would fail this test, so
    // the screen does not even ask.
    mockApi({ "GET /auth/me": { body: ME } });
    await renderWithProviders(<BalanceRoute />, { authed: true });

    expect(await screen.findByPlaceholderText("Amount in CZK")).toBeTruthy();
  });
});
