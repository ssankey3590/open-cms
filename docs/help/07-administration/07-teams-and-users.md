# Teams and users

## Users (organization administrators)

**Users** in the top menu (on a phone, in the menu under your name) lists everyone in the organization. Under **Add a user**, enter the
person's **Name**, **Email** and a **Temporary password**, choose their **Org role**, and select
**Create user**. **Deactivate** blocks someone's access immediately and signs them out of every
browser; **Reactivate** restores it. The password you give a new account is temporary: the person
chooses their own the first time they sign in, and their row shows **Temporary password** until
they have.

### Resetting someone's password

If someone has forgotten their password, select **Reset password…** in their row, enter a
**Temporary password** that follows the password rules shown under it, and select **Reset
password**. Give them the temporary password yourself (OpenCMS doesn't send it). Resetting:

- signs them out of every browser straight away,
- lets them sign in at once, even if too many wrong passwords had paused their sign-in,
- makes them choose a new password of their own when they sign in, before they can do anything
  else, through their personal access tokens too (see
  [Signing in](../01-getting-started/01-signing-in.md)).

It's recorded in the audit log (without the password). You can't reset your own password this way:
change it on your **Settings** page.

### Signing someone out everywhere

If someone's laptop is lost or their password may be known to others, select **Sign out everywhere**
in their row: every browser they're signed in on is signed out straight away, and they have to sign
in again. Their personal access tokens keep working (they revoke those themselves on the **Access
tokens** page, or you deactivate the account). It's recorded in the audit log. People can sign
themselves out of other browsers on their **Settings** page (see
[Signing in](../01-getting-started/01-signing-in.md)).

### Unlocking someone's sign-in

After too many wrong passwords, OpenCMS pauses sign-in for a while (see
[Signing in](../01-getting-started/01-signing-in.md)). The person's row then shows
**Sign-in locked**; hover over it to see when sign-in opens again. To let them in straight away,
select **Unlock**. Unlocking is recorded in the audit log.

If many wrong passwords come from one address for different accounts, that address is paused for
everyone for up to 15 minutes. That pause isn't tied to an account, so it doesn't show here.

Organization administrators also create teams, act as a **Team owner** of every team, and have
full project owner CRUD access on every project across the organization—even when they aren't
explicitly listed on a team or project. Whoever creates a team becomes its first **Team owner**
and is listed on its Members tab.

## Team roles

| Team role | Can do |
|---|---|
| **Team owner** | Everything a team admin can, plus delete the team, appoint/change/remove other team owners, and act as a Project owner on all of the team's projects |
| **Team admin** | Add and remove members and team admins, create projects, manage the team's sections and library, and have full Project admin access (including reading, editing, deleting and publishing any entry) on all of the team's projects |
| **Member** | See the team and the projects they've been added to |

Team admins can't make anyone a team owner, or change or remove a team owner: only team owners
(and organization administrators) can. A team always keeps at least one owner: to step down as
its last owner, appoint another owner first.

## Deleting a team (team owners)

**Delete team** on a team's **Settings** tab deletes the team **and everything in it**: all its
projects with their entries, history, content types, global fields, templates, exports, assets,
environments, delivery tokens, webhooks and audit log, plus the team's sections and library.
Websites using the projects' delivery tokens stop getting content at once. It can't be undone.

Only team owners (and organization administrators) see the Settings tab. Deleting takes two
confirmations. The first lists what will be deleted (the projects by name, and how many entries,
content types, assets and so on). Select **Continue**, then type the team's slug (shown in the
dialog) and select **Delete team permanently**. The team's members keep their accounts and their other teams.

To keep a content type or section from the team, save it to a file first with the library's
export (see [The team library](../05-content-model/05-sharing/02-team-library.md)).

## Teams (team admins and owners)

A team's page has these tabs:

- **Projects**: the team's projects. Team admins create new ones under **New project**.
- **Members**: the team's people and their team roles. Team admins add people by picking them
  from the organization's users under **Add a member** (type part of a name or email; they join as
  members), change team roles in the list, and **Remove** people. Removing someone from a team
  also removes them from its projects. People who aren't in the organization yet need an
  organization administrator to add them under **Users** first.
- **Sections**: the pages of flexible documents (see
  [Flexible documents](../05-content-model/06-flexible-documents.md)).
- **Library**: the team library (see
  [The team library](../05-content-model/05-sharing/02-team-library.md)).
- **Settings** (team owners only): deleting the team (see above).

Being on a team doesn't open its projects for regular members: they also need to be added to each
project. Org admins, team owners and team admins inherit access to all projects in their scope
automatically.
