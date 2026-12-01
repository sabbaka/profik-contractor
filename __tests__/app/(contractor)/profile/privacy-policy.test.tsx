import { renderWithProviders } from "@/src/test-utils/renderWithProviders";
import { screen } from "@testing-library/react-native";
import React from "react";
import PrivacyPolicyScreen from "@/app/(contractor)/profile/privacy-policy";

describe("privacy policy summary", () => {
  // Credits are bought through Stripe on Android and through the App Store on
  // iPhone, where RevenueCat checks each purchase. The list of processors named
  // Stripe alone, and Apple only for maps; the published policy names all three.
  it("names who processes payments on each platform", async () => {
    await renderWithProviders(<PrivacyPolicyScreen />);

    const sharing = screen.getByText(/Stripe \(card payments on Android\)/);
    expect(sharing).toHaveTextContent(/Apple \(App Store payments on iPhone/);
    expect(sharing).toHaveTextContent(
      /RevenueCat \(verifying App Store purchases\)/,
    );
  });

  // Location is read only when the distance filter is switched on, to filter
  // the feed. The summary promised a position on the map and a distance to
  // each job, neither of which the app shows.
  it("says what the device location is really used for", async () => {
    await renderWithProviders(<PrivacyPolicyScreen />);

    expect(screen.queryByText(/how far each job is/i)).toBeNull();
    expect(
      screen.getByText(/only when you turn on the distance filter/i),
    ).toBeTruthy();
  });

  // Written against the policy published on 1 December 2026, which names the
  // SMS and e-mail providers and the team's admin tool, and says what is left
  // behind once an account is deleted.
  it("follows the policy edition of 1 December 2026", async () => {
    await renderWithProviders(<PrivacyPolicyScreen />);

    const sharing = screen.getByText(/Stripe \(card payments on Android\)/);
    expect(sharing).toHaveTextContent(/Twilio \(SMS/);
    expect(sharing).toHaveTextContent(/Resend \(/);
    expect(sharing).toHaveTextContent(/Retool \(/);
    expect(screen.getByText(/one-way fingerprint/i)).toBeTruthy();
    expect(screen.getByText(/1 December 2026/)).toBeTruthy();
  });
});
