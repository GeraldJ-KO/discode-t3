// Edit the copy on the T3 server. Use an absolute path to a registered Git project.
export const project = "";
export const baseRef = "origin/main";

export const github = {
  repository: "", // owner/repo enables GitHub
  useGitHubCli: false, // use the host's active github.com login instead of github-token
  routes: [], // optional channel teams by target branch, see README
  reviewer: "", // optional GitHub login to restrict intake to direct review requests
  // Use "all", "me" (the GitHub token owner), "none", or an array of GitHub logins.
  readyAuthors: "all",
  draftAuthors: "none",
  requireComment: false, // automatically post COMMENT reviews and resolve verified fixes
  publish: false, // enable interactive publication approvals
  pollMinutes: 0,
  webhook: false,
};

export const wrike = {
  routes: [], // optional channel teams by direct folder ID
  enabled: false,
  host: "www.wrike.com",
  publish: false, // enable interactive publication approvals
  pollMinutes: 0,
  webhook: false,
};

// Manual installations keep the original command names. The managed installer
// supplies a distinct suffix for each project on a shared server.
export const workflowName = (name: string) => name;
