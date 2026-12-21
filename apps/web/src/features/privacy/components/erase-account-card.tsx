import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import { FRONTEND_ROUTES } from "@repo/contracts";
import { Button } from "@repo/ui/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/ui/card";
import { Input } from "@repo/ui/components/ui/input";
import { Label } from "@repo/ui/components/ui/label";
import { ConfirmDialog } from "@repo/ui/components/composed/confirm-dialog";
import { useEraseAccountMutation } from "../privacy.mutations";
import { useAuthStore } from "@/stores/auth.store";
import { clearIdentityBoundary } from "@/lib/identity-boundary";
import { publishSignedOut } from "@/lib/cross-tab/auth-sync";

export function EraseAccountCard() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const eraseMutation = useEraseAccountMutation({
    onSuccess: async () => {
      setOpen(false);
      setPassword("");
      const userId = useAuthStore.getState().user?.id ?? null;
      await clearIdentityBoundary();
      publishSignedOut(userId);
      window.location.href = FRONTEND_ROUTES.login;
    },
  });

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-destructive">
          <TriangleAlert className="size-4" />
          {t("privacy.eraseAccountTitle")}
        </CardTitle>
        <CardDescription>{t("privacy.eraseAccountDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="erase-password">{t("privacy.confirmPassword")}</Label>
          <Input
            id="erase-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <ConfirmDialog
          title={t("privacy.eraseAccountTitle")}
          description={t("privacy.eraseAccountDescription")}
          confirmText={t("privacy.eraseAccount")}
          cancelText={t("common.cancel")}
          pendingText={t("privacy.erasingAccount")}
          variant="destructive"
          open={open}
          onOpenChange={setOpen}
          onConfirm={() => {
            eraseMutation.mutate(password);
          }}
          trigger={
            <Button variant="destructive" disabled={!password || eraseMutation.isPending}>
              {t("privacy.eraseAccount")}
            </Button>
          }
        />
        {eraseMutation.isError && (
          <p className="text-sm text-destructive">{t("api.privacy.erasureFailed")}</p>
        )}
      </CardContent>
    </Card>
  );
}
