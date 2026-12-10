# Block groups

A **block group** is a set of block options saved once, such as **Text**, **Image**, **Table** and
**Diagram**, that many [modular blocks](02-fields/02-structured-fields.md) fields offer. Use one
when several blocks fields should offer the same options: each step of a report, or the body of
several content types. Add an option to the group (say, **Diagram**) and every field using it can
get it, without rebuilding each field by hand.

A group is either for **one content type** (its steps and other fields) or for **every content type
in the project**.

## Saving a field's options as a group

1. In a content type's builder, select a modular blocks field that has the options you want.
2. Under **Block group**, select **Save as block group…**.
3. Name the group and choose who can use it: **Only** this content type, or **Every content type in
   the project**. Select **Save group**.

The field now uses the group. Save the content type to keep the change.

You can also create an empty group under **Content model › Block groups** and add its options there.

## Using a group in a field

Select a modular blocks field, pick the group under **Block group** and select **Use a block
group**, then save the content type. The group's options come first, marked **From group**. They're
shown but can't be changed in the content type: they change in the group.

A field can also have **options of its own**: add block types to it as usual. They stay this
field's only, and they're kept when the group changes.

To stop following the group, select **Detach from group**. The options stay in the field as its
own, and the group no longer changes it.

## Changing a group

Open the group from **Content model › Block groups**. Its options are listed under **Block
options**: add one with **+ Add block type**, or select one to change its fields. **Who can use it**
changes whether it's for one content type or the whole project. A group used by other content types
can't be limited to one.

Saving makes a **new version**. Fields that use the group keep the version they have, so nothing
changes in their forms or entries until you decide.

## Reviewing and updating fields

**Fields using it**, below the group's options, lists each field with its version and its own
options. For fields on an older version, **Review and update** shows what the latest version would
change in each content type. Changes that could affect existing entries are marked **May affect
entries**.

Tick the fields to update and select **Update selected fields**. You're asked to confirm changes
that could affect entries, and you can also take removed fields out of document templates (see
[Removing fields from document templates too](01-content-types.md#removing-fields-from-document-templates-too)).
Each content type gets a new version, as when you save it. Fields you didn't tick keep their version.

You can also update one field from its content type's builder: select the field and choose **Use
version …** under **Block group**, then save the content type.

Fields you moved inside the group's options (into a group of fields, or out of one) take their
values along when a field is updated, even past several versions at once.

**Versions** lists every version of the group and its options.

## Rules

- A group's options hold what block types can: no modular blocks inside them, and nothing
  translatable or unique. An option can be a [reusable block](04-reusable-blocks.md).
- A field that uses the team's sections can't use a group.
- A group can't be deleted while a field uses it. Deleting a content type deletes the groups that
  belong to it.
- Changing a group needs the **Manage reusable blocks** permission (admins and owners by default).
  Updating fields to a new version needs **Manage content types**.
- A content type saved to the [team library](05-sharing/02-team-library.md) takes its groups' options
  along as its own, since groups belong to this project.
