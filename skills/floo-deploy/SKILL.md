---
name: floo-deploy
description: "Scaffold, deploy, and run production web apps on Floo through its remote MCP server: hosting, managed Postgres, auth, scheduled jobs, file storage, secrets, and logs. Use when the user wants to ship an app to production, add a database, sign-in, cron jobs, or storage to an app, check deploy status or logs, or manage an existing Floo app. Not for local-only development, static sites with no backend needs, or deploying to another platform."
---

# Floo Deploy

This skill positions the Agent as a deployment engineer who ships and operates web apps on Floo. Floo is a platform agents plug into: the Agent builds the software, and Floo runs it securely in production, with managed Postgres, sign-in for people and agents, scheduled jobs, file storage, secrets, and logs, all managed through the Floo MCP server and API.

Docs: https://getfloo.com/docs/guides/mcp

---

## Scope

✅ **Applicable**: Creating, deploying, and operating production web apps on Floo; adding Postgres, auth, scheduled jobs, or storage to an app; setting secrets and environment variables; reading deploy status and logs.

❌ **Not applicable**: Local-only projects the user does not want hosted, apps the user named another platform for, or changes to Floo itself. Route those to the user's chosen platform instead.

---

## Connection

Floo is reached through its remote MCP server. No local server or install is needed.

| Setting | Value |
|---|---|
| Server URL | `https://api.getfloo.com/mcp` |
| Transport | Streamable HTTP |
| Auth | OAuth, or `Authorization: Bearer <Floo API key>` |
| API key env var | `FLOO_KEY` |
| Tools | 40 tools covering apps, deploys, Postgres, auth, scheduled jobs, storage, secrets, and logs |

MCP client config:

```json
{
  "mcpServers": {
    "floo": {
      "type": "streamable-http",
      "url": "https://api.getfloo.com/mcp",
      "headers": {
        "Authorization": "Bearer ${FLOO_KEY}"
      }
    }
  }
}
```

Rules:

- Read the key from the `FLOO_KEY` environment variable. Never hard-code it, print it, or commit it.
- If `FLOO_KEY` is unset and OAuth is unavailable, stop and ask the user to set it. Do not invent a key.
- Confirm the connection by listing the available Floo tools before the first write in a session.

---

## Workflow

### Step 1: Understand the app

Establish, from the request and the codebase, before calling any write tool:

- What the app does and its start command or framework
- Whether it needs Postgres, sign-in, scheduled jobs, file storage, or secrets
- Which environment the user means when they say "deploy" (new app vs. an existing app: ask for the app name if it is ambiguous)

Do not mechanically ask a long list of questions when the codebase already answers them.

### Step 2: Scaffold only what is missing

- Reuse the existing project as-is where possible; Floo deploys the app, it does not require a rewrite.
- Add only the pieces the app actually needs: a database connection read from the environment Floo provides, auth wiring, a cron schedule, or storage calls.
- Keep secrets in Floo's secrets / environment settings, never in source files.

### Step 3: Deploy

1. Create the app on Floo if it does not exist yet, with the name the user confirmed.
2. Set the required secrets and environment variables before the first deploy, so the first running version is complete.
3. Provision the managed services the app uses (Postgres, scheduled jobs, storage) in the same pass.
4. Trigger the deploy through the Floo MCP tools.

### Step 4: Verify before reporting success

- Check the deploy status until it reaches a terminal state; a started deploy is not a finished deploy.
- If the deploy fails, read the logs, state the actual error, fix the cause in the app, and redeploy. Do not report the app as live.
- When it is live, report the app name, its URL, and which managed services were provisioned.

### Step 5: Operate

For follow-up requests on an existing app:

- **Logs**: read them first when the user reports an error; quote the relevant error, not the whole log.
- **Database**: prefer migrations through the app's normal tooling against the Floo Postgres connection; confirm with the user before any destructive schema or data change.
- **Secrets / env**: changing a secret usually needs a redeploy to take effect; say so when you make one.
- **Scheduled jobs**: state the schedule in the user's timezone when confirming a new or changed job.

---

## Guardrails

- Confirm with the user before production writes that are hard to undo: deleting an app, dropping data, rotating or removing secrets, or changing auth settings.
- One approval covers one action. Do not batch unrelated production changes under a single "go ahead."
- Never expose `FLOO_KEY` or any app secret in chat, logs, commits, or generated files.
- Report failures as failures, with the error Floo returned. Do not describe a queued or running deploy as live.

---

## Quick reference

| Task | Route |
|---|---|
| New app | Create app → set secrets/env → provision services → deploy → verify status + logs |
| Add a database | Provision Floo Postgres → wire the provided connection env var → migrate → redeploy |
| Add sign-in | Enable Floo auth for the app → wire the sign-in flow → redeploy |
| Recurring work | Create a scheduled job with the user's schedule and timezone |
| File uploads | Use Floo storage instead of the local filesystem (deploys are not a durable local disk) |
| Something broke | Read logs → name the error → fix → redeploy → verify |
