import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { createContext, type ReactNode } from "react";

export const PullRequestListStatus = createContext<
  | ((scope: {
      project: ScopedProjectRef | null;
      entries: readonly EnvironmentPullRequestEntry[];
    }) => ReactNode)
  | null
>(null);

export const PullRequestRowAction = createContext<
  ((entry: EnvironmentPullRequestEntry) => ReactNode) | null
>(null);
