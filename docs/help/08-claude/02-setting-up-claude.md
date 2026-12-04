# Setting Claude up

Claude uses OpenCMS through the scripts in the `skills/` folder of the OpenCMS repository.
You need a [personal access token](01-access-tokens.md) and the app's address (for a copy running
on your computer, usually `http://localhost:3001` with `npm run dev`, or `http://localhost:8080`
with the containers).

## Save the token

In a terminal (WSL on Windows), from the repository folder:

```bash
python3 skills/opencms-cms/scripts/opencms.py configure --url http://localhost:3001 --token gpat_...
```

This checks the token and saves it, readable only by you.

## Claude Code

Link the skills into Claude Code's skills folder:

```bash
mkdir -p ~/.claude/skills
for s in opencms-cms opencms-document-import opencms-word-export; do ln -s "$PWD/skills/$s" ~/.claude/skills/$s; done
```

## Claude Desktop

Claude Desktop can't reach an app running on your computer from its cloud sandbox, so it uses a
small local connector (an MCP server) instead. In Claude Desktop, open **Settings → Developer →
Edit Config** and add:

```json
{
  "mcpServers": {
    "opencms-cms": {
      "command": "wsl.exe",
      "args": ["python3", "/home/<you>/<repopath>/opencms-cms/skills/mcp/opencms_mcp.py"]
    }
  }
}
```

Replace the path with where the repository is in WSL, save, and restart Claude Desktop. Files
Claude exports are saved in `opencms-exports` in your WSL home folder.

Reading Word and PDF documents needs two Python libraries: `pip install python-docx pypdf`.

When OpenCMS runs on a server, the skills can also be uploaded to Claude Desktop directly;
the `skills/README.md` file explains how.
