import { Redirect, Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/stores/auth.store";
import { unreadCountQuery } from "@/features/notifications/notifications.queries";
import { getMobileEnv } from "@/lib/env";
import { useTheme } from "@/theme/theme-provider";
import { mobileTokens } from "@/theme/tokens.generated";

export default function TabsLayout() {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const colors = mobileTokens[resolvedTheme];
  const status = useAuthStore((s) => s.status);
  const role = useAuthStore((s) => s.user?.role);
  const { data: unread } = useQuery({
    ...unreadCountQuery(),
    enabled: status === "authenticated",
  });

  if (status !== "authenticated") return <Redirect href="/(auth)/login" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.foreground,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors["muted-foreground"],
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("dashboard.title") }} />
      <Tabs.Screen
        name="notes"
        options={{
          title: t("notes.title"),
          href: getMobileEnv().EXPO_PUBLIC_EXAMPLE_FEATURES_ENABLED ? undefined : null,
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{ title: t("notifications.title"), tabBarBadge: unread ? unread : undefined }}
      />
      <Tabs.Screen
        name="users"
        options={{ title: t("users.title"), href: role === "admin" ? undefined : null }}
      />
      <Tabs.Screen name="settings" options={{ title: t("settings.title") }} />
    </Tabs>
  );
}
