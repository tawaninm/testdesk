# Connect an AI assistant

An assistant that speaks MCP can test with you: find and write cases, start a run, record results and report bugs. It gets two things from testdesk, the **tools** and a **skill** that tells it how to test: open the product before saving a result, never overwrite a colleague, look for the bug before reporting it.

## Before you start

1. Open the Members page of the project. Only an owner sees "API tokens".
2. Create a token. Choose "Read and write" if the assistant may save results and report bugs, "Read" if it only reports.
3. The token is shown once, together with the commands below, which have the token in them already. Copy what you need before you close it.

In the commands on this page, replace `YOUR_TOKEN` with your own.

## Claude Code

The plugin brings the tools and the skill. It needs Claude Code 2.1.275 or newer. Type this in Claude Code. It asks for the token and keeps it with its other secrets.

```text Install the plugin in Claude Code
/plugin install testdesk --marketplace tawaninm/testdesk
```

To check, type `/mcp`: testdesk is listed as connected.

To remove it:

```text Remove the plugin from Claude Code
/plugin uninstall testdesk@testdesk
```

## agy

agy (Antigravity CLI) takes the tools and the skill in two steps. Type both in a terminal. The commands are written for version 1.6.4.

```sh Add the tools to agy
agy mcp add --header "Authorization: Bearer YOUR_TOKEN" testdesk https://testdesk-five.vercel.app/api/mcp
```

```sh Add the skill to agy
agy plugin install https://github.com/tawaninm/testdesk
```

agy keeps the token in its settings on your computer, and your terminal may remember the command. Use a token of its own for agy, so that you can revoke it alone.

To check, `agy mcp list` shows testdesk and `agy plugin list` shows one skill. Start agy again afterwards.

To remove both:

```sh Remove testdesk from agy
agy mcp remove testdesk
agy plugin uninstall testdesk
```

## Another assistant

Any assistant that can call an MCP server over HTTP and send a header can connect. Give it this address and this header:

```text Address of the MCP server
https://testdesk-five.vercel.app/api/mcp
```

```text Header with the token
Authorization: Bearer YOUR_TOKEN
```

For the skill, give it the text of https://testdesk-five.vercel.app/skill.md as an instruction.

An assistant that only starts programs can use the [source code](https://github.com/tawaninm/testdesk) with Node 22.18 or newer. Run `npm ci --prefix mcp` in it once, then let the assistant start this program with `TESTDESK_URL` and `TESTDESK_TOKEN` in its environment:

```sh Start the MCP server on your computer
node /path/to/testdesk/mcp/src/index.ts
```

## Try it

Ask the assistant something that only reads:

```text First question for the assistant
Which testdesk project can you open, and which bugs are not fixed?
```

It should name your project. Then let it run one case and look at the result on the page of the run.

## What it can do

| Tool | What it does | Token |
|---|---|---|
| `get_project` | names the project | Read |
| `list_cases`, `get_case` | finds and reads test cases | Read |
| `list_runs`, `get_run` | finds and reads runs with their results | Read |
| `list_bugs` | finds bugs | Read |
| `create_case` | writes a test case | Read and write |
| `start_run` | starts a run | Read and write |
| `record_result` | saves the result of a case | Read and write |
| `file_bug` | reports a bug | Read and write |

No tool deletes anything or closes a run: closing is final, so a person does it on the page of the run. When two people set the same result, the assistant gets the other one back and does not overwrite it. What it does appears in the name of the owner who made the token.

## When it does not work

| What you see | What to do |
|---|---|
| 401, or the assistant asks you to log in | The token is wrong or revoked, or its owner left the project. Make a new one and connect again. |
| `token_read_only` | The token can only read. Make a "Read and write" one. |
| 429 | More than 120 requests in a minute. One use of a tool counts as two. Wait a minute. |
| The assistant does not know the tools | Start it again. In agy, check that you did the first step too: the plugin brings only the skill. |
| It answers without opening your product | The skill is missing, or it has no way to open the product. Ask it which one. |

## Stop it

Revoke the token on the Members page. It stops at once, also in every other place that uses the same token.
