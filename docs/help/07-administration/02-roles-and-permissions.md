# Roles and permissions

The **Roles & permissions** tab shows what each role may do, as a table of permissions (rows) and
roles (columns). Everyone can see it; only project **owners** can change it.

## Changing a role

Tick or untick a permission: the change saves straight away and applies to everyone with that role.
Cells that differ from the role's default are highlighted, and **Reset** puts a role back to its
defaults.

The **owner** role can't be changed, and only owners can change role permissions.

## The permissions

| Group | Permissions |
|---|---|
| Entries | Read entries; create entries; edit own / any entry; delete own / any entry; submit for review; approve entries; publish and unpublish own / any entry; generate PDF / Word exports |
| Schema | Manage content types; manage global fields; manage document templates |
| Assets | Upload assets; delete any asset |
| Delivery | Manage environments; manage API tokens; manage webhooks; manage releases (publishers and up) |
| Project | Edit project settings; manage members; view audit log; change role permissions and delete the project (owners only) |

"Own" means entries the person created.

See also [Custom roles](03-custom-roles.md) and
[Content type restrictions](04-content-type-restrictions.md).
