# Websites and apps

Websites and apps read your **published** content through the **Delivery API**. They never see
drafts or unpublished changes, only what's been published to the environment they read.

The **Delivery** tab (admins, by default) has:

- [Environments](01-environments.md): where content is published, such as Staging and Production
- [Delivery tokens](02-delivery-tokens.md): the keys websites use to read an environment
- [Search, field projection, Sync API, and API Explorer](06-sync-and-explorer.md): `?q=`, `?only=`/`?except=`, `GET /v1/delivery/sync`, and the in-app explorer
- Webhooks and TypeScript types, covered in [For developers](03-for-developers/)

Publishing an entry is covered in [Publishing an entry](../02-entries/05-publishing.md).
