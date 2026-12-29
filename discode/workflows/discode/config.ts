// Edit the copy on the T3 server. Use an absolute path to a registered Git project.
export const project = "";
export const baseRef = "origin/main";

export const github = {
  repository: "", // owner/repo enables GitHub
  reviewer: "", // optional GitHub login to restrict intake to direct review requests
  pollMinutes: 0,
  webhook: false,
};

export const wrike = {
  enabled: false,
  host: "www.wrike.com",
  pollMinutes: 0,
  webhook: false,
};
