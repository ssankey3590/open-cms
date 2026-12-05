# Signing in

Open OpenCMS in your browser and sign in with your email address and password. Your
administrator creates your account and gives you a temporary password.

## Choosing your own password

The first time you sign in with a temporary password, OpenCMS asks you to **Choose a new
password** before anything else. Enter the temporary password, then your new one twice, and select
**Save and continue**. The new password must be at least 10 characters with an uppercase letter,
a lowercase letter, a number and a special character, and can't be the temporary one. Until you've
chosen it, nothing else works, including [personal access tokens](../08-claude/01-access-tokens.md)
you made earlier. **Sign out** on that screen leaves it for later.

To change your password at any other time, select **your name** at the top right, then
**Settings**, and fill in **Change password**: your current password and the new one twice.
Changing it signs out your other sessions.

If you've forgotten your password, ask your organization administrator to reset it: they give you
a new temporary password (which also signs you out everywhere), and you choose your own when you
sign in with it.

- If you can't sign in, ask your organization administrator: they can check that your account is
  active.
- To sign out, select **your name** at the top right of any page, then **Sign out**.

Your session is checked on every request, so if an administrator changes your role or deactivates
your account, the change applies straight away.

## Where you're signed in

Each browser you sign in on stays signed in for 7 days, unless you sign out. To see them all, select
**your name** at the top right, then **Settings**: **Where you're signed in** lists each one by its
browser and system (for example "Chrome on Windows"), with its address and when it was last used.
The one you're using is marked **This device**.

- **Sign out** next to a session signs that browser out straight away. On **This device** it signs
  you out here.
- **Sign out of all other sessions** signs out every browser except this one. Use it if you signed in
  on a shared computer, or if you see a session you don't recognize (then change your password too).
- **Changing your password** signs out all your other sessions.
- If your account is deactivated, or an administrator signs you out everywhere, every session ends
  and you sign in again.

[Personal access tokens](../08-claude/01-access-tokens.md) that you gave Claude or a script aren't
sessions: signing out doesn't affect them. Revoke them on the **Access tokens** page.

After an upgrade to the version that introduced this list, everyone is signed out once and signs in
again.

## Too many wrong passwords

To stop anyone guessing passwords, OpenCMS pauses sign-in for a while after too many wrong ones
in 15 minutes: 5 for your account from your computer or network, or 20 for your account from
anywhere. The sign-in page then says **Too many sign-in attempts** and how many minutes to wait.

- While sign-in is paused, even the right password is refused. Trying again doesn't make the pause
  longer.
- Once you're signed in, the count starts again.
- If you can't wait, ask your organization administrator to unlock your sign-in (see
  [Teams and users](../07-administration/07-teams-and-users.md)).
