# Floo Deploy Skill — Ship and Run Apps on Floo

> A skill for AI agents to scaffold, deploy, and operate production web apps on **Floo** through its remote MCP server: hosting, managed Postgres, auth, scheduled jobs, file storage, secrets, and logs.

[Back to collection root](../../README.md)

## What it does

Point the agent at a web app and ask it to ship. The skill:

1. **Connects to Floo's remote MCP server** (`https://api.getfloo.com/mcp`, Streamable HTTP, Bearer auth via the `FLOO_KEY` environment variable) and confirms the connection before any write.
2. **Scaffolds only what is missing**: database wiring, sign-in, scheduled jobs, or storage, reusing the existing project instead of requiring a rewrite.
3. **Deploys in the right order**: create the app, set secrets and environment variables, provision the managed services it uses, then deploy.
4. **Verifies before reporting success**: it checks deploy status to a terminal state and reads the logs on failure, instead of calling a started deploy "live."
5. **Operates the app afterwards**: logs, Postgres, secrets, and scheduled jobs, with an explicit confirmation before hard-to-undo production changes.

---

## Core features

- ✅ **Remote MCP, no local install**: one Streamable HTTP endpoint, OAuth or a Bearer API key.
- ✅ **Full platform**: hosting, Postgres, auth, scheduled jobs, storage, secrets, and logs through 40 MCP tools.
- ✅ **Verify-first**: deploy status and logs are checked before anything is reported as live.
- ✅ **Secret hygiene**: the API key comes from `FLOO_KEY` only; secrets are never printed, committed, or hard-coded.
- ✅ **Guardrailed writes**: destructive production changes need a per-action confirmation.

---

## Skill structure

```
skills/floo-deploy/
├── SKILL.md        Main skill (frontmatter name: floo-deploy)
├── manifest.json   name / version / category / compat
└── README.md       This document
```

---

## Setting up

The skill needs a Floo API key in the environment of the machine running the agent:

```bash
export FLOO_KEY="<your Floo API key>"
```

MCP client config (the same shape the skill uses):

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

Floo docs for the MCP server: https://getfloo.com/docs/guides/mcp

If `FLOO_KEY` is unset and OAuth is unavailable, the skill asks the user to set it rather than guessing.

---

## Example prompts

- "Deploy this app on Floo and give it a Postgres database."
- "Add sign-in to my Floo app."
- "Run this cleanup script every night at 2am on Floo."
- "My Floo app is erroring, check the logs and fix it."
