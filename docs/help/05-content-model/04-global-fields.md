# Global fields

A **global field** is a group of fields defined once for the whole project, such as an address or a
contact, that many content types include. Change it once and every content type that uses it
changes too.

## Creating one

1. Open **Content model** and find **Global fields**.
2. Type a name under **New global field** and select **Create**.
3. Add its fields in the builder, like a content type's, and select **Save**.

## Using one

In a content type's builder, add a field of type **Global field** and choose which one.

## Rules

- A global field can't contain another global field or modular blocks.
- It can't be deleted while a content type uses it.
- Saving a change to it updates every content type that uses it; changes that could affect their
  entries are confirmed first, as for content types. When you remove fields that those content
  types' document templates print, the confirmation can take them out of the templates too
  (**Also remove these fields from the document templates**, see
  [Removing fields from document templates too](01-content-types.md#removing-fields-from-document-templates-too)).
- Moving one of its fields into a group of it, or out of one, takes the values along in the entries
  of every content type that uses it, wherever they use it (see
  [Content types](01-content-types.md) for how moves into and out of lists work).
