Feature: Editing in the document
  Besides its form, an entry can be edited in its document: laid out the way its exports
  print it, where clicking a part opens the field it comes from. Empty fields show their name,
  sections shown only when a field is filled in show what they wait for, and lists end with a
  place to add to them. None of this ever reaches an exported file. The print view hides it all,
  showing the pages exactly as the export prints them.

  Specified against the code the editor runs: client/src/utils/documentView.ts (resolveDocument
  and renderHtml, in edit mode or for print), the entry paths of packages/shared/src/valuePaths.ts,
  and client/src/utils/entrySteps.ts.

  Background:
    Given an entry for the document view with the fields:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "version", "displayName": "Version", "type": "text" },
        { "uid": "status", "displayName": "Status", "type": "select", "options": { "choices": [{ "value": "ok", "label": "Approved" }] } },
        { "uid": "notes", "displayName": "Notes", "type": "rich_text" },
        { "uid": "tags", "displayName": "Tags", "type": "text", "multiple": true },
        { "uid": "owner", "displayName": "Owner", "type": "group", "fields": [{ "uid": "name", "displayName": "Name", "type": "text" }] },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" },
          { "uid": "email", "displayName": "Email", "type": "text" }
        ] },
        { "uid": "parts", "displayName": "Parts", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "multiline" }] }
        ] }
      ]
      """
    And the entry's values in the document view are:
      """
      {
        "title": "Apollo", "version": "", "status": "", "notes": null, "tags": ["a", "b"], "owner": { "name": "Ada" },
        "contacts": [{ "name": "Bo", "email": "" }, { "name": "Cy", "email": "cy@example.com" }],
        "parts": [{ "_block": "quote", "text": "Hi" }]
      }
      """

  Scenario: Each field in a text can be clicked, and an empty one shows its name
    When the entry is shown in the document view with the template:
      """
      [{ "type": "text", "text": "Plan {{title}} v{{version}} by {{owner.name}}" }]
      """
    Then the parts that can be clicked are:
      | text    | path       | as          |
      | Apollo  | title      | field       |
      | Version | version    | empty field |
      | Ada     | owner.name | field       |

  Scenario: An empty field with a fallback shows the fallback
    When the entry is shown in the document view with the template:
      """
      [{ "type": "text", "text": "Version {{version|1.0}}" }]
      """
    Then the parts that can be clicked are:
      | text | path    | as          |
      | 1.0  | version | empty field |

  Scenario: Each list item has its own fields, and the list a place to add to it
    When the entry is shown in the document view with the template:
      """
      [{ "type": "repeat", "path": "contacts", "alias": "c", "children": [{ "type": "text", "text": "{{c.name}} {{c.email}}" }] }]
      """
    Then the parts that can be clicked are:
      | text            | path             | as          |
      | Bo              | contacts.0.name  | field       |
      | Email           | contacts.0.email | empty field |
      | Cy              | contacts.1.name  | field       |
      | cy@example.com  | contacts.1.email | field       |
      | Add to Contacts | contacts         | add to list |

  Scenario: A table of a list marks each row and cell
    When the entry is shown in the document view with the template:
      """
      [{ "type": "table", "path": "contacts", "alias": "r", "columns": [{ "header": "Name", "text": "{{r.name}}" }, { "header": "Email", "text": "{{r.email}}" }], "emptyCell": "—" }]
      """
    Then the parts that can be clicked are:
      | text           | path             | as            |
      |                | contacts         | table         |
      |                | contacts.0       | list item row |
      | Bo             | contacts.0.name  | field         |
      | Email          | contacts.0.email | empty field   |
      |                | contacts.1       | list item row |
      | Cy             | contacts.1.name  | field         |
      | cy@example.com | contacts.1.email | field         |

  Scenario: Empty fields and hidden sections show what they wait for
    When the entry is shown in the document view with the template:
      """
      [
        { "type": "richText", "path": "notes", "emptyText": "—" },
        { "type": "if", "path": "version", "children": [{ "type": "text", "text": "v{{version}}" }] },
        { "type": "if", "path": "status", "equals": "ok", "children": [{ "type": "text", "text": "Approved" }] },
        { "type": "if", "path": "version", "not": true, "children": [{ "type": "text", "text": "Draft" }] }
      ]
      """
    Then the parts that can be clicked are:
      | text                          | path    | as   |
      | Notes                         | notes   | slot |
      | Version                       | version | slot |
      | Shown when Status is Approved | status  | slot |
    And the document view shows the text "Draft"

  Scenario: Each page shows only its own section's fields, even when the template names others
    Given an entry for the document view with the fields:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "pages", "displayName": "Pages", "type": "blocks", "blocks": [
          { "uid": "text", "displayName": "Text", "type": "group", "fields": [
            { "uid": "title", "displayName": "Page title", "type": "text" },
            { "uid": "body", "displayName": "Body", "type": "rich_text" }
          ] },
          { "uid": "code", "displayName": "Code sample", "type": "group", "fields": [
            { "uid": "title", "displayName": "Page title", "type": "text" },
            { "uid": "code", "displayName": "Code", "type": "rich_text" }
          ] }
        ] }
      ]
      """
    And the entry's values in the document view are:
      """
      { "title": "SDD", "pages": [
        { "_block": "text", "title": "Introduction", "body": null },
        { "_block": "code", "title": "Sample", "code": null }
      ] }
      """
    When the entry is shown in the document view with the template:
      """
      [{ "type": "repeat", "path": "pages", "alias": "item", "children": [
        { "type": "heading", "level": 2, "text": "{{item.title}}" },
        { "type": "richText", "path": "item.body" },
        { "type": "richText", "path": "item.code" }
      ] }]
      """
    Then the parts that can be clicked are:
      | text         | path          | as          |
      | Introduction | pages.0.title | field       |
      | Body         | pages.0.body  | slot        |
      | Sample       | pages.1.title | field       |
      | Code         | pages.1.code  | slot        |
      | Add to Pages | pages         | add to list |
    And every part that can be clicked opens in the panel

  Scenario: Values are shown as text, never as markup
    Given the entry's values in the document view are:
      """
      { "title": "<img src=x onerror=alert(1)>" }
      """
    When the entry is shown in the document view with the template:
      """
      [{ "type": "text", "text": "{{title}}" }]
      """
    Then the document view's HTML contains "&lt;img src=x onerror=alert(1)&gt;" but not "<img src=x"

  Scenario: The document is shown on its pages, with the header and footer on each
    When the entry is shown in the document view with the footer "{{title}}" | "Page {{$page}}" and the template:
      """
      [
        { "type": "cover", "children": [{ "type": "text", "text": "Cover" }] },
        { "type": "text", "text": "One" }, { "type": "pageBreak" }, { "type": "text", "text": "Two" },
        { "type": "heading", "level": 2, "text": "Three", "pageBreakBefore": true }
      ]
      """
    Then the document view shows 4 pages
    And page 4's footer reads "Apollo" and "Page 4"

  Scenario: The print view shows the document exactly as it exports
    When the entry is shown in the print view with the template:
      """
      [
        { "type": "text", "text": "Plan {{title}} v{{version|1.0}}" },
        { "type": "repeat", "path": "contacts", "alias": "c", "children": [{ "type": "text", "text": "{{c.name}} {{c.email}}" }] },
        { "type": "richText", "path": "notes", "emptyText": "—" },
        { "type": "if", "path": "version", "children": [{ "type": "text", "text": "Beta {{version}}" }] }
      ]
      """
    Then nothing in the document view can be clicked
    And the document view shows the text "Plan Apollo v1.0"
    And the document view shows the text "—"
    But the document view doesn't show the text "Add to Contacts"
    And the document view doesn't show the text "Beta"
    And the print view holds exactly what the export prints

  Scenario: The print view keeps the pages, with the header and footer on each
    When the entry is shown in the print view with the footer "{{title}}" | "Page {{$page}}" and the template:
      """
      [
        { "type": "cover", "children": [{ "type": "text", "text": "Cover" }] },
        { "type": "text", "text": "One" }, { "type": "pageBreak" }, { "type": "text", "text": "Two" },
        { "type": "heading", "level": 2, "text": "Three", "pageBreakBefore": true }
      ]
      """
    Then the document view shows 4 pages
    And page 4's footer reads "Apollo" and "Page 4"
    And the print view holds exactly what the export prints

  Scenario: Exports are exactly as they were without the document view
    When the entry is shown in the document view with its default template
    Then exporting the same entry gives exactly what it gave before the document view existed

  Scenario Outline: Clicking a part opens its field in the panel
    When the part for "<path>" is opened in the panel
    Then the panel edits the <kind> "<edits>"
    And the panel shows the trail "<trail>"

    Examples:
      | path             | kind  | edits            | trail                     |
      | contacts.1.email | field | contacts.1.email | Contacts / Item 2 / Email |
      | contacts.1       | item  | contacts.1       | Contacts / Item 2         |
      | parts.0          | item  | parts.0          | Parts / Quote 1           |
      | owner.name       | field | owner.name       | Owner / Name              |
      | tags.1           | field | tags             | Tags                      |

  Scenario Outline: Paths that lead nowhere open nothing
    When the part for "<path>" is opened in the panel
    Then nothing opens in the panel

    Examples:
      | path            |
      | contacts.5.name |
      | nope            |
      | title.x         |

  Scenario: Changing a value in the panel changes only that value
    When "contacts.0.email" is changed to "bo@example.com" in the panel
    Then the entry's value at "contacts.0.email" is now "bo@example.com"
    And the entry's value at "contacts.1.email" is still "cy@example.com"
    And the values from before the change are untouched

  Scenario Outline: Scrolling the document marks the step being read
    Given the entry form has the steps:
      | step    | fields         |
      | Summary | title, version |
      | People  | contacts       |
    And its pages are in the field "pages", with 2 pages
    Then scrolling to "<path>" marks "<view>"

    Examples:
      | path             | view    |
      | version          | step 1  |
      | contacts.2.email | step 2  |
      | pages.0.title    | page 1  |
      | pages.1          | page 2  |
      | pages.2          | nowhere |
      | removed          | nowhere |

  Scenario Outline: Going to a step jumps to where it starts
    Given the entry form has the steps:
      | step    | fields         |
      | Summary | title, version |
      | People  | contacts       |
    And its pages are in the field "pages", with 2 pages
    Then going to "<view>" jumps to "<paths>"

    Examples:
      | view   | paths          |
      | step 1 | title, version |
      | step 2 | contacts       |
      | page 2 | pages.1        |
