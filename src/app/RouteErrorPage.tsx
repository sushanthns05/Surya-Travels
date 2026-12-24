import { useEffect, useState } from "react";
import { useRouteError } from "react-router";
import { Button, EmptyState, Spinner } from "@/components/common/ui";
import { tr, useLang } from "@/i18n";
import { isOldPage, refreshForNewRelease } from "./newRelease";

/** Shown when a page cannot be drawn. After a new release it only has to be refreshed, which happens by itself. */
export function RouteErrorPage() {
  useLang();
  const error = useRouteError();
  const [failed, setFailed] = useState(!isOldPage(error));
  useEffect(() => { if (isOldPage(error) && !refreshForNewRelease()) setFailed(true); }, [error]);
  if (!failed) return <Spinner className="py-24" />;
  return (
    <div className="container-page py-16">
      <EmptyState title={tr("This page could not be opened")} action={<div className="flex flex-wrap justify-center gap-2"><Button onClick={() => window.location.reload()}>{tr("Refresh")}</Button><a href="/"><Button variant="outline">{tr("Home")}</Button></a></div>}>
        {tr("Check your internet connection and refresh the page. If it happens again, please contact support.")}
      </EmptyState>
    </div>
  );
}
