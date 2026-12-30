import type { EnvironmentPullRequestEntry } from "@t3tools/client-runtime/pull-request-list-merge";
import { createContext, type ReactNode } from "react";

export const PullRequestRowAction = createContext<
  ((entry: EnvironmentPullRequestEntry) => ReactNode) | null
>(null);
