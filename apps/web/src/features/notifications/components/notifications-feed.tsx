import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import { Badge } from "@repo/ui/components/ui/badge";
import { Button } from "@repo/ui/components/ui/button";
import { Card, CardContent } from "@repo/ui/components/ui/card";
import { DataTablePagination } from "@repo/ui/components/composed/data-table";
import { EmptyState } from "@repo/ui/components/composed/empty-state";
import { PageHeader } from "@repo/ui/components/composed/page-header";
import { cn } from "@repo/ui/lib/utils";
import { formatDateTime } from "@/lib/format";
import { notificationsListQuery } from "../notifications.queries";
import { useMarkAllReadMutation, useMarkReadMutation } from "../notifications.mutations";

export function NotificationsFeed({
  page,
  limit,
  onPageChange,
}: {
  page: number;
  limit: number;
  onPageChange: (page: number) => void;
}) {
  const { t } = useTranslation();
  const feedQuery = useQuery({ ...notificationsListQuery(page, limit) });
  const markRead = useMarkReadMutation();
  const markAllRead = useMarkAllReadMutation();
  const items = feedQuery.data?.items ?? [];

  return (
    <div className="w-full space-y-3.5">
      <PageHeader
        title={t("notifications.title")}
        description={t("notifications.description")}
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => markAllRead.mutate()}
            disabled={markAllRead.isPending}
            className="h-7 text-xs"
          >
            {t("notifications.markAllRead")}
          </Button>
        }
      />
      <Card className="border-border/80 shadow-2xs">
        <CardContent className="space-y-2 p-3 sm:p-4">
          {feedQuery.isLoading ? (
            <div className="h-40 animate-pulse rounded-lg bg-muted" />
          ) : feedQuery.isError ? (
            <div className="space-y-3 rounded-lg border border-destructive/30 p-6 text-center">
              <p className="text-sm text-destructive">{t("api.notifications.fetchFailed")}</p>
              <Button variant="outline" size="sm" onClick={() => feedQuery.refetch()}>
                {t("common.retry")}
              </Button>
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<BellRing className="size-8" />}
              title={t("notifications.noNotifications")}
              description={t("notifications.description")}
            />
          ) : (
            <>
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={markRead.isPending && markRead.variables === item.id}
                  onClick={() => !item.readAt && markRead.mutate(item.id)}
                  className={cn(
                    "flex w-full items-start justify-between gap-3 rounded-lg border p-3 text-left disabled:opacity-70",
                    !item.readAt && "border-primary/40 bg-muted/40",
                  )}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {t(item.titleKey, (item.titleParams as Record<string, string> | null) ?? {})}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(item.createdAt)}
                    </p>
                  </div>
                  {!item.readAt && <Badge variant="secondary">{t("notifications.unread")}</Badge>}
                </button>
              ))}
              {feedQuery.data && feedQuery.data.totalPages > 1 && (
                <DataTablePagination
                  page={page}
                  totalPages={feedQuery.data.totalPages}
                  onPageChange={onPageChange}
                  pageLabel={(current, total) =>
                    t("common.pageOf", { page: current, totalPages: total })
                  }
                  previousLabel={t("common.previous")}
                  nextLabel={t("common.next")}
                />
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
