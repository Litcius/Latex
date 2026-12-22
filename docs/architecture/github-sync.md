# GitHub sync

GitHub is the first and, for now, only sync provider. The local folder stays
authoritative: editing, saving and compiling never wait for the network.

## Behavior

1. The user signs in to GitHub once. Sign-in is optional.
2. When signed in, the new-project dialog has "Create GitHub repository" switched
   on, with an editable name and visibility **private** by default. The project is
   created locally first, then `git init`, first commit, repository creation, push.
   If GitHub fails, the local project is kept and the step can be retried.
   Existing and imported projects are only connected when the user asks.
3. Every save is committed and pushed. A manual save does so at once. Autosaves are
   grouped until 20 s without a further save, at most 2 min, both configurable, so
   history stays readable. Closing the project commits what is pending. Auto-sync
   can be paused per project.
4. Offline, commits accumulate locally; they are the queue. Pushes retry with
   backoff and resume when the network returns, including after a restart.
5. If the remote has new commits: fetch, then fast-forward or a three-way merge.
   A clean merge is committed and pushed. Overlapping edits pause sync, leave the
   working files untouched and ask the user, showing both versions.

## Rules

- Never force-push, reset, discard changes or delete a remote repository.
- An existing remote repository is never reused silently: `exists` asks for another name.
- Take a snapshot before any merge changes working files. Dirty editor buffers are
  protected by the usual revision check.
- `.gitignore` gets missing entries for build output and `.litcius/build`, `.litcius/trash`.
- Files over 100 MB are left out of the commit and reported.
- Tokens live only in the OS credential store: never in files, URLs, `.git/config`,
  logs or error messages. With no credential store, the token lasts for the session.
- The token is sent only to `github.com` and `api.github.com` over HTTPS.
- Project hooks, filters and repository-configured programs are never run.

## Sign-in

OAuth device flow with the client ID of the OAuth App owned by the Litcius
organization, `Ov23litDRavwXJ8hEAxM`, or a personal access token pasted by the user.
The ID is public and compiled in; there is no client secret. Forks can override it at
build time with `LITCIUS_GITHUB_CLIENT_ID`; an empty value hides the device flow.
The requested scope is `repo`, which private repositories require. Repositories are
created in the signed-in user's personal account.

## Contract additions

```ts
interface GithubAccount { login: string; avatarUrl: string | null; persistent: boolean }
interface GithubAuth { account: GithubAccount | null; deviceFlowAvailable: boolean }
interface DeviceCode { userCode: string; verificationUri: string; expiresInSecs: number; intervalSecs: number }
type SyncState = "disconnected" | "idle" | "pending" | "syncing" | "offline" | "authRequired" | "conflict" | "paused" | "error";
interface SyncStatus { projectId: string; state: SyncState; repoUrl: string | null; branch: string | null; ahead: number;
  lastSyncedAt: string | null; message: string | null; conflicts: string[]; skipped: string[] }
interface SyncConfig { auto: boolean; quietSecs: number; maxWaitSecs: number }
interface Commit { id: string; shortId: string; message: string; author: string; time: string }
```

| Operation | Args | Result |
| --- | --- | --- |
| `githubAuthStatus` | `{}` | `GithubAuth` |
| `githubDeviceStart` | `{}` | `DeviceCode` |
| `githubDevicePoll` | `{}` | `{ state: "pending" \| "authorized" \| "expired" \| "denied" }` |
| `githubSetToken` | `{ token }` | `GithubAuth` |
| `githubSignOut` | `{}` | `null` |
| `syncConnect` | `{ projectId, repoName, private }` creates and pushes | `SyncStatus` |
| `syncStatus` | `{ projectId }` | `SyncStatus` |
| `syncNow` | `{ projectId }` | `SyncStatus` |
| `syncNotifySaved` | `{ projectId, manual }` | `null` |
| `syncSetConfig` | `{ projectId, config }` | `SyncConfig` |
| `syncGetConfig` | `{ projectId }` | `SyncConfig` |
| `syncConflictRead` | `{ projectId, path }` | `{ base, ours, theirs }`, each `string \| null` (deleted or binary) |
| `syncConflictResolve` | `{ projectId, resolutions: { path, choice: "ours" \| "theirs" \| "merged", text? }[] }` | `SyncStatus` |
| `gitLog` | `{ projectId, path?, limit }` | `Commit[]` |
| `gitReadFile` | `{ projectId, commit, path }` | `{ text }` |

Event: `syncChanged` with a `SyncStatus`.
