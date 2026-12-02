import { useGetAppConfigQuery } from "@/src/api/profikApi";
import {
  inAppPurchasesAvailable,
  platformStore,
  sellingStore,
  type PurchaseStore,
} from "../purchases";

/**
 * The store the Balance screen sells credits through, or null for the Stripe
 * top-up — `sellingStore`, fed with the backend's switch.
 *
 * Only an Android build that could sell through Play asks the backend at all:
 * iOS does not depend on the answer, and a build without the Android key
 * could not act on it. While the answer is on its way, and if it never comes,
 * Android shows the Stripe form.
 */
export function useSellingStore(): PurchaseStore | null {
  const asks = platformStore() === "google_play" && inAppPurchasesAvailable();
  const { data } = useGetAppConfigQuery(undefined, { skip: !asks });
  return sellingStore(data?.proAndroidPlayBilling === true);
}
