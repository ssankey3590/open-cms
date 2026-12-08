# Finding your way

## The home page

After signing in you see **your teams**, each with the projects you can open. Select a project to
work in it, or a team's name to see the team's page.

## Inside a project

A project page has tabs. You only see the tabs your role allows:

| Tab | What's there |
|---|---|
| **Overview** | What you can do in this project |
| **Entries** | All entries: search, filter by content type or stage, and create new ones |
| **Assets** | Uploaded files and images |
| **Content model** | Content types, global fields, document templates and blueprints |
| **Delivery** | Environments, delivery tokens, webhooks and TypeScript types, for websites and apps |
| **Members** | Who's in the project, and their roles |
| **Roles & permissions** | What each role may do |
| **Audit log** | A record of changes in the project |
| **Settings** | The project's name, description and languages; owners can also delete the project |

The breadcrumbs above the page title take you back to the team and to your teams.

## Your settings

Select **your name** at the top right of any page for your own pages:

- **Settings**: the color scheme. Choose **Light**, **Dark**, or **Match my device** to follow
  your computer's or phone's light or dark mode. It's saved with your account, so it applies
  wherever you sign in. It also has the [notifications](04-notifications.md) you want.
- **Access tokens**: for scripts and Claude (see [Personal access tokens](../08-claude/01-access-tokens.md)).
- **Sign out**.

## Too many requests

So that nobody can overload it, OpenCMS answers a limited number of requests a minute for each
person: 1000, unless whoever runs it set another number. That's far more than working in the app
needs. If something goes past it (a script, say), OpenCMS says **Too many requests** and how many
seconds to wait; once the minute is up, everything works again. Scripts and Claude using a
[personal access token](../08-claude/01-access-tokens.md) are counted by the computer or network
they work from.

## Help

The **(?)** icon at the top right of every page opens this help in a new tab.
