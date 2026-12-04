# Claude skills for OpenCMS

Lets Claude work in OpenCMS through its API: create projects, content types (schemas), global
fields, entries and templates, upload files, publish, and export Word / PDF documents, with
dedicated help for turning existing documents into content and templates.

| Folder | What it is |
|---|---|
| `opencms/` | The core skill: `scripts/opencms.py` (API client and command line) and reference docs for schemas, entry values, templates and the API |
| `opencms-document-import/` | Turning .docx, PDF, Markdown and text documents into content types, entries and templates |
| `opencms-spreadsheet-import/` | Spreadsheets (.xlsx, CSV) and documents' tables into table fields |
| `opencms-diagrams/` | Flowcharts and other diagrams, written as draw.io XML, into diagram fields |
| `opencms-word-export` | Producing Word or PDF documents from entries, one or many |
| `mcp/` | A local MCP server with the same abilities, for Claude Desktop with a CMS on this machine |

Everything is Python 3. `opencms.py` and the MCP server use only the standard library; reading
.docx and PDF files needs `pip install python-docx pypdf`. Spreadsheets (.xlsx, CSV) are read by
OpenCMS itself, so they need nothing extra.

## 1. A personal access token

Claude acts as you, with your permissions. In OpenCMS, select your name in the top menu →
**Access tokens** → **Create token**, and copy it (it's shown once). Then, in the shell where Claude
will run scripts (WSL on Windows):

```bash
python3 skills/opencms-cms/scripts/opencms.py configure --url http://localhost:3001 --token gpat_...
```

Use `http://localhost:3001` with `npm run dev`, `http://localhost:8080` with the containers, or the
server's address. This saves `~/.opencms/config.json`, readable only by you. Revoke the token on the
same page when you no longer need it.

## 2. Use it from Claude

### Claude Code

Claude Code runs skills on your machine, so a local CMS works. Link the skills into your skills
folder:

```bash
mkdir -p ~/.claude/skills
for s in opencms opencms-document-import opencms-spreadsheet-import opencms-diagrams opencms-word-export; do ln -s "$PWD/skills/$s" ~/.claude/skills/$s; done
```

### Claude Desktop, with the CMS on your computer (MCP)

Claude Desktop runs uploaded skills in a cloud sandbox, which can't reach `localhost` on your
computer. Use the MCP server instead: it runs locally and gives Claude the same tools.

Edit Claude Desktop's config (Settings → Developer → Edit Config, `claude_desktop_config.json`)
and restart it:

```json
{
  "mcpServers": {
    "opencms-cms": {
      "command": "wsl.exe",
      "args": ["python3", "/home/<you>/<repopath>/opencms/skills/mcp/opencms_mcp.py"]
    }
  }
}
```

On macOS or Linux, use `"command": "python3"` and the path alone. The server reads the address and
token saved by `configure` (step 1). It accepts Windows paths (`C:\Users\…`) for files, and saves
exports to `~/opencms-exports` (set `OPENCMS_EXPORT_DIR` to change it).

### Claude Desktop or claude.ai, with the CMS on a server

Once OpenCMS runs on a server that Claude's sandbox may reach (your organization may need to
allow its domain), upload the skills: `bash skills/package.sh` makes one zip per skill in
`skills/dist/` (each with its own copy of `opencms.py`); upload them under Settings →
Capabilities → Skills. Give Claude the server's address and a token when it asks.

## What Claude can do

Anything you can do in the app, in projects you're in: the commands cover the common work
(`opencms.py --help`), and `opencms.py api METHOD /path` reaches every other endpoint. Claude is
told to show you a new content type's design before creating it, and to ask before deleting
anything, publishing, or confirming changes that affect existing entries.
