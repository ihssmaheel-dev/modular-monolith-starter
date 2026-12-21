import { createFileRoute, redirect } from "@tanstack/react-router";
import { FRONTEND_ROUTES } from "@repo/contracts";
import { useAuthStore } from "@/stores/auth.store";

export const Route = createFileRoute("/")({
  beforeLoad: ({ location }) => {
    const searchStr = typeof location.searchStr === "string" ? location.searchStr : "";
    const auth = useAuthStore.getState();
    const destination =
      auth.status === "authenticated" && auth.user
        ? FRONTEND_ROUTES.dashboard
        : `${FRONTEND_ROUTES.login}${searchStr}`;
    throw redirect({ href: destination });
  },
});
