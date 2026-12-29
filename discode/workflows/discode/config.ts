// Edit the copy on the T3 server. Use an absolute path to a registered Git project.
export const project = "";
export const baseRef = "origin/main";

export const github = {
  repository: "", // owner/repo enables GitHub
  routes: [], // optional channel teams by target branch, see README
  reviewer: "", // optional GitHub login to restrict intake to direct review requests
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
