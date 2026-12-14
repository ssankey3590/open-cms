# Auto IDs in lists

An **Auto ID** gives every item in a list of groups its own number, as soon as the item is added.
For example, a list of tasks could use `CAD-1`, `CAD-2` and `CAD-3`. People don't type or edit
these IDs. Use them when items need stable identifiers, or when one item needs to refer to another.

## Setting up Auto IDs

1. In the content type builder, add or select a **Group** field and turn on **Multiple items**.
2. Add a field inside the group and set its type to **Auto ID**.
3. Set its options:
   - **Prefix**: text before the number, such as `CAD-`. You can leave it empty for plain numbers.
     Use letters, digits, spaces and `- _ . / :` only; the prefix can be up to 30 characters.
   - **Digits**: the minimum number of digits, padded with zeros (`CAD-007`). Choose 1 to 10; the
     default is 1.
   - **Start at**: the first number for each entry's list. The default is 1.
   - **When an item is removed**: **Keep IDs** (the default) never gives a removed item's number
     out again, or **Recount automatically** closes the gaps after an item is removed. Items
     whose parent was removed are left without a parent.

The IDs are numbered separately in each entry. Adding Auto ID to a group list that already has
items assigns IDs in their current list order.

## Linking items in the same list

You can add one **Parent ID** field and one **Child IDs** field to the same group:

- **Parent ID** lets someone choose another item's ID, or no parent. An item can't be its own
  parent, and a choice that would make a loop isn't allowed.
- **Child IDs** is filled in automatically with the IDs of the items that have this item as their
  parent, in list order. People don't edit it.

When IDs are renumbered, parent and child links follow the items, not the old number text.

## Rules

- A list can have one Auto ID, one Parent ID and one Child IDs field.
- The group list must be directly in the content type. It can't be inside another list, modular
  blocks, a global field, a team section or a reusable block, and it can't be translatable.
- Auto ID, Parent ID and Child IDs fields can't be required, multiple, unique or translatable.

## Changing Auto ID settings later

Changing the **Prefix** or **Digits** asks you to confirm. OpenCMS then rewrites every existing ID
in every entry, including published copies, and updates the Parent ID and Child IDs that point to
those IDs. Changing **Start at** also asks you to confirm, and numbers existing items again from
the new start while keeping their order.

When editing an entry, people who may edit it can choose **Recount IDs…** on the list. They can
close the gaps while keeping the items' order, or number items by their place in the list. Parent
and Child IDs update too. The change appears in the entry's history as **IDs recounted**.

For websites, the [Delivery API](../06-delivery/03-for-developers/01-delivery-api.md) returns each
item's `id`, `parent` and `children`, for example
`{ "id": "CAD-1", "parent": null, "children": ["CAD-2"], "name": "Site" }`. See also
[what happens to IDs in an entry](../02-entries/17-auto-ids.md).

Claude can set one up with `opencms.py auto-id-field "Project" content_type list --prefix 'CAD-'
--digits 3 [--start N] [--recount automatic] [--parent] [--children]`, or recount an entry with
`opencms.py recount-ids "Project" <entry id> list [--mode order]`. Claude Desktop also has the
`opencms_auto_id_field` and `opencms_recount_ids` tools.
