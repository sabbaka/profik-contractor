import { CreditPacksCard } from "@/src/components/balance/CreditPacksCard";
import { FormInput } from "@/src/components/form";
import {
  ActivityIndicator,
  Button,
  Snackbar,
  Text,
} from "@/src/components/ui/ui";
import { useTopupForm } from "@/src/features/balance/forms";
import {
  useSellingStore,
  type CreditPurchaseResult,
} from "@/src/features/balance/hooks";
import { useThemeColors } from "@/src/theme";
import { track } from "@/src/utils/analytics";
import { formatCredits } from "@/src/utils/currency";
import {
  ChevronLeft,
  ChevronRight,
  History,
  ShieldCheck,
  WalletCards,
} from "@tamagui/lucide-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScreen } from "@/src/components/ui/KeyboardAwareScreen";
import { PROFIK_GRADIENT } from "@/tamagui.config";
import { XStack, YStack } from "tamagui";

export default function BalanceRoute() {
  const { t } = useTranslation();
  const sellingStore = useSellingStore();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  // Only two of the spec's three values are ever actually navigated with —
  // see the two call sites of `router.push("/(contractor)/balance", ...)`.
  // A deep link or any other route with no param falls back to "manual".
  const { entryPoint } = useLocalSearchParams<{
    entryPoint?: "profile" | "insufficient_balance";
  }>();
  const [snackbarVisible, setSnackbarVisible] = useState(false);
  const [snackbarMsg, setSnackbarMsg] = useState("");
  const { form, isLoading, balance, isBalanceLoading, refetchBalance, submit } =
    useTopupForm({
      onSuccess: (updated, next) => {
        if (updated && next !== undefined) {
          setSnackbarMsg(
            t("balance.updatedTo", { amount: formatCredits(next, t) }),
          );
          setSnackbarVisible(true);
        }
      },
    });

  const onPurchased = (result: CreditPurchaseResult) => {
    if (result.status !== "completed") return;
    // The store has taken the money, but the webhook may still be on its way;
    // say so rather than show a balance that has not moved yet.
    setSnackbarMsg(
      result.balanceUpdated
        ? t("balance.updatedTo", {
            amount: formatCredits(result.newBalance, t),
          })
        : t("balance.iap.processing"),
    );
    setSnackbarVisible(true);
  };

  const viewedReported = useRef(false);
  useEffect(() => {
    if (balance === undefined || viewedReported.current) return;
    viewedReported.current = true;
    track("balance_topup_screen_viewed", {
      balance_kc: balance,
      entry_point: entryPoint ?? "manual",
    });
  }, [balance, entryPoint]);

  if (isBalanceLoading) {
    return (
      <YStack
        flex={1}
        alignItems="center"
        justifyContent="center"
        backgroundColor={colors.bgSecondary}
        gap={12}
      >
        <ActivityIndicator color={colors.accent} />
        <Text variant="bodySm">{t("balance.loading")}</Text>
      </YStack>
    );
  }

  if (balance === undefined) {
    return (
      <YStack
        flex={1}
        alignItems="center"
        justifyContent="center"
        backgroundColor={colors.bgSecondary}
        gap={12}
      >
        <Text variant="h4">{t("balance.loadFailed")}</Text>
        <Button
          variant="secondary"
          size="md"
          fullWidth={false}
          onPress={refetchBalance}
        >
          {t("common.retry")}
        </Button>
      </YStack>
    );
  }

  return (
    <YStack
      flex={1}
      backgroundColor={colors.bgSecondary}
      paddingTop={insets.top}
    >
      <XStack
        height={48}
        paddingHorizontal={16}
        alignItems="center"
        justifyContent="space-between"
      >
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <XStack alignItems="center" gap={2}>
            <ChevronLeft size={25} color={colors.textPrimary} />
            <Text style={{ color: colors.textPrimary, fontSize: 16 }}>
              {t("common.back")}
            </Text>
          </XStack>
        </Pressable>
        <Text variant="h5">{t("balance.title")}</Text>
        <XStack width={58} />
      </XStack>
      <KeyboardAwareScreen
        contentContainerStyle={{ padding: 20, paddingBottom: 32, gap: 18 }}
      >
        <YStack borderRadius={24} overflow="hidden" padding={22} gap={14}>
          <LinearGradient
            colors={PROFIK_GRADIENT.accent}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <XStack
            position="relative"
            zIndex={1}
            alignItems="center"
            justifyContent="space-between"
          >
            <Text
              style={{
                color: "rgba(255,255,255,0.82)",
                fontFamily: "Inter_600SemiBold",
                fontSize: 12,
                letterSpacing: 0.5,
              }}
            >
              {t("balance.available")}
            </Text>
            <WalletCards size={23} color="#FFFFFF" />
          </XStack>
          <Text
            position="relative"
            zIndex={1}
            style={{
              color: "#FFFFFF",
              fontFamily: "InterTight_700Bold",
              fontSize: 32,
              lineHeight: 38,
            }}
          >
            {formatCredits(balance, t)}
          </Text>
          <Text
            position="relative"
            zIndex={1}
            style={{
              color: "rgba(255,255,255,0.82)",
              fontFamily: "Inter_400Regular",
              fontSize: 13,
            }}
          >
            {t("balance.usedFor")}
          </Text>
        </YStack>
        <Pressable
          onPress={() => router.push("/(contractor)/balance/history" as any)}
          hitSlop={4}
        >
          <XStack
            padding={16}
            borderRadius={16}
            backgroundColor={colors.bgCard}
            borderWidth={1}
            borderColor={colors.borderSubtle}
            alignItems="center"
            gap={12}
          >
            <YStack
              width={36}
              height={36}
              borderRadius={12}
              alignItems="center"
              justifyContent="center"
              backgroundColor={colors.accentLight}
            >
              <History size={18} color={colors.accent} />
            </YStack>
            <Text variant="bodyStrong" flex={1}>
              {t("balance.history.title")}
            </Text>
            <ChevronRight size={18} color={colors.textMuted} />
          </XStack>
        </Pressable>
        {/* Where a store sells the credits — iOS always (App Review guideline
            3.1.1), Android once Play Billing is switched on — the packs are
            the only way to pay and the Stripe form is never shown. */}
        {sellingStore ? (
          <CreditPacksCard onPurchased={onPurchased} />
        ) : (
          <YStack
            padding={20}
            borderRadius={20}
            backgroundColor={colors.bgCard}
            borderWidth={1}
            borderColor={colors.borderSubtle}
            gap={16}
          >
            <YStack gap={4}>
              <Text variant="h4">{t("balance.addFunds")}</Text>
              <Text variant="bodySm">{t("balance.amountBody")}</Text>
              {/* The field asks for crowns because Stripe charges crowns, while
                  the balance above it counts credits. Without the rate between
                  them the two numbers look like a discrepancy. */}
              <Text variant="caption">{t("balance.rateNote")}</Text>
            </YStack>
            <FormInput
              flex={0}
              control={form.control}
              name="amount"
              placeholder={t("balance.amountPlaceholder")}
              keyboardType="numeric"
            />
            <Button loading={isLoading} onPress={submit}>
              {t("balance.continuePayment")}
            </Button>
            <XStack alignItems="flex-start" gap={8}>
              <ShieldCheck size={16} color={colors.success} />
              <Text variant="caption" flex={1}>
                {t("balance.secureBody")}
              </Text>
            </XStack>
          </YStack>
        )}
      </KeyboardAwareScreen>
      <Snackbar
        visible={snackbarVisible}
        onDismiss={() => setSnackbarVisible(false)}
      >
        {snackbarMsg}
      </Snackbar>
    </YStack>
  );
}
