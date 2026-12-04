# Delivery tokens

A **delivery token** lets a website or app read **one environment** of this project. Give each site
its own token, so you can revoke one without affecting the others.

## Creating a token

1. Open **Delivery → Delivery tokens**.
2. Enter a **Token name** (such as the site's name), choose the **Environment**, and optionally an
   expiry date under **Expires (optional)**.
3. Select **Create token**.

The token is shown **once**. Select **Copy token** and give it to whoever runs the site; it can't
be shown again. Only its first characters are listed afterwards, with when it was last used.

## Revoking

**Revoke** stops a token working straight away. Do it when a site is retired or a token may have
leaked, then create a new one.
