import type { AuthResponse } from "@repo/contracts";
import { getQueryClient } from "@/lib/query-client";
import { useAuthStore } from "@/stores/auth.store";
import { useTenantStore } from "@/stores/tenant.store";
import { createBroadcastChannel, type BroadcastHandle } from "./channel";

export const AUTH_SYNC_CHANNEL = "app:auth";

export type AuthSyncEvent =
  | { type: "signed-out"; userId: string | null }
  | { type: "signed-in"; response: AuthResponse }
  | { type: "refreshed"; response: AuthResponse };

let publishChannel: BroadcastHandle<AuthSyncEvent> | null = null;

function channel(): BroadcastHandle<AuthSyncEvent> {
  if (!publishChannel) publishChannel = createBroadcastChannel<AuthSyncEvent>(AUTH_SYNC_CHANNEL);
  return publishChannel;
}

/**
 * The single local sign-out teardown. Used by the header action and by the
 * cross-tab receiver alike, so every tab ends in exactly the same state.
 */
function clearCachedAuth(): void {
  publishChannel?.close();
  publishChannel = null;
}

export function signOutLocally(): void {
  const queryClient = getQueryClient();
  void queryClient.cancelQueries();
  queryClient.clear();
  useTenantStore.getState().setTenantId(null);
  useAuthStore.getState().clearAuth();
}

export function publishSignedOut(userId: string | null): void {
  channel().post({ type: "signed-out", userId });
}

export function publishSignedIn(response: AuthResponse): void {
  channel().post({ type: "signed-in", response });
}

export function publishRefreshed(response: AuthResponse): void {
  channel().post({ type: "refreshed", response });
}

export interface AuthSyncOptions {
  onSignedOut: () => void;
  onSignedIn?: () => void;
}

/**
 * Subscribes this tab to auth events from sibling tabs. Safe to call once per
 * mount (StrictMode/HMR via the returned cleanup); never touches the network.
 */
export function initAuthSync(options: AuthSyncOptions): () => void {
  const handle = createBroadcastChannel<AuthSyncEvent>(AUTH_SYNC_CHANNEL);
  const unsubscribe = handle.subscribe((message) => {
    if (message.type === "signed-out") {
      const currentId = useAuthStore.getState().user?.id ?? null;
      // Foreign users must never clear this tab; an already-signed-out tab
      // has nothing to do.
      if (message.userId !== null && currentId !== null && message.userId !== currentId) return;
      if (currentId === null && message.userId === null) return;
      signOutLocally();
      options.onSignedOut();
    } else if (message.type === "signed-in") {
      const current = useAuthStore.getState();
      const shouldAdopt =
        !current.user ||
        current.status === "unauthenticated" ||
        (current.user.id === message.response.user.id && !current.accessToken);

      if (shouldAdopt) {
        useAuthStore.getState().setAuth(message.response);
        options.onSignedIn?.();
      }
    } else if (message.type === "refreshed") {
      const current = useAuthStore.getState();
      if (current.user && current.user.id === message.response.user.id) {
        useAuthStore.getState().setAuth(message.response);
      }
    }
  });
  return () => {
    unsubscribe();
    handle.close();
    clearCachedAuth();
  };
}
