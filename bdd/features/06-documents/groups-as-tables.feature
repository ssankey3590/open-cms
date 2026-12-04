Feature: Groups printed as tables
  A group (or global field) set to "Show as a table in Word and PDF documents" is still filled in
  as a form, but the default template prints it as a table: a list of items gets a row per item
  and a column per field, and a single group gets its fields' names and values side by side.

  Background:
    Given a project "Field Guide" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Eddie Editor | editor |
    And the project has a content type "Plan" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "revisions", "displayName": "Revision history", "type": "group", "multiple": true, "printAs": "table", "fields": [
          { "uid": "revision", "displayName": "Revision", "type": "text" },
          { "uid": "changes", "displayName": "Changes", "type": "multiline" }
        ] },
        { "uid": "details", "displayName": "Document details", "type": "group", "printAs": "table", "fields": [
          { "uid": "number", "displayName": "Document number", "type": "text" },
          { "uid": "owner", "displayName": "Owner", "type": "text" }
        ] }
      ]
      """

  Scenario: A list prints a row per item, a single group its names and values
    Given "Eddie Editor" has created a "Plan" entry with:
      """
      {
        "title": "Rollout",
        "revisions": [{ "revision": "1.0", "changes": "First issue" }, { "revision": "1.1", "changes": "Scope" }],
        "details": { "number": "SDP-7", "owner": "Ada" }
      }
      """
    When "Eddie Editor" exports the entry "Rollout" as PDF
    And the job worker runs
    Then the exported PDF has the table:
      | Revision | Changes     |
      | 1.0      | First issue |
      | 1.1      | Scope       |
    And the exported PDF has the table of names and values:
      | Document number | SDP-7 |
      | Owner           | Ada   |
    And the exported PDF has the heading "Revision history" at level 2

  Scenario: The same tables in Word
    Given "Eddie Editor" has created a "Plan" entry with:
      """
      {
        "title": "Rollout",
        "revisions": [{ "revision": "1.0", "changes": "First issue" }, { "revision": "1.1", "changes": "Scope" }],
        "details": { "number": "SDP-7", "owner": "Ada" }
      }
      """
    When "Eddie Editor" exports the entry "Rollout" as Word
    And the job worker runs
    Then the exported Word document has the table:
      | Revision | Changes     |
      | 1.0      | First issue |
      | 1.1      | Scope       |
    And the exported Word document has the table of names and values:
      | Document number | SDP-7 |
      | Owner           | Ada   |

  Scenario: Empty values print a dash
    Given "Eddie Editor" has created a "Plan" entry with:
      """
      { "title": "Rollout", "details": { "number": "SDP-7" } }
      """
    When "Eddie Editor" exports the entry "Rollout" as PDF
    And the job worker runs
    Then the exported PDF has the table of names and values:
      | Document number | SDP-7 |
      | Owner           | —     |
    And the exported PDF reads:
      """
      Rollout
      Plan
      Revision history
      —
      Document details
      Document number SDP-7
      Owner —
      """

  Scenario: What fits in a cell becomes a column; the rest is left out
    Given the project has a content type "Directory" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "people", "displayName": "People", "type": "group", "multiple": true, "printAs": "table", "fields": [
          { "uid": "name", "displayName": "Name", "type": "text" },
          { "uid": "address", "displayName": "Address", "type": "group", "fields": [{ "uid": "city", "displayName": "City", "type": "text" }] },
          { "uid": "tags", "displayName": "Tags", "type": "text", "multiple": true },
          { "uid": "phones", "displayName": "Phones", "type": "group", "multiple": true, "fields": [{ "uid": "number", "displayName": "Number", "type": "text" }] },
          { "uid": "photo", "displayName": "Photo", "type": "asset", "options": { "kind": "image" } },
          { "uid": "sheet", "displayName": "Sheet", "type": "table" },
          { "uid": "flow", "displayName": "Flow", "type": "diagram" }
        ] }
      ]
      """
    And "Eddie Editor" has created a "Directory" entry with:
      """
      { "title": "Staff", "people": [{ "name": "Ada", "address": { "city": "Leeds" }, "tags": ["math", "engines"], "phones": [{ "number": "555-0100" }] }] }
      """
    When "Eddie Editor" exports the entry "Staff" as PDF
    And the job worker runs
    Then the exported PDF has the table:
      | Name | Address › City | Tags          |
      | Ada  | Leeds          | math, engines |
    And the exported PDF doesn't show "555-0100"

  Scenario: A global field shown as a table
    Given a global field "Address" in the project with schema:
      """
      [
        { "uid": "street", "displayName": "Street", "type": "text" },
        { "uid": "city", "displayName": "City", "type": "text" }
      ]
      """
    And the project has a content type "Office" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "location", "displayName": "Location", "type": "global_field", "globalFieldUid": "address", "printAs": "table" }
      ]
      """
    And "Eddie Editor" has created an "Office" entry with:
      """
      { "title": "Head office", "location": { "street": "1 Main Street", "city": "Leeds" } }
      """
    When "Eddie Editor" exports the entry "Head office" as PDF
    And the job worker runs
    Then the exported PDF has the table of names and values:
      | Street | 1 Main Street |
      | City   | Leeds         |

  Scenario: Without the setting, each item of a list prints under its own heading
    Given the project has a content type "Log" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "revisions", "displayName": "Revision", "type": "group", "multiple": true, "fields": [
          { "uid": "changes", "displayName": "Changes", "type": "multiline" }
        ] }
      ]
      """
    And "Eddie Editor" has created a "Log" entry with:
      """
      { "title": "Changes", "revisions": [{ "changes": "First issue" }, { "changes": "Scope" }] }
      """
    When "Eddie Editor" exports the entry "Changes" as PDF
    And the job worker runs
    Then the exported PDF has no tables
    And the exported PDF has the heading "Revision 1" at level 3
    And the exported PDF has the heading "Revision 2" at level 3

  Scenario: The default template shows the group as a table block
    When "Eddie Editor" opens the default template for "Plan"
    Then the response contains:
      """
      {
        "layout": [
          { "type": "heading", "text": "{{title|Untitled}}" },
          { "type": "text", "text": "Plan" },
          { "type": "heading", "text": "Revision history" },
          { "type": "table", "path": "revisions", "columns": [
            { "header": "Revision", "text": "{{revisions_row.revision}}" },
            { "header": "Changes", "text": "{{revisions_row.changes}}" }
          ] },
          { "type": "heading", "text": "Document details" },
          { "type": "table", "labelColumn": true, "rows": [
            ["Document number", "{{details.number}}"],
            ["Owner", "{{details.owner}}"]
          ] }
        ]
      }
      """
