# Reusable blocks

A **reusable block** is a block type defined once for the whole project, such as a media panel
with an image, a caption and a diagram, that the [modular blocks](02-fields/02-structured-fields.md)
fields of many content types can offer. Instead of building the same block type in every content
type, you build it once and add it wherever it's needed.

## Creating one

1. Open **Content model** and find **Reusable blocks**.
2. Type a name under **New reusable block** and select **Create**.
3. Add its fields in the builder and select **Save**. Optionally pick a **Title field**, a
   single-line text field that names each block in the entry editor.

## Using one

In a content type's builder, select a modular blocks field, choose the block under **Reusable
block to add** and select **+ Add reusable block**. It appears among the field's block types as
**Reusable block** with its version. Its fields are shown but can't be changed there: they change
in the reusable block. Its name, uid and help text are the content type's own.

## Changing one

Saving a reusable block makes a **new version**. Content types that use it keep the version they
have, so nothing changes in their forms or entries until you decide.

At the bottom of the reusable block's page, **Content types using it** lists each content type and
the version it has. For those on an older version it shows what the latest version would change
in each one; changes that could affect existing entries are marked **May affect entries**. Tick
the content types to update and select **Update selected**; you're asked to confirm changes that
could affect entries. Each content type gets a new version, as when you save it.

When the new version removes fields that those content types' document templates print, and
entries still hold values in them, the confirmation can also take them out of the templates: tick
**Also remove these fields from the document templates** before **Update anyway** (see
[Removing fields from document templates too](01-content-types.md#removing-fields-from-document-templates-too)).

You can also update one content type from its builder: select the block type and choose **Use
version …**, then save the content type.

Fields you moved in the reusable block (into a group of it, or out of one) take their values along
when a content type is updated, even past several versions at once.

## Rules

- A reusable block holds what a block type can: no modular blocks inside it. It can't contain
  global fields, and its fields aren't translatable or unique on their own.
- It can't be deleted while a content type uses it.
- Changing it needs the **Manage reusable blocks** permission (admins and owners by default);
  updating content types to a new version needs **Manage content types**.
- A content type saved to the [team library](05-sharing/02-team-library.md) takes its reusable
  blocks along as ordinary block types, since they belong to this project.
