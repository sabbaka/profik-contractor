import {
  useGetOfferMessagesQuery,
  useMarkConversationReadMutation,
  useMeQuery,
  useSendOfferMessageMutation,
} from "@/src/api/profikApi";
import { Snackbar, Text } from "@/src/components/ui/ui";
import { OptionSheet } from "@/src/components/ui/OptionSheet";
import { ReportSheet } from "@/src/components/moderation/ReportSheet";
import { useBlockUser, useReportFlow } from "@/src/features/moderation/hooks";
import { useThemeColors } from "@/src/theme";
import { OfferStatusPill } from "@/src/components/jobs/OfferStatusPill";
import { formatCzk } from "@/src/utils/currency";
import type {
  JobStatus,
  OfferStatus,
  PropertyType,
  ServiceType,
} from "@/src/api/types";
import { formatWorkName } from "@/src/utils/jobWorkName";
import {
  BriefcaseBusiness,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  MoreHorizontal,
  Send,
} from "@tamagui/lucide-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { clearActiveChat, setActiveChat } from "@/src/features/notifications";
import { isConversationClosed } from "@/src/utils/conversationClosed";
import { track } from "@/src/utils/analytics";
import { serverErrorCode } from "@/src/features/auth/types";
import { AppFeedbackSheet } from "@/src/components/feedback";
import {
  maybeRequestStoreReview,
  useAppFeedbackPrompt,
} from "@/src/features/feedback";
import { logError } from "@/src/utils/logger";
import { PROFIK_GRADIENT } from "@/tamagui.config";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  TextInput,
} from "react-native";
import {
  KeyboardAvoidingView,
  useKeyboardState,
} from "react-native-keyboard-controller";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Spinner, XStack, YStack } from "tamagui";

