# Conditional field visibility

Fields in a content type, group, or block can be shown or hidden automatically based on the value of a sibling scalar field.

## Setting up a condition

In the schema builder, select a field and enable **Conditionally show this field**:

1. Choose **Show when field** — any single-value scalar field at the same level (text, number, checkbox, date, select, taxonomy, or reference).
2. Choose a **Condition**:
   - **equals** / **does not equal** — compares against a specific value.
   - **contains** — case-insensitive substring match.
   - **is filled in** / **is empty** — checks whether the controlling field has a value (or is checked for checkboxes).
3. Enter the comparison **Value** when required.

## How validation works

When a field is hidden by its `showWhen` condition, it is hidden in the entry form and its **Required** check is skipped during review and publishing. As soon as the condition becomes true, the field appears and is validated as usual.
