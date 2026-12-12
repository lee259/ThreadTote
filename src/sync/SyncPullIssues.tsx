import { Button } from "@mantine/core";
import { useMemo, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import type { SyncPullIssue } from "../tauri/protocol";

export function SyncPullIssues({ issues }: { issues: SyncPullIssue[] }) {
  const { t, errorText } = useLanguage();
  const [limit, setLimit] = useState(10);
  const reasons = useMemo(() => {
    const counts = new Map<string, number>();
    for (const issue of issues) counts.set(issue.reason, (counts.get(issue.reason) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]);
  }, [issues]);

  return <>
    {issues.length > 10 && reasons.slice(0, 3).map(([reason, count]) =>
      <div key={reason}><strong>{count} × </strong>{errorText(reason)}</div>)}
    {issues.slice(0, limit).map((issue, index) =>
      <div key={index}>
        <code>{issue.device_id}{issue.relative_path ? ` · ${issue.relative_path}` : ""}</code> · {errorText(issue.reason)}
      </div>)}
    {issues.length > limit && <Button size="compact-xs" variant="subtle" onClick={() => setLimit(n => n + 50)}>
      {t("Show more files")}
    </Button>}
  </>;
}