export default function OfferChatRoute() {
  const { t } = useTranslation();
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const isKeyboardVisible = useKeyboardState((state) => state.isVisible);
  // Job context travels in the route params — see `buildOfferChatRoute`. A
  // deep link carries only `offerId`, so every field below is optional.
  const {
    offerId,
    jobId,
    jobTitle,
    serviceType,
    propertyType,
    offerPrice,
    offerStatus,
    jobStatus,
    clientName,
    clientId,
  } = useLocalSearchParams<{
    offerId: string;
    jobId?: string;
    jobTitle?: string;
    serviceType?: ServiceType;
    propertyType?: PropertyType;
    offerPrice?: string;
    offerStatus?: OfferStatus;
    jobStatus?: JobStatus;
    clientName?: string;
    clientId?: string;
  }>();

  // Composed here rather than at the navigation site: a label resolved there
  // would keep the old language after the reader switches it.
  const workName =
    jobTitle || serviceType
      ? formatWorkName({ title: jobTitle, serviceType, propertyType }, t)
      : undefined;
  const { data: me } = useMeQuery();

  // Marks this offer's chat as "on screen" for the push notification handler
  // (`usePushNotifications.ts`'s `isChatOnScreen`) — a message for this exact
  // chat is delivered silently instead of banging out a banner for something
  // already visible. Also gates the fallback poll below to this screen's own
  // focus, since a native-stack screen can stay mounted underneath whatever
  // gets pushed on top of it.
  const [isScreenFocused, setIsScreenFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (!offerId) return;
      setIsScreenFocused(true);
      setActiveChat(offerId);
      return () => {
        setIsScreenFocused(false);
        clearActiveChat(offerId);
      };
    }, [offerId]),
  );

  // App-review prompts — not job or client reviews, those live on JobDetail.
  // `offerStatus`/`jobStatus` are the snapshot the caller navigated here
  // with (see buildOfferChatRoute), the same one OfferStatusPill below
  // renders from, not a live subscription.
  //
  // The job-completed check runs first: a completed job's offer is always
  // also "accepted" (completion implies it), so checking offer-accepted
  // first would keep re-triggering the survey branch forever and the store
  // prompt would never get a turn. This keeps the two mutually exclusive per
  // visit — both are idempotent internally (their own storage flag no-ops a
  // repeat call), so nothing is lost by preferring the later milestone.
  const {
    isOpen: feedbackOpen,
    requestPrompt,
    closePrompt,
  } = useAppFeedbackPrompt();
  useEffect(() => {
    if (jobStatus === "completed") {
      void maybeRequestStoreReview();
      return;
    }
    if (offerStatus === "accepted") {
      void requestPrompt();
    }
  }, [offerStatus, jobStatus, requestPrompt]);

  const { data: messages, isLoading } = useGetOfferMessagesQuery(offerId, {
    skip: !offerId,
    refetchOnMountOrArgChange: true,
    refetchOnFocus: true,
    // A push notification invalidates this chat's cache entry the moment a
    // message is sent — see useNotificationInvalidation in
    // usePushNotifications.ts — but push delivery isn't proven reliable
    // enough yet to be the only guarantee, so this stays as a slower,
    // focus-scoped fallback: only while this exact screen is the one on
    // screen, not from underneath whatever got pushed on top of it.
    pollingInterval: isScreenFocused ? 10000 : 0,
    skipPollingIfUnfocused: true,
  });
  // The API returns oldest-first; the list is inverted, so feed it newest-first.
  const orderedMessages = useMemo(
    () => (messages ? [...messages].reverse() : []),
    [messages],
  );
  const [content, setContent] = useState("");
  const [sendMessage, { isLoading: isSending }] = useSendOfferMessageMutation();
  const [markConversationRead] = useMarkConversationReadMutation();

  // Reading the chat is what clears its unread count, so the cursor moves on
  // open and again on every message that arrives while it is open. Keyed on
  // the newest message id so a re-render does not re-post the same cursor —
  // the endpoint is idempotent, but the request is not free.
  const newestMessageId = messages?.length
    ? messages[messages.length - 1].id
    : undefined;
  const lastMarkedId = useRef<string | null>(null);
  useEffect(() => {
    if (!offerId || !newestMessageId) return;
    if (lastMarkedId.current === newestMessageId) return;
    lastMarkedId.current = newestMessageId;
    markConversationRead({ offerId, lastReadMessageId: newestMessageId })
      .unwrap()
      .catch(logError);
  }, [offerId, newestMessageId, markConversationRead]);

  /**
   * Set when the server refuses a message because the conversation is over,
   * or because one of the two blocked the other.
   *
   * A chat reached from a push carries only an offer id, so the statuses below
   * can both be undefined and the screen cannot know. The refusal is what it
   * learns from, and it only ever moves one way — a closed conversation does
   * not reopen while the screen is up.
   */
  const [refusal, setRefusal] = useState<"closed" | "blocked" | null>(null);
  const blocked = refusal === "blocked";
  const closed =
    refusal === "closed" || isConversationClosed(offerStatus, jobStatus);

  const handleSend = useCallback(async () => {
    if (!offerId || !content.trim()) return;
    try {
      await sendMessage({ offerId, content: content.trim() }).unwrap();
      track("chat_message_sent");
      setContent("");
    } catch (err) {
      logError(err);
      const code = serverErrorCode(err);
      if (code === "offer.conversationClosed") {
        setRefusal("closed");
        Alert.alert(t("chat.notSentTitle"), t("chat.closedBody"));
        return;
      }
      // Neutral on purpose, like the server's own message: whoever blocked
      // whom, neither side is told.
      if (code === "offer.messageBlocked") {
        setRefusal("blocked");
        Alert.alert(t("chat.notSentTitle"), t("chat.blockedBody"));
        return;
      }
      // A banned word: the text stays in the field so it can be reworded.
      if (code === "content.notAllowed") {
        Alert.alert(t("chat.notSentTitle"), t("errors.content.notAllowed"));
        return;
      }
      Alert.alert(t("chat.notSentTitle"), t("chat.notSentBody"));
    }
  }, [offerId, content, sendMessage, t]);

  // Who the chat is with, for reporting and blocking. In-app navigation hands
  // it over; a deep link carries only the offer id, and then the client's own
  // messages say who they are — a chat opened from a push always has one.
  const counterpartId =
    clientId ||
    (me?.id
      ? messages?.find((message) => message.senderId !== me.id)?.senderId
      : undefined);
  const counterpartName = clientName?.trim() || t("messages.unnamedClient");

  const report = useReportFlow();
  const { confirmBlock } = useBlockUser();
  const [actionsOpen, setActionsOpen] = useState(false);
  const [messageToReport, setMessageToReport] = useState<string | null>(null);
  const chatActions = useMemo(
    () => [
      { value: "report" as const, label: t("report.action.user") },
      { value: "block" as const, label: t("block.action") },
    ],
    [t],
  );
  const messageActions = useMemo(
    () => [{ value: "report" as const, label: t("report.action.message") }],
    [t],
  );

  const handleChatAction = useCallback(
    (action: "report" | "block") => {
      if (!counterpartId) return;
      if (action === "report") {
        report.startReport({ type: "user", id: counterpartId });
        return;
      }
      // The conversation leaves this account's list once the block lands, so
      // there is nothing left to look at here. A push opens the chat on top of
      // the tabs, so there is always somewhere to go back to.
      confirmBlock({ id: counterpartId, name: clientName }, () =>
        router.back(),
      );
    },
    [counterpartId, clientName, report, confirmBlock],
  );

  if (!offerId)
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bgSecondary }}>
        <YStack flex={1} alignItems="center" justifyContent="center">
          <Text variant="bodySm">{t("chat.invalidOffer")}</Text>
        </YStack>
      </SafeAreaView>
    );

  return (
    // Top edge only: the bottom inset now belongs to the composer, which drops
    // it while the keyboard is up. Leaving it here too would count it twice.
    <SafeAreaView
      edges={["top"]}
      style={{ flex: 1, backgroundColor: colors.bgSecondary }}
    >
      <XStack
        height={50}
        paddingHorizontal={16}
        alignItems="center"
        justifyContent="space-between"
      >
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <XStack alignItems="center">
            <ChevronLeft size={25} color={colors.textPrimary} />
            <Text style={{ color: colors.textPrimary, fontSize: 16 }}>
              {t("common.back")}
            </Text>
          </XStack>
        </Pressable>
        {/* The client's real name when it travelled with the navigation
            (only the Messages list actually has it — see
            `buildOfferChatRoute`'s doc comment), a generic fallback
            otherwise. No subtitle: this used to read "OFFER CONVERSATION",
            which is exactly the word this screen no longer uses. */}
        <YStack alignItems="center">
          <Text variant="h5">{counterpartName}</Text>
        </YStack>
        {/* The slot that used to be an empty spacer keeping the name centred:
            same width, so the header does not shift when the button appears. */}
        <XStack width={58} justifyContent="flex-end">
          {counterpartId ? (
            <Pressable
              onPress={() => setActionsOpen(true)}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel={t("a11y.chatActions")}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
            >
              <MoreHorizontal size={24} color={colors.textPrimary} />
            </Pressable>
          ) : null}
        </XStack>
      </XStack>

      {workName ? (
        <Pressable
          onPress={
            jobId
              ? () =>
                  router.push({
                    pathname: "/(contractor)/jobs/[id]",
                    params: { id: jobId },
                  })
              : undefined
          }
          disabled={!jobId}
          accessibilityRole="button"
          accessibilityLabel={t("chat.openJob")}
          style={({ pressed }) => ({ opacity: pressed && jobId ? 0.85 : 1 })}
        >
          <XStack
            paddingHorizontal={16}
            paddingVertical={10}
            gap={10}
            alignItems="center"
            backgroundColor={colors.bgCard}
            borderBottomWidth={1}
            borderBottomColor={colors.borderSubtle}
          >
            <YStack
              width={34}
              height={34}
              borderRadius={10}
              backgroundColor={colors.accentLight}
              alignItems="center"
              justifyContent="center"
            >
              <BriefcaseBusiness size={16} color={colors.accent} />
            </YStack>
            <YStack flex={1} gap={3}>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.textPrimary,
                  fontFamily: "Inter_600SemiBold",
                  fontSize: 13,
                  lineHeight: 17,
                }}
              >
                {workName}
              </Text>
              {offerPrice || offerStatus ? (
                <XStack alignItems="center" gap={6}>
                  {offerPrice ? (
                    <Text
                      style={{
                        color: colors.accent,
                        fontFamily: "InterTight_700Bold",
                        fontSize: 11,
                        lineHeight: 15,
                      }}
                    >
                      {t("chat.yourOffer", {
                        price: formatCzk(Number(offerPrice)),
                      })}
                    </Text>
                  ) : null}
                  {offerStatus ? (
                    <OfferStatusPill
                      status={offerStatus}
                      jobStatus={jobStatus}
                      size="sm"
                    />
                  ) : null}
                </XStack>
              ) : null}
            </YStack>
            {jobId ? <ChevronRight size={16} color={colors.textMuted} /> : null}
          </XStack>
        </Pressable>
      ) : null}

      {/* Clients agreed on a day here and never pressed the button that books
          the PRO, so the job stayed open to everyone else. Only the PRO can
          nudge them, so the hint names the client's button. Shown only while
          the offer can still be chosen — a push opens the chat without the
          statuses, and then it says nothing rather than guess. A refusal
          learned while the chat is open wins over the snapshot. */}
      {offerStatus === "pending" &&
      jobStatus === "open" &&
      !closed &&
      !blocked ? (
        <YStack
          paddingHorizontal={16}
          paddingVertical={10}
          backgroundColor={colors.bgCard}
          borderBottomWidth={1}
          borderBottomColor={colors.borderSubtle}
        >
          <Text variant="caption" style={{ color: colors.textPrimary }}>
            {t("chat.chooseHint")}
          </Text>
        </YStack>
      ) : null}

      {/* Wraps the list and the composer, never the header or the job banner —
          `padding` shrinks what it wraps, so anything else inside would be
          squeezed off the top. "padding" on both platforms: this one rides the
          IME insets, so unlike RN's it works on Android under edge-to-edge,
          where the window is no longer resized. Shrinking the container is
          also what keeps the last message visible, which translating the
          composer alone would not. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        {isLoading && !messages ? (
          <YStack flex={1} alignItems="center" justifyContent="center">
            <Spinner color={colors.accent} />
          </YStack>
        ) : // `isLoading`, not `isFetching`: the latter goes true on every
        // refetch of the same cache entry, and this screen polls every ten
        // seconds while focused. Keyed to it, the empty state blinked out and
        // back on each poll — and again the moment the first message was sent,
        // since sending invalidates the tag rather than inserting optimistically.
        !messages?.length && !isLoading ? (
          <YStack
            flex={1}
            alignItems="center"
            justifyContent="center"
            gap={10}
            paddingHorizontal={20}
          >
            <YStack
              width={72}
              height={72}
              borderRadius={9999}
              backgroundColor={colors.accentLight}
              alignItems="center"
              justifyContent="center"
            >
              <MessageCircle size={29} color={colors.accent} />
            </YStack>
            <Text variant="h4">{t("chat.emptyTitle")}</Text>
            <Text variant="bodySm" textAlign="center">
              {t("chat.emptyBody")}
            </Text>
          </YStack>
        ) : (
          <FlatList
            // Inverted so the newest message sits at the bottom and the list
            // opens there without an imperative scroll.
            inverted
            data={orderedMessages}
            keyExtractor={(message: any) => message.id}
            contentContainerStyle={{
              paddingHorizontal: 20,
              paddingVertical: 18,
              gap: 8,
            }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            renderItem={({ item: message }: { item: any }) => {
              const mine = message.senderId === me?.id;
              // Only the client's messages can be reported — a long press,
              // the way messengers hide per-message actions. Screen readers
              // get the same action through the accessibility menu.
              const reportable = !mine && !!counterpartId;
              const bubble = (
                <YStack
                  borderRadius={19}
                  overflow="hidden"
                  paddingHorizontal={15}
                  paddingVertical={11}
                  backgroundColor={mine ? "transparent" : colors.bgCard}
                  borderWidth={mine ? 0 : 1}
                  borderColor={colors.borderSubtle}
                >
                  {mine ? (
                    <LinearGradient
                      colors={PROFIK_GRADIENT.accent}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={StyleSheet.absoluteFill}
                    />
                  ) : null}
                  <Text
                    style={{
                      color: mine ? "#FFFFFF" : colors.textPrimary,
                      fontFamily: "Inter_400Regular",
                      fontSize: 15,
                      lineHeight: 21,
                    }}
                  >
                    {message.content}
                  </Text>
                </YStack>
              );
              const place = {
                alignSelf: mine ? "flex-end" : "flex-start",
                maxWidth: "82%",
              } as const;
              // A Pressable only where there is something to press: one that
              // is merely disabled is still announced, as "dimmed", on every
              // one of the contractor's own messages.
              return reportable ? (
                <Pressable
                  onLongPress={() => setMessageToReport(message.id)}
                  accessibilityActions={[
                    { name: "longpress", label: t("report.action.message") },
                  ]}
                  onAccessibilityAction={() => setMessageToReport(message.id)}
                  style={place}
                >
                  {bubble}
                </Pressable>
              ) : (
                <YStack {...place}>{bubble}</YStack>
              );
            }}
          />
        )}

        {blocked ? (
          <YStack
            paddingHorizontal={16}
            paddingTop={12}
            paddingBottom={Math.max(insets.bottom, 12) + 4}
            backgroundColor={colors.bgPrimary}
            borderTopWidth={1}
            borderTopColor={colors.borderSubtle}
          >
            <Text variant="bodySm" textAlign="center">
              {t("chat.blockedBody")}
            </Text>
          </YStack>
        ) : closed ? (
          /* The server refuses a message on a declined offer or a cancelled
             job, so the composer would only collect a message that bounces.
             The history above stays readable — that is the whole point of
             replacing the field rather than closing the screen. */
          <YStack
            paddingHorizontal={16}
            paddingTop={12}
            paddingBottom={Math.max(insets.bottom, 12) + 4}
            gap={2}
            backgroundColor={colors.bgPrimary}
            borderTopWidth={1}
            borderTopColor={colors.borderSubtle}
          >
            <Text variant="bodyStrong" textAlign="center">
              {t("chat.closedTitle")}
            </Text>
            <Text variant="bodySm" textAlign="center">
              {t("chat.closedBody")}
            </Text>
          </YStack>
        ) : (
          <XStack
            paddingHorizontal={16}
            paddingTop={10}
            // The home indicator sits behind the keyboard, so its inset is only
            // worth reserving while the keyboard is down.
            paddingBottom={
              isKeyboardVisible ? 10 : Math.max(insets.bottom, 10) + 6
            }
            alignItems="flex-end"
            gap={9}
            backgroundColor={colors.bgPrimary}
            borderTopWidth={1}
            borderTopColor={colors.borderSubtle}
          >
            <TextInput
              value={content}
              onChangeText={setContent}
              placeholder={t("chat.placeholders.message")}
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={1000}
              style={{
                flex: 1,
                minHeight: 44,
                maxHeight: 110,
                borderRadius: 22,
                backgroundColor: colors.surfaceInput,
                color: colors.textPrimary,
                paddingHorizontal: 16,
                paddingVertical: 11,
                fontSize: 15,
                fontFamily: "Inter_400Regular",
              }}
            />
            <Pressable
              disabled={isSending || !content.trim()}
              onPress={handleSend}
              accessibilityRole="button"
              accessibilityLabel={t("a11y.send")}
              style={({ pressed }) => ({
                opacity:
                  isSending || !content.trim() ? 0.45 : pressed ? 0.8 : 1,
              })}
            >
              <YStack
                width={44}
                height={44}
                borderRadius={9999}
                overflow="hidden"
                alignItems="center"
                justifyContent="center"
              >
                <LinearGradient
                  colors={PROFIK_GRADIENT.accent}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <Send size={18} color="#FFFFFF" />
              </YStack>
            </Pressable>
          </XStack>
        )}
      </KeyboardAvoidingView>

      <AppFeedbackSheet open={feedbackOpen} onOpenChange={closePrompt} />
      <OptionSheet
        open={actionsOpen}
        onOpenChange={setActionsOpen}
        title={counterpartName}
        options={chatActions}
        onSelect={handleChatAction}
      />
      <OptionSheet
        open={messageToReport !== null}
        onOpenChange={(open) => {
          if (!open) setMessageToReport(null);
        }}
        title={t("report.messageMenuTitle")}
        options={messageActions}
        onSelect={() => {
          if (messageToReport) {
            report.startReport({ type: "message", id: messageToReport });
          }
        }}
      />
      <ReportSheet {...report.sheet} />
      <Snackbar {...report.thanks}>{t("report.thanks")}</Snackbar>
    </SafeAreaView>
  );
}
